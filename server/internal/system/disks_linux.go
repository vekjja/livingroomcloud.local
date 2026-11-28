//go:build linux

package system

import (
	"os"
	"strings"

	"golang.org/x/sys/unix"
)

func collectMounts() []rawMount {
	data, err := os.ReadFile("/proc/self/mountinfo")
	if err != nil {
		return nil
	}
	home := Home()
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
			id:     id,
			source: source,
			point:  point,
			total:  total,
			used:   used,
			free:   free,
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
