// Package fsys is the sandboxed view of system data and the media library.
// The dashboard still calls these "lfs" and "sd", which is how the original
// device named its internal flash and its card.
package fsys

import (
	"errors"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strings"
	"sync"
)

// Library is one media folder the dashboard can browse, such as Music or Videos.
type Library struct {
	Name    string
	Path    string
	Aliases []string
}

// Roots are the system data directory, the media libraries, and the disks
// the file browser is allowed to open.
type Roots struct {
	LFS       string
	Libraries []Library

	volMu   sync.Mutex
	volumes []Volume
}

// Entry is one row in a directory listing.
type Entry struct {
	Name        string `json:"name"`
	Path        string `json:"path"`
	IsDirectory bool   `json:"isDirectory"`
	Size        int64  `json:"size"`
	// Modified is when the file last changed, in Unix milliseconds.
	Modified int64 `json:"modified,omitempty"`
	Home     bool  `json:"home,omitempty"`
}

// CodeError carries a stable code the dashboard already knows how to show.
type CodeError struct {
	Code string
}

func (e *CodeError) Error() string { return e.Code }

func code(c string) error { return &CodeError{Code: c} }

// Code returns the dashboard error code for err.
func Code(err error) string {
	var c *CodeError
	if errors.As(err, &c) {
		return c.Code
	}
	if err == nil {
		return ""
	}
	return "file_open_failed"
}

// Paths returns the host directories of the media libraries.
func (r *Roots) Paths() []string {
	out := make([]string, 0, len(r.Libraries))
	for _, lib := range r.Libraries {
		if lib.Path != "" {
			out = append(out, lib.Path)
		}
	}
	return out
}

// Prepare creates the data directory and any missing library folders.
func (r *Roots) Prepare() error {
	if r.LFS != "" {
		if err := os.MkdirAll(r.LFS, 0o755); err != nil {
			return err
		}
	}
	for _, lib := range r.Libraries {
		if lib.Path == "" {
			continue
		}
		if err := os.MkdirAll(lib.Path, 0o755); err != nil {
			return err
		}
	}
	return nil
}

// Base returns the host directory for a dashboard filesystem name.
func (r *Roots) Base(fsName string) (string, error) {
	switch fsName {
	case "lfs", "system", "":
		if r.LFS == "" {
			return "", code("lfs_not_mounted")
		}
		return r.LFS, nil
	case "sd", "media":
		if len(r.Paths()) == 0 {
			return "", code("sd_not_mounted")
		}
		return r.Paths()[0], nil
	default:
		return "", code("invalid_path")
	}
}

// Resolve maps a virtual path onto a host path inside the chosen root.
func (r *Roots) Resolve(fsName, virtual string) (string, error) {
	virtual, err := cleanVirtual(virtual)
	if err != nil {
		return "", err
	}
	switch fsName {
	case "disk":
		return r.resolveDisk(virtual)
	case "lfs", "system", "":
		if r.LFS == "" {
			return "", code("lfs_not_mounted")
		}
		return resolveInside(r.LFS, virtual)
	case "sd", "media":
		lib, rest, ok := r.locate(virtual)
		if !ok {
			return "", code("invalid_path")
		}
		if lib.Path == "" {
			return "", code("sd_not_mounted")
		}
		return resolveInside(lib.Path, rest)
	default:
		return "", code("invalid_path")
	}
}

func resolveInside(root, virtual string) (string, error) {
	rootAbs, err := filepath.Abs(root)
	if err != nil {
		return "", code("invalid_path")
	}
	full := filepath.Join(rootAbs, filepath.FromSlash(strings.TrimPrefix(virtual, "/")))
	fullAbs, err := filepath.Abs(full)
	if err != nil {
		return "", code("invalid_path")
	}
	rel, err := filepath.Rel(rootAbs, fullAbs)
	if err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
		return "", code("invalid_path")
	}
	return fullAbs, nil
}

// locate finds the library named by the first path segment.
// /music and /movies are accepted as aliases of the configured folders.
func (r *Roots) locate(virtual string) (Library, string, bool) {
	virtual, err := cleanVirtual(virtual)
	if err != nil || virtual == "/" {
		return Library{}, "", false
	}
	parts := strings.Split(strings.TrimPrefix(virtual, "/"), "/")
	for _, lib := range r.Libraries {
		if !lib.matches(parts[0]) {
			continue
		}
		rest := "/"
		if len(parts) > 1 {
			rest = "/" + strings.Join(parts[1:], "/")
		}
		return lib, rest, true
	}
	return Library{}, "", false
}

func (lib Library) matches(name string) bool {
	if strings.EqualFold(lib.Name, name) {
		return true
	}
	for _, alias := range lib.Aliases {
		if strings.EqualFold(alias, name) {
			return true
		}
	}
	return false
}

func (r *Roots) libraryRoot(fsName, virtual string) bool {
	if fsName != "sd" && fsName != "media" {
		return false
	}
	_, rest, ok := r.locate(virtual)
	return ok && rest == "/"
}

// List returns the directory at virtual, or an empty list when it does not exist yet.
func (r *Roots) List(fsName, virtual string) ([]Entry, error) {
	virtual, err := cleanVirtual(virtual)
	if err != nil {
		return nil, err
	}
	if fsName == "disk" {
		return r.listDiskPath(virtual)
	}
	if (fsName == "sd" || fsName == "media") && virtual == "/" {
		return r.listLibraries(), nil
	}
	full, err := r.Resolve(fsName, virtual)
	if err != nil {
		return nil, err
	}
	st, err := os.Stat(full)
	if errors.Is(err, os.ErrNotExist) {
		return []Entry{}, nil
	}
	if err != nil {
		return nil, code("file_open_failed")
	}
	if !st.IsDir() {
		return nil, code("invalid_path")
	}
	dirents, err := os.ReadDir(full)
	if err != nil {
		return nil, code("file_open_failed")
	}
	base := virtual
	if lib, rest, ok := r.locate(virtual); ok {
		if rest == "/" {
			base = "/" + lib.Name
		} else {
			base = path.Join("/"+lib.Name, strings.TrimPrefix(rest, "/"))
		}
	}
	out := make([]Entry, 0, len(dirents))
	for _, d := range dirents {
		if strings.HasPrefix(d.Name(), ".") {
			continue
		}
		info, err := d.Info()
		if err != nil {
			continue
		}
		vp := path.Join(base, d.Name())
		size := info.Size()
		if d.IsDir() {
			size = 0
		}
		out = append(out, Entry{
			Name:        d.Name(),
			Path:        vp,
			IsDirectory: d.IsDir(),
			Size:        size,
			Modified:    info.ModTime().UnixMilli(),
		})
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].IsDirectory != out[j].IsDirectory {
			return out[i].IsDirectory
		}
		return strings.ToLower(out[i].Name) < strings.ToLower(out[j].Name)
	})
	return out, nil
}

// ListRecursive returns matching files under virtual, including subfolders.
// Names that start with "." are skipped. An empty extension list returns every file.
func (r *Roots) ListRecursive(fsName, virtual string, exts []string) ([]Entry, error) {
	virtual, err := cleanVirtual(virtual)
	if err != nil {
		return nil, err
	}
	full, err := r.Resolve(fsName, virtual)
	if err != nil {
		return nil, err
	}
	st, err := os.Stat(full)
	if errors.Is(err, os.ErrNotExist) {
		return []Entry{}, nil
	}
	if err != nil || !st.IsDir() {
		return nil, code("invalid_path")
	}
	base := virtual
	if lib, rest, ok := r.locate(virtual); ok {
		if rest == "/" {
			base = "/" + lib.Name
		} else {
			base = path.Join("/"+lib.Name, strings.TrimPrefix(rest, "/"))
		}
	}
	want := make([]string, 0, len(exts))
	for _, ext := range exts {
		ext = strings.ToLower(strings.TrimSpace(ext))
		if ext == "" {
			continue
		}
		if !strings.HasPrefix(ext, ".") {
			ext = "." + ext
		}
		want = append(want, ext)
	}
	var out []Entry
	err = filepath.WalkDir(full, func(p string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil || p == full {
			return nil
		}
		name := d.Name()
		if strings.HasPrefix(name, ".") {
			if d.IsDir() {
				return fs.SkipDir
			}
			return nil
		}
		if d.IsDir() || d.Type()&fs.ModeSymlink != 0 {
			return nil
		}
		if len(want) > 0 && !hasExt(name, want) {
			return nil
		}
		rel, err := filepath.Rel(full, p)
		if err != nil {
			return nil
		}
		info, err := d.Info()
		if err != nil {
			return nil
		}
		out = append(out, Entry{
			Name: name,
			Path: path.Join(base, filepath.ToSlash(rel)),
			Size: info.Size(),
		})
		return nil
	})
	if err != nil {
		return nil, code("file_open_failed")
	}
	sort.Slice(out, func(i, j int) bool {
		return strings.ToLower(out[i].Path) < strings.ToLower(out[j].Path)
	})
	return out, nil
}

func hasExt(name string, exts []string) bool {
	lower := strings.ToLower(name)
	for _, ext := range exts {
		if strings.HasSuffix(lower, ext) {
			return true
		}
	}
	return false
}

func (r *Roots) listLibraries() []Entry {
	out := make([]Entry, 0, len(r.Libraries))
	for _, lib := range r.Libraries {
		if lib.Name == "" {
			continue
		}
		out = append(out, Entry{
			Name:        lib.Name,
			Path:        "/" + lib.Name,
			IsDirectory: true,
		})
	}
	sort.Slice(out, func(i, j int) bool {
		return strings.ToLower(out[i].Name) < strings.ToLower(out[j].Name)
	})
	return out
}

// Mkdir creates one directory under dir.
func (r *Roots) Mkdir(fsName, dir, name string) error {
	if !validName(name) {
		return code("invalid_name")
	}
	parent, err := cleanVirtual(dir)
	if err != nil {
		return err
	}
	full, err := r.Resolve(fsName, path.Join(parent, name))
	if err != nil {
		return err
	}
	if err := os.Mkdir(full, 0o755); err != nil {
		return code("write_failed")
	}
	return nil
}

// Rename changes the final path segment of oldVirtual.
func (r *Roots) Rename(fsName, oldVirtual, newName string) error {
	if !validName(newName) {
		return code("invalid_name")
	}
	oldVirtual, err := cleanVirtual(oldVirtual)
	if err != nil {
		return err
	}
	if oldVirtual == "/" || r.libraryRoot(fsName, oldVirtual) || (fsName == "disk" && r.diskRoot(oldVirtual)) {
		return code("protected")
	}
	oldFull, err := r.Resolve(fsName, oldVirtual)
	if err != nil {
		return err
	}
	next := path.Join(path.Dir(oldVirtual), newName)
	newFull, err := r.Resolve(fsName, next)
	if err != nil {
		return err
	}
	if err := os.Rename(oldFull, newFull); err != nil {
		return code("write_failed")
	}
	return nil
}

// Delete removes a file or a directory inside the root.
func (r *Roots) Delete(fsName, virtual string) error {
	virtual, err := cleanVirtual(virtual)
	if err != nil {
		return err
	}
	if virtual == "/" || r.libraryRoot(fsName, virtual) || (fsName == "disk" && r.diskRoot(virtual)) {
		return code("protected")
	}
	full, err := r.Resolve(fsName, virtual)
	if err != nil {
		return err
	}
	st, err := os.Stat(full)
	if errors.Is(err, os.ErrNotExist) {
		return code("file_open_failed")
	}
	if err != nil {
		return code("file_open_failed")
	}
	if st.IsDir() {
		err = os.RemoveAll(full)
	} else {
		err = os.Remove(full)
	}
	if err != nil {
		return code("write_failed")
	}
	return nil
}

// Open opens a file for reading.
func (r *Roots) Open(fsName, virtual string) (*os.File, os.FileInfo, error) {
	full, err := r.Resolve(fsName, virtual)
	if err != nil {
		return nil, nil, err
	}
	st, err := os.Stat(full)
	if errors.Is(err, os.ErrNotExist) || err != nil {
		return nil, nil, code("file_open_failed")
	}
	if st.IsDir() {
		return nil, nil, code("is_directory")
	}
	f, err := os.Open(full)
	if err != nil {
		return nil, nil, code("file_open_failed")
	}
	return f, st, nil
}

// Create truncates or creates a file at virtual.
func (r *Roots) Create(fsName, virtual string) (*os.File, error) {
	full, err := r.Resolve(fsName, virtual)
	if err != nil {
		return nil, err
	}
	if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
		return nil, code("write_failed")
	}
	f, err := os.OpenFile(full, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o644)
	if err != nil {
		return nil, code("write_failed")
	}
	return f, nil
}

func cleanVirtual(p string) (string, error) {
	if strings.Contains(p, "\x00") {
		return "", code("invalid_path")
	}
	if p == "" {
		p = "/"
	}
	if !strings.HasPrefix(p, "/") {
		p = "/" + p
	}
	p = path.Clean(p)
	if !strings.HasPrefix(p, "/") || p == "/.." || strings.HasPrefix(p, "/../") {
		return "", code("invalid_path")
	}
	return p, nil
}

func validName(name string) bool {
	if name == "" || name == "." || name == ".." {
		return false
	}
	return !strings.ContainsAny(name, "/\\\x00")
}
