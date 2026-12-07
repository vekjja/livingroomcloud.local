// Package fsys is the part of this machine's storage the dashboard may
// read and change.
//
// A path is a real path on the machine, such as
// /home/livingroomcloud/Videos/Film.mp4. It is allowed when it lies inside
// one of the disks the file browser may open or inside a media library.
// "/Music" and "/Videos" are accepted as short names for the two libraries,
// so a setting can name a library without knowing where its folder is.
// Whatever comes back is always the real path.
//
// Names that start with "." are not listed and cannot be opened, unless the
// request is an admin's and asks for them (see Access). Even then the
// server's own settings, which hold the sign-in password, and the places
// keys and passwords are kept, such as .ssh, stay out of reach of the
// dashboard.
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
	"syscall"
)

// Library is one media folder, such as Music or Videos.
type Library struct {
	Name    string
	Path    string
	Aliases []string
}

// Volume is one disk the file browser can open.
// Path is the directory browsing starts at, not necessarily the mount point.
type Volume struct {
	Name string
	Path string
	Home bool
}

// Roots are the media libraries and the disks the dashboard may open.
type Roots struct {
	Libraries []Library
	// Secret is files and folders that are never listed or opened, whatever
	// their names: the server's own settings and data.
	Secret []string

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
	// Hidden marks a name that starts with ".".
	Hidden bool `json:"hidden,omitempty"`
}

// Access is the roots as one request may use them. The zero value of Hidden
// is what everybody gets: no name that starts with ".".
type Access struct {
	roots  *Roots
	Hidden bool
}

// Plain is the roots without hidden names.
func (r *Roots) Plain() Access { return Access{roots: r} }

// WithHidden is the roots with names that start with ".", for an admin who
// asked to see them. What secretNames and Secret list stays out.
func (r *Roots) WithHidden() Access { return Access{roots: r, Hidden: true} }

// secretNames are where keys, passwords and tokens are kept. No request
// reaches them, at any depth, hidden names or not.
var secretNames = map[string]bool{
	".ssh":                    true,
	".gnupg":                  true,
	".aws":                    true,
	".kube":                   true,
	".docker":                 true,
	".netrc":                  true,
	".pgpass":                 true,
	".git-credentials":        true,
	".password-store":         true,
	".livingroom":             true,
	".livingroomcloud.config": true,
	"livingroomcloud.config":  true,
}

// CodeError carries a stable code the dashboard knows how to show.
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

// Paths returns the folders of the media libraries.
func (r *Roots) Paths() []string {
	out := make([]string, 0, len(r.Libraries))
	for _, lib := range r.Libraries {
		if lib.Path != "" {
			out = append(out, lib.Path)
		}
	}
	return out
}

// Prepare creates any missing library folder.
func (r *Roots) Prepare() error {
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

// SetVolumes replaces the disks the file browser may open.
func (r *Roots) SetVolumes(volumes []Volume) {
	copied := make([]Volume, len(volumes))
	copy(copied, volumes)
	r.volMu.Lock()
	r.volumes = copied
	r.volMu.Unlock()
}

// Volumes is the disks the file browser may open.
func (r *Roots) Volumes() []Volume {
	r.volMu.Lock()
	defer r.volMu.Unlock()
	out := make([]Volume, len(r.volumes))
	copy(out, r.volumes)
	return out
}

// Resolve turns a path from the dashboard into a real path it may use.
func (r *Roots) Resolve(p string) (string, error) { return r.Plain().Resolve(p) }

// Resolve turns a path from the dashboard into a real path it may use.
func (a Access) Resolve(p string) (string, error) {
	r := a.roots
	p, err := clean(p)
	if err != nil {
		return "", err
	}
	if p == "/" {
		return "", code("invalid_path")
	}
	full := filepath.FromSlash(p)
	root, ok := r.rootOf(full)
	if !ok {
		// Not a real path here, so it may be a library's short name.
		lib, rest, named := r.locate(p)
		if !named || lib.Path == "" {
			return "", code("invalid_path")
		}
		root = filepath.Clean(lib.Path)
		full = filepath.Join(root, filepath.FromSlash(rest))
	}
	if a.shut(root, full) {
		return "", code("invalid_path")
	}
	return full, nil
}

// rootOf is the disk or library that holds full.
func (r *Roots) rootOf(full string) (string, bool) {
	for _, vol := range r.Volumes() {
		if vol.Path != "" && contains(vol.Path, full) {
			return filepath.Clean(vol.Path), true
		}
	}
	for _, lib := range r.Libraries {
		if lib.Path != "" && contains(lib.Path, full) {
			return filepath.Clean(lib.Path), true
		}
	}
	return "", false
}

// shut reports a path this access may not use: one with a hidden name
// anywhere below root, unless hidden names were asked for, and one that is
// secret in any case.
func (a Access) shut(root, full string) bool {
	rel, err := filepath.Rel(root, full)
	if err != nil {
		return true
	}
	for _, part := range strings.Split(filepath.ToSlash(rel), "/") {
		if part == "." {
			continue
		}
		if secretNames[part] || (!a.Hidden && strings.HasPrefix(part, ".")) {
			return true
		}
	}
	for _, secret := range a.roots.Secret {
		if secret != "" && contains(secret, full) {
			return true
		}
	}
	return false
}

// locate finds the library named by the first path segment.
func (r *Roots) locate(p string) (Library, string, bool) {
	parts := strings.Split(strings.TrimPrefix(p, "/"), "/")
	if len(parts) == 0 || parts[0] == "" {
		return Library{}, "", false
	}
	for _, lib := range r.Libraries {
		if !lib.matches(parts[0]) {
			continue
		}
		return lib, strings.Join(parts[1:], "/"), true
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

// protected is a disk or a library folder itself. Those are not renamed
// or deleted from the dashboard.
func (r *Roots) protected(full string) bool {
	full = filepath.Clean(full)
	for _, vol := range r.Volumes() {
		if vol.Path != "" && filepath.Clean(vol.Path) == full {
			return true
		}
	}
	for _, lib := range r.Libraries {
		if lib.Path != "" && filepath.Clean(lib.Path) == full {
			return true
		}
	}
	return false
}

// List returns the folder at p. "/" lists the disks.
// A folder that does not exist yet is an empty list.
func (r *Roots) List(p string) ([]Entry, error) { return r.Plain().List(p) }

// List returns the folder at p. "/" lists the disks.
// A folder that does not exist yet is an empty list.
func (a Access) List(p string) ([]Entry, error) {
	r := a.roots
	p, err := clean(p)
	if err != nil {
		return nil, err
	}
	if p == "/" {
		return r.listDisks(), nil
	}
	full, err := a.Resolve(p)
	if err != nil {
		return nil, err
	}
	root, _ := r.rootOf(full)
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
	out := make([]Entry, 0, len(dirents))
	for _, d := range dirents {
		name := d.Name()
		target := filepath.Join(full, name)
		if a.shut(root, target) {
			continue
		}
		info, err := d.Info()
		if err != nil {
			continue
		}
		isDir := d.IsDir()
		size := info.Size()
		modified := info.ModTime()
		if info.Mode()&os.ModeSymlink != 0 {
			// A link is shown as what it points to, and only when that is
			// somewhere the dashboard may go.
			resolved, err := filepath.EvalSymlinks(target)
			if err != nil {
				continue
			}
			if to, ok := r.rootOf(resolved); !ok || a.shut(to, resolved) {
				continue
			}
			st, err := os.Stat(resolved)
			if err != nil {
				continue
			}
			isDir = st.IsDir()
			size = st.Size()
			modified = st.ModTime()
		}
		if isDir {
			size = 0
		}
		out = append(out, Entry{
			Name:        name,
			Path:        target,
			IsDirectory: isDir,
			Size:        size,
			Modified:    modified.UnixMilli(),
			Hidden:      strings.HasPrefix(name, "."),
		})
	}
	sort.Sort(&byName{entries: out, lower: lowered(out, func(e Entry) string { return e.Name }), foldersFirst: true})
	return out, nil
}

// byName sorts a listing without regard to case. The lower-case names are
// made once for the whole listing. Making them inside the comparison meant
// two new strings each time two entries were compared, which for a music
// library of a few thousand songs was over a hundred thousand of them.
type byName struct {
	entries      []Entry
	lower        []string
	foldersFirst bool
}

func lowered(entries []Entry, of func(Entry) string) []string {
	lower := make([]string, len(entries))
	for i, e := range entries {
		lower[i] = strings.ToLower(of(e))
	}
	return lower
}

func (b *byName) Len() int { return len(b.entries) }

func (b *byName) Less(i, j int) bool {
	if b.foldersFirst && b.entries[i].IsDirectory != b.entries[j].IsDirectory {
		return b.entries[i].IsDirectory
	}
	return b.lower[i] < b.lower[j]
}

func (b *byName) Swap(i, j int) {
	b.entries[i], b.entries[j] = b.entries[j], b.entries[i]
	b.lower[i], b.lower[j] = b.lower[j], b.lower[i]
}

func (r *Roots) listDisks() []Entry {
	vols := r.Volumes()
	out := make([]Entry, 0, len(vols))
	for _, vol := range vols {
		if vol.Path == "" {
			continue
		}
		out = append(out, Entry{
			Name:        vol.Name,
			Path:        vol.Path,
			IsDirectory: true,
			Home:        vol.Home,
		})
	}
	return out
}

// ListRecursive returns the files under p, including those in subfolders.
// Names that start with "." are skipped. An empty extension list returns every file.
func (r *Roots) ListRecursive(p string, exts []string) ([]Entry, error) {
	full, err := r.Resolve(p)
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
	out := []Entry{}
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
		info, err := d.Info()
		if err != nil {
			return nil
		}
		out = append(out, Entry{
			Name:     name,
			Path:     p,
			Size:     info.Size(),
			Modified: info.ModTime().UnixMilli(),
		})
		return nil
	})
	if err != nil {
		return nil, code("file_open_failed")
	}
	sort.Sort(&byName{entries: out, lower: lowered(out, func(e Entry) string { return e.Path })})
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

// Mkdir creates one folder inside dir.
func (r *Roots) Mkdir(dir, name string) error { return r.Plain().Mkdir(dir, name) }

// Mkdir creates one folder inside dir.
func (a Access) Mkdir(dir, name string) error {
	if !a.ValidName(name) {
		return code("invalid_name")
	}
	parent, err := a.Resolve(dir)
	if err != nil {
		return err
	}
	if err := os.Mkdir(filepath.Join(parent, name), 0o755); err != nil {
		return code("write_failed")
	}
	return nil
}

// Rename changes the name of the file or folder at p. It stays in its folder.
func (r *Roots) Rename(p, newName string) error { return r.Plain().Rename(p, newName) }

// Rename changes the name of the file or folder at p. It stays in its folder.
func (a Access) Rename(p, newName string) error {
	if !a.ValidName(newName) {
		return code("invalid_name")
	}
	full, err := a.Resolve(p)
	if err != nil {
		return err
	}
	if a.roots.protected(full) {
		return code("protected")
	}
	target := filepath.Join(filepath.Dir(full), newName)
	if taken(full, target) {
		return code("exists")
	}
	if err := os.Rename(full, target); err != nil {
		return code("write_failed")
	}
	return nil
}

// Move puts the file or folder at p into the folder dir, under the name it
// has. Nothing there is replaced, and a folder does not go into itself.
// Moving to another disk would be a copy, which this does not do.
func (a Access) Move(p, dir string) error {
	full, err := a.Resolve(p)
	if err != nil {
		return err
	}
	if a.roots.protected(full) {
		return code("protected")
	}
	if _, err := os.Lstat(full); err != nil {
		return code("file_open_failed")
	}
	dest, err := a.Resolve(dir)
	if err != nil {
		return err
	}
	if st, err := os.Stat(dest); err != nil || !st.IsDir() {
		return code("invalid_path")
	}
	if filepath.Dir(full) == dest {
		return nil
	}
	if contains(full, dest) {
		return code("into_itself")
	}
	target := filepath.Join(dest, filepath.Base(full))
	if taken(full, target) {
		return code("exists")
	}
	if err := os.Rename(full, target); err != nil {
		if errors.Is(err, syscall.EXDEV) {
			return code("other_disk")
		}
		return code("write_failed")
	}
	return nil
}

// taken reports that target is the name of something other than from. A
// disk that does not tell capitals apart says a file is there when only its
// case is being changed, and that is the same file.
func taken(from, target string) bool {
	there, err := os.Lstat(target)
	if err != nil {
		return false
	}
	here, err := os.Lstat(from)
	return err != nil || !os.SameFile(here, there)
}

// Delete removes the file or folder at p.
func (r *Roots) Delete(p string) error { return r.Plain().Delete(p) }

// Delete removes the file or folder at p.
func (a Access) Delete(p string) error {
	full, err := a.Resolve(p)
	if err != nil {
		return err
	}
	if a.roots.protected(full) {
		return code("protected")
	}
	st, err := os.Lstat(full)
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

// clean normalizes a path from the dashboard. It always starts with "/".
func clean(p string) (string, error) {
	if strings.Contains(p, "\x00") {
		return "", code("invalid_path")
	}
	if p == "" {
		p = "/"
	}
	if !strings.HasPrefix(p, "/") {
		p = "/" + p
	}
	return path.Clean(p), nil
}

// ValidName is a name a person may give a file: one path segment, and not
// hidden unless this access has hidden names. A secret name is never one.
func (a Access) ValidName(name string) bool {
	if name == "" || name == "." || name == ".." || secretNames[name] {
		return false
	}
	if strings.HasPrefix(name, ".") && !a.Hidden {
		return false
	}
	return !strings.ContainsAny(name, "/\\\x00")
}

func contains(root, target string) bool {
	root = filepath.Clean(root)
	target = filepath.Clean(target)
	if root == target {
		return true
	}
	rel, err := filepath.Rel(root, target)
	if err != nil {
		return false
	}
	return rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator))
}
