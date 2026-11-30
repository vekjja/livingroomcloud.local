//go:build linux

package system

import (
	"context"
	"os"
	"os/exec"
	"runtime"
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

func readCPU() (idle, total uint64, cores int, load1, load5, load15 float64) {
	cores = runtime.NumCPU()
	b, err := os.ReadFile("/proc/stat")
	if err == nil {
		line, _, _ := strings.Cut(string(b), "\n")
		fields := strings.Fields(line)
		if len(fields) > 4 && fields[0] == "cpu" {
			for i := 1; i < len(fields); i++ {
				n, err := strconv.ParseUint(fields[i], 10, 64)
				if err != nil {
					continue
				}
				total += n
				if i == 4 || i == 5 {
					idle += n
				}
			}
		}
	}
	if load, err := os.ReadFile("/proc/loadavg"); err == nil {
		fields := strings.Fields(string(load))
		if len(fields) >= 3 {
			load1, _ = strconv.ParseFloat(fields[0], 64)
			load5, _ = strconv.ParseFloat(fields[1], 64)
			load15, _ = strconv.ParseFloat(fields[2], 64)
		}
	}
	return idle, total, cores, load1, load5, load15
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

func readNet(iface string) (rx, tx uint64) {
	b, err := os.ReadFile("/proc/net/dev")
	if err != nil {
		return 0, 0
	}
	return parseProcNetDev(string(b), iface)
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
