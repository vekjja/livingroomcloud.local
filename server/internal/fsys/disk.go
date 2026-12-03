package fsys

import (
	"os"
	"path/filepath"
	"sort"
	"strings"
)

// Volume is one disk the file browser can open.
// Path is the directory browsing starts at, not necessarily the mount point.
type Volume struct {
	Name string
	Path string
	Home bool
}

func (r *Roots) SetVolumes(volumes []Volume) {
	copied := make([]Volume, len(volumes))
	copy(copied, volumes)
	r.volMu.Lock()
	r.volumes = copied
	r.volMu.Unlock()
}

// VolumeSnapshot is the disks the file browser may open.
func (r *Roots) VolumeSnapshot() []Volume { return r.volumesNow() }

func (r *Roots) volumesNow() []Volume {
	r.volMu.Lock()
	defer r.volMu.Unlock()
	out := make([]Volume, len(r.volumes))
	copy(out, r.volumes)
	return out
}

func (r *Roots) listDisks() []Entry {
	vols := r.volumesNow()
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

func (r *Roots) resolveDisk(virtual string) (string, error) {
	virtual, err := cleanVirtual(virtual)
	if err != nil {
		return "", err
	}
	if virtual == "/" {
		return "", code("invalid_path")
	}
	full := filepath.Clean(virtual)
	for _, vol := range r.volumesNow() {
		if vol.Path != "" && contains(vol.Path, full) {
			return full, nil
		}
	}
	return "", code("invalid_path")
}

func (r *Roots) diskRoot(virtual string) bool {
	virtual, err := cleanVirtual(virtual)
	if err != nil {
		return false
	}
	full := filepath.Clean(virtual)
	for _, vol := range r.volumesNow() {
		if filepath.Clean(vol.Path) == full {
			return true
		}
	}
	return false
}

func (r *Roots) listDiskPath(virtual string) ([]Entry, error) {
	virtual, err := cleanVirtual(virtual)
	if err != nil {
		return nil, err
	}
	if virtual == "/" {
		return r.listDisks(), nil
	}
	full, err := r.resolveDisk(virtual)
	if err != nil {
		return nil, err
	}
	st, err := os.Stat(full)
	if err != nil || !st.IsDir() {
		return nil, code("invalid_path")
	}
	dirents, err := os.ReadDir(full)
	if err != nil {
		return nil, code("file_open_failed")
	}
	out := make([]Entry, 0, len(dirents))
	for _, d := range dirents {
		name := d.Name()
		if strings.HasPrefix(name, ".") {
			continue
		}
		info, err := d.Info()
		if err != nil {
			continue
		}
		target := filepath.Join(full, name)
		isDir := d.IsDir()
		size := info.Size()
		modified := info.ModTime()
		if info.Mode()&os.ModeSymlink != 0 {
			resolved, err := filepath.EvalSymlinks(target)
			if err != nil || !r.onDisk(resolved) {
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
			Path:        filepath.Join(full, name),
			IsDirectory: isDir,
			Size:        size,
			Modified:    modified.UnixMilli(),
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

func (r *Roots) onDisk(full string) bool {
	full = filepath.Clean(full)
	for _, vol := range r.volumesNow() {
		if vol.Path != "" && contains(vol.Path, full) {
			return true
		}
	}
	return false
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
