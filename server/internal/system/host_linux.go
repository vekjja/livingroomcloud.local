//go:build linux

package system

import (
	"context"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"time"

	"golang.org/x/sys/unix"
)

func osHostname() (string, error) { return os.Hostname() }

func sameDevice(a, b string) bool {
	var sa, sb unix.Stat_t
	if unix.Stat(a, &sa) != nil || unix.Stat(b, &sb) != nil {
		return true
	}
	return sa.Dev == sb.Dev
}

func memory() (total, used, free uint64) {
	b, err := os.ReadFile("/proc/meminfo")
	if err != nil {
		return 0, 0, 0
	}
	var memTotal, memAvail uint64
	for _, line := range strings.Split(string(b), "\n") {
		fields := strings.Fields(line)
		if len(fields) < 2 {
			continue
		}
		n, err := strconv.ParseUint(fields[1], 10, 64)
		if err != nil {
			continue
		}
		switch strings.TrimSuffix(fields[0], ":") {
		case "MemTotal":
			memTotal = n * 1024
		case "MemAvailable":
			memAvail = n * 1024
		}
	}
	if memAvail > memTotal {
		memAvail = memTotal
	}
	return memTotal, memTotal - memAvail, memAvail
}

func model() string {
	for _, p := range []string{
		"/sys/firmware/devicetree/base/model",
		"/proc/device-tree/model",
	} {
		b, err := os.ReadFile(p)
		if err == nil {
			s := strings.Trim(string(b), "\x00\n ")
			if s != "" {
				return s
			}
		}
	}
	return "linux"
}

func uptimeSeconds() int64 {
	b, err := os.ReadFile("/proc/uptime")
	if err != nil {
		return 0
	}
	field := strings.Fields(string(b))
	if len(field) == 0 {
		return 0
	}
	sec, err := strconv.ParseFloat(field[0], 64)
	if err != nil || sec < 0 {
		return 0
	}
	return int64(sec)
}

func diskAt(path string) (total, used, free uint64) {
	var st unix.Statfs_t
	if path == "" || unix.Statfs(path, &st) != nil || st.Bsize == 0 {
		return 0, 0, 0
	}
	bsize := uint64(st.Bsize)
	total = st.Blocks * bsize
	free = st.Bavail * bsize
	if free > total {
		free = total
	}
	used = total - free
	return total, used, free
}

func readRSSI(iface string) (int, bool) {
	if iface == "" {
		return 0, false
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	out, err := exec.CommandContext(ctx, "iw", "dev", iface, "link").Output()
	if err != nil {
		return 0, false
	}
	for _, line := range strings.Split(string(out), "\n") {
		line = strings.TrimSpace(line)
		if !strings.HasPrefix(line, "signal:") {
			continue
		}
		fields := strings.Fields(line)
		if len(fields) < 2 {
			continue
		}
		n, err := strconv.Atoi(fields[1])
		if err == nil && n < 0 && n > -120 {
			return n, true
		}
	}
	return 0, false
}
