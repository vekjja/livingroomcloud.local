//go:build darwin

package system

import (
	"bufio"
	"bytes"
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

func readCPU() (idle, total uint64, cores int, load1, load5, load15 float64) {
	return 0, 0, 0, 0, 0, 0
}

func memory() (total, used, free uint64) {
	total, err := unix.SysctlUint64("hw.memsize")
	if err != nil || total == 0 {
		return 0, 0, 0
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	out, err := exec.CommandContext(ctx, "vm_stat").Output()
	if err != nil {
		return total, 0, total
	}
	page := uint64(4096)
	var pagesFree, speculative, inactive uint64
	sc := bufio.NewScanner(bytes.NewReader(out))
	for sc.Scan() {
		line := sc.Text()
		if strings.Contains(line, "page size of") {
			var n uint64
			if _, err := parsePageSize(line, &n); err == nil && n > 0 {
				page = n
			}
		}
		key, val, ok := vmPages(line)
		if !ok {
			continue
		}
		switch key {
		case "Pages free":
			pagesFree = val
		case "Pages speculative":
			speculative = val
		case "Pages inactive":
			inactive = val
		}
	}
	free = (pagesFree + speculative + inactive) * page
	if free > total {
		free = pagesFree * page
	}
	if free > total {
		free = total
	}
	used = total - free
	return total, used, free
}

func parsePageSize(line string, n *uint64) (int, error) {
	const marker = "page size of "
	i := strings.Index(line, marker)
	if i < 0 {
		return 0, strconv.ErrSyntax
	}
	rest := line[i+len(marker):]
	field := strings.Fields(rest)
	if len(field) == 0 {
		return 0, strconv.ErrSyntax
	}
	v, err := strconv.ParseUint(field[0], 10, 64)
	if err != nil {
		return 0, err
	}
	*n = v
	return 1, nil
}

func vmPages(line string) (string, uint64, bool) {
	line = strings.TrimSpace(line)
	if !strings.HasPrefix(line, "Pages ") {
		return "", 0, false
	}
	parts := strings.SplitN(line, ":", 2)
	if len(parts) != 2 {
		return "", 0, false
	}
	num := strings.Trim(strings.TrimSpace(parts[1]), ".")
	v, err := strconv.ParseUint(strings.Fields(num)[0], 10, 64)
	if err != nil {
		return "", 0, false
	}
	return strings.TrimSpace(parts[0]), v, true
}

func model() string {
	s, err := unix.Sysctl("hw.model")
	if err != nil || s == "" {
		return "darwin"
	}
	return s
}

func uptimeSeconds() int64 {
	tv, err := unix.SysctlTimeval("kern.boottime")
	if err != nil || tv.Sec <= 0 {
		return 0
	}
	sec := time.Now().Unix() - tv.Sec
	if sec < 0 {
		return 0
	}
	return sec
}

func diskAt(path string) (total, used, free uint64) {
	var st unix.Statfs_t
	if path == "" || unix.Statfs(path, &st) != nil || st.Bsize == 0 {
		return 0, 0, 0
	}
	bsize := uint64(st.Bsize)
	total = uint64(st.Blocks) * bsize
	free = uint64(st.Bavail) * bsize
	if free > total {
		free = total
	}
	used = total - free
	return total, used, free
}

func readNet(iface string) (rx, tx uint64) {
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	out, err := exec.CommandContext(ctx, "netstat", "-ibn").Output()
	if err != nil {
		return 0, 0
	}
	return parseNetstatIB(string(out), iface)
}

func readRSSI(iface string) (int, bool) {
	if iface == "" {
		return 0, false
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	out, err := exec.CommandContext(ctx, "ipconfig", "getsummary", iface).Output()
	if err != nil {
		return 0, false
	}
	for _, line := range strings.Split(string(out), "\n") {
		line = strings.TrimSpace(line)
		if !strings.HasPrefix(strings.ToUpper(line), "RSSI") {
			continue
		}
		parts := strings.SplitN(line, ":", 2)
		if len(parts) != 2 {
			continue
		}
		n, err := strconv.Atoi(strings.TrimSpace(parts[1]))
		if err == nil && n < 0 && n > -120 {
			return n, true
		}
	}
	return 0, false
}
