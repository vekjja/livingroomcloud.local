package system

import (
	"os"
	"path/filepath"
	"sort"
	"strings"
)

// Disk is one local volume the dashboard can show and browse.
// Path is where browsing starts: the home directory on the volume that
// holds it, and the mount point on every other volume.
type Disk struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Mount string `json:"mount"`
	Path  string `json:"path"`
	Total uint64 `json:"total"`
	Used  uint64 `json:"used"`
	Free  uint64 `json:"free"`
	Home  bool   `json:"home,omitempty"`
	// USB is a drive plugged into a USB port.
	USB bool `json:"usb,omitempty"`
}

type rawMount struct {
	id     string
	source string
	point  string
	total  uint64
	used   uint64
	free   uint64
	usb    bool
}

// Home is the directory this process treats as the user's home.
func Home() string {
	if v := os.Getenv("LIVINGROOM_HOME"); v != "" {
		return v
	}
	if st, err := os.Stat("/home/livingroomcloud"); err == nil && st.IsDir() {
		return "/home/livingroomcloud"
	}
	home, err := os.UserHomeDir()
	if err != nil || home == "" {
		return "."
	}
	return home
}

// Discover returns the local disks, one entry per device.
// Mounts are read from the operating system. Filesystem type names are not used.
func Discover(home string) []Disk {
	return disksFrom(collectMounts(), home)
}

func disksFrom(mounts []rawMount, home string) []Disk {
	home = filepath.Clean(home)
	groups := map[string][]rawMount{}
	order := make([]string, 0)
	for _, m := range mounts {
		if m.point == "" || m.id == "" {
			continue
		}
		m.point = filepath.Clean(m.point)
		if _, ok := groups[m.id]; !ok {
			order = append(order, m.id)
		}
		groups[m.id] = append(groups[m.id], m)
	}
	homeID := ""
	homeLen := -1
	for id, group := range groups {
		for _, m := range group {
			if !containsPath(m.point, home) {
				continue
			}
			if n := len(m.point); n > homeLen {
				homeID = id
				homeLen = n
			}
		}
	}
	out := make([]Disk, 0, len(order))
	for _, id := range order {
		chosen := chooseMount(groups[id], homeID == id, home)
		disk := Disk{
			ID:    id,
			Mount: chosen.point,
			Total: chosen.total,
			Used:  chosen.used,
			Free:  chosen.free,
			USB:   chosen.usb,
		}
		if id == homeID {
			disk.Path = home
			disk.Name = "Home"
			disk.Home = true
		} else if hiddenDisk(chosen.point) {
			continue
		} else {
			disk.Path = chosen.point
			disk.Name = diskName(chosen.point)
		}
		out = append(out, disk)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Home != out[j].Home {
			return out[i].Home
		}
		return strings.ToLower(out[i].Name) < strings.ToLower(out[j].Name)
	})
	return out
}

func chooseMount(group []rawMount, holdsHome bool, home string) rawMount {
	best := group[0]
	for _, m := range group[1:] {
		if betterMount(m, best, holdsHome, home) {
			best = m
		}
	}
	return best
}

func betterMount(next, best rawMount, holdsHome bool, home string) bool {
	if holdsHome {
		nextOK := containsPath(next.point, home)
		bestOK := containsPath(best.point, home)
		if nextOK != bestOK {
			return nextOK
		}
		if nextOK && len(next.point) != len(best.point) {
			return len(next.point) > len(best.point)
		}
	}
	if next.point == "/" {
		return best.point != "/"
	}
	if best.point == "/" {
		return false
	}
	return len(next.point) < len(best.point)
}

func hiddenDisk(mount string) bool {
	return strings.EqualFold(filepath.Base(filepath.Clean(mount)), "firmware")
}

func diskName(mount string) string {
	if mount == "/" || mount == "" {
		return "Disk"
	}
	return filepath.Base(mount)
}

func containsPath(root, target string) bool {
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

func blockSource(source string) bool {
	if !strings.HasPrefix(source, "/dev/") {
		return false
	}
	base := filepath.Base(source)
	switch {
	case strings.HasPrefix(base, "loop"),
		strings.HasPrefix(base, "ram"),
		strings.HasPrefix(base, "fd"):
		return false
	default:
		return true
	}
}
