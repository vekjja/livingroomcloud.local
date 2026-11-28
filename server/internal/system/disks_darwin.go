//go:build darwin

package system

import (
	"bytes"
	"strconv"

	"golang.org/x/sys/unix"
)

func collectMounts() []rawMount {
	n, err := unix.Getfsstat(nil, unix.MNT_NOWAIT)
	if err != nil || n <= 0 {
		return nil
	}
	buf := make([]unix.Statfs_t, n)
	n, err = unix.Getfsstat(buf, unix.MNT_NOWAIT)
	if err != nil || n <= 0 {
		return nil
	}
	out := make([]rawMount, 0, n)
	seen := map[string]bool{}
	for _, st := range buf[:n] {
		if st.Flags&unix.MNT_LOCAL == 0 || st.Flags&unix.MNT_DONTBROWSE != 0 || st.Blocks == 0 {
			continue
		}
		point := cString(st.Mntonname[:])
		if point == "" {
			continue
		}
		id := fsid(st.Fsid.Val[0], st.Fsid.Val[1])
		if seen[id+"\x00"+point] {
			continue
		}
		seen[id+"\x00"+point] = true
		total, used, free := usageFrom(uint64(st.Bsize), uint64(st.Blocks), uint64(st.Bavail))
		out = append(out, rawMount{
			id:     id,
			source: cString(st.Mntfromname[:]),
			point:  point,
			total:  total,
			used:   used,
			free:   free,
		})
	}
	return out
}

func fsid(a, b int32) string {
	return strconv.FormatInt(int64(a), 10) + ":" + strconv.FormatInt(int64(b), 10)
}

func cString(b []byte) string {
	if i := bytes.IndexByte(b, 0); i >= 0 {
		b = b[:i]
	}
	return string(b)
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
