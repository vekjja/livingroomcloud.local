package system

import (
	"strconv"
	"strings"
)

// parseProcNetDev reads receive and transmit byte counters from /proc/net/dev.
// iface limits the sum to one device. An empty iface sums every device except lo.
func parseProcNetDev(text, iface string) (rx, tx uint64) {
	for _, line := range strings.Split(text, "\n") {
		name, rest, ok := strings.Cut(line, ":")
		if !ok {
			continue
		}
		name = strings.TrimSpace(name)
		if name == "" || name == "lo" {
			continue
		}
		if iface != "" && name != iface {
			continue
		}
		fields := strings.Fields(rest)
		if len(fields) < 9 {
			continue
		}
		received, rxErr := strconv.ParseUint(fields[0], 10, 64)
		sent, txErr := strconv.ParseUint(fields[8], 10, 64)
		if rxErr != nil || txErr != nil {
			continue
		}
		rx += received
		tx += sent
	}
	return rx, tx
}

// parseNetstatIB reads link-level byte counters from `netstat -ibn`.
// Address rows repeat the same counters, so only <Link> rows are counted.
func parseNetstatIB(text, iface string) (rx, tx uint64) {
	lines := strings.Split(text, "\n")
	nameCol, networkCol, rxCol, txCol := -1, -1, -1, -1
	headerLen := 0
	addressCol := -1
	for _, line := range lines {
		fields := strings.Fields(line)
		if len(fields) == 0 {
			continue
		}
		if rxCol < 0 {
			for i, field := range fields {
				switch field {
				case "Name":
					nameCol = i
				case "Network":
					networkCol = i
				case "Address":
					addressCol = i
				case "Ibytes":
					rxCol = i
				case "Obytes":
					txCol = i
				}
			}
			headerLen = len(fields)
			continue
		}
		if nameCol < 0 || networkCol < 0 || rxCol < 0 || txCol < 0 {
			return 0, 0
		}
		if addressCol >= 0 && len(fields) == headerLen-1 {
			fields = append(fields[:addressCol], append([]string{""}, fields[addressCol:]...)...)
		}
		if len(fields) <= txCol || len(fields) <= rxCol || len(fields) <= networkCol {
			continue
		}
		name := fields[nameCol]
		if !strings.HasPrefix(fields[networkCol], "<Link") {
			continue
		}
		if name == "lo0" || strings.HasPrefix(name, "lo") {
			continue
		}
		if iface != "" && name != iface {
			continue
		}
		received, rxErr := strconv.ParseUint(fields[rxCol], 10, 64)
		sent, txErr := strconv.ParseUint(fields[txCol], 10, 64)
		if rxErr != nil || txErr != nil {
			continue
		}
		rx += received
		tx += sent
	}
	return rx, tx
}
