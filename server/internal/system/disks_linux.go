//go:build linux

package system

import (
	"os"
	"path/filepath"
	"strings"

	"golang.org/x/sys/unix"
)

// collectMounts reads the mounted volumes worth showing: the root, the
// one that holds home, and anything on a disk.
func collectMounts(home string) []rawMount {
	data, err := os.ReadFile("/proc/self/mountinfo")
	if err != nil {
		return nil
	}
	var out []rawMount
	for _, line := range strings.Split(string(data), "\n") {
		id, point, source, ok := parseMountInfo(line)
		if !ok || point == "" {
			continue
		}
		if point != "/" && !containsPath(point, home) && !blockSource(source) {
			continue
		}
		var st unix.Statfs_t
		if unix.Statfs(point, &st) != nil || st.Blocks == 0 || st.Bsize == 0 {
			continue
		}
		total, used, free := usageFrom(uint64(st.Bsize), st.Blocks, st.Bavail)
		out = append(out, rawMount{
			id:    id,
			point: point,
			total: total,
			used:  used,
			free:  free,
			usb:   usbDevice(source),
		})
	}
	return out
}

func usageFrom(bsize, blocks, bavail uint64) (total, used, free uint64) {
	if bsize == 0 {
		return 0, 0, 0
	}
	total = blocks * bsize
	free = bavail * bsize
	if free > total {
		free = total
	}
	used = total - free
	return total, used, free
}

// usbDevice reports whether a disk such as /dev/sda1 hangs off a USB port.
// Its place in /sys says so: the path to the disk goes through the USB bus.
func usbDevice(source string) bool {
	if !strings.HasPrefix(source, "/dev/") {
		return false
	}
	if real, err := filepath.EvalSymlinks(source); err == nil {
		source = real
	}
	sys, err := filepath.EvalSymlinks(filepath.Join("/sys/class/block", filepath.Base(source)))
	return err == nil && strings.Contains(sys, "/usb")
}
