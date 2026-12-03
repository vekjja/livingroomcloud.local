//go:build linux

package videos

import (
	"log/slog"
	"sync"
	"syscall"
)

// Linux I/O priority: the class sits above 13 bits of class data. The idle
// class is served only when no other process is waiting for the disk.
const (
	ioprioWhoProcess = 1
	ioprioClassIdle  = 3
	ioprioClassShift = 13
)

var ioprioLog sync.Once

// yieldDisk puts a conversion behind everything else that wants the disk.
// A movie being watched reads the same card or drive ffmpeg is reading and
// writing, and on a Raspberry Pi that disk is the slowest part of the
// machine. The CPU cap does nothing for a picture that stalls on a read.
// Threads ffmpeg starts later inherit the setting from this first one.
func yieldDisk(pid int) {
	_, _, errno := syscall.Syscall(syscall.SYS_IOPRIO_SET, ioprioWhoProcess, uintptr(pid), ioprioClassIdle<<ioprioClassShift)
	ioprioLog.Do(func() {
		if errno != 0 {
			slog.Warn("🎬 could not lower the conversion's disk priority", "err", errno.Error())
			return
		}
		slog.Info("🎬 conversion yields the disk to playback", "via", "idle I/O class")
	})
}
