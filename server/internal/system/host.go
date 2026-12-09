// Package system reads the host the dashboard is running on.
package system

import (
	"net"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"
)

// DiskUsage reports the volume that holds path. A missing file uses its parent.
func DiskUsage(path string) (total, used, free uint64) {
	for path != "" {
		total, used, free = diskAt(path)
		if total > 0 {
			return total, used, free
		}
		parent := filepath.Dir(path)
		if parent == path {
			break
		}
		path = parent
	}
	return 0, 0, 0
}

// Version is the release this build came from. The dashboard and the server
// ship together, so they share it. A release build sets it with -ldflags;
// anything else is a development build.
var Version = "dev"

// Snapshot is what the dashboard shows about this machine.
type Snapshot struct {
	Hostname string `json:"hostname"`
	MDNS     string `json:"mdns"`
	IP       string `json:"ip"`
	MAC      string `json:"mac"`
	// Model is the board, such as "Raspberry Pi 5 Model B Rev 1.0".
	Model string `json:"model"`
	// Version is the server's release. Runtime is the Go it was built with.
	Version     string  `json:"version"`
	Runtime     string  `json:"runtime"`
	MemoryFree  uint64  `json:"memory_free"`
	MemoryTotal uint64  `json:"memory_total"`
	MemoryUsed  uint64  `json:"memory_used"`
	Disks       []Disk  `json:"disks"`
	RSSI        *int    `json:"rssi"`
	Uptime      int64   `json:"uptime"`
	CPUPercent  float64 `json:"cpu_percent"`
	CPUCores    int     `json:"cpu_cores"`
	Load1       float64 `json:"load1"`
	Load5       float64 `json:"load5"`
	Load15      float64 `json:"load15"`
	// NetDown and NetUp are bytes per second on the active interface.
	NetDown float64 `json:"net_down"`
	NetUp   float64 `json:"net_up"`
}

type cpuSample struct {
	idle  uint64
	total uint64
	at    time.Time
}

// Host caches a short-lived snapshot, so several dashboards asking at once
// cost one reading.
type Host struct {
	// reading is held for a whole Collect. The processor and network figures
	// are what changed since the reading before, so two readings taken at
	// once would measure a moment and report nothing, or a spike. The one
	// that waited is handed the snapshot the other just took.
	reading sync.Mutex

	mu       sync.Mutex
	snapAt   time.Time
	snap     Snapshot
	rssiAt   time.Time
	rssiBusy bool
	rssiOK   bool
	rssi     int
	cpuPrev  cpuSample
	netPrev  netSample
}

// Collect returns memory, disk, and network details.
func (h *Host) Collect() Snapshot {
	h.reading.Lock()
	defer h.reading.Unlock()
	h.mu.Lock()
	if time.Since(h.snapAt) < 750*time.Millisecond && h.snap.Hostname != "" {
		snap := h.snap
		h.mu.Unlock()
		return snap
	}
	h.mu.Unlock()

	host, _ := os.Hostname()
	ip, mac, iface := primaryInterface()
	total, used, free := memory()
	cpuPercent, cpuCores, load1, load5, load15 := h.cpuUsage()
	netDown, netUp := h.netRates(iface)

	h.mu.Lock()
	var rssi *int
	if h.rssiOK {
		n := h.rssi
		rssi = &n
	}
	stale := time.Since(h.rssiAt) > 10*time.Second
	if stale && !h.rssiBusy && iface != "" {
		h.rssiBusy = true
		go h.refreshRSSI(iface)
	}
	h.mu.Unlock()

	snap := Snapshot{
		Hostname:    host,
		MDNS:        mdnsName(host),
		IP:          ip,
		MAC:         mac,
		Model:       model(),
		Version:     Version,
		Runtime:     runtime.Version(),
		MemoryFree:  free,
		MemoryTotal: total,
		MemoryUsed:  used,
		Disks:       Discover(Home()),
		RSSI:        rssi,
		Uptime:      uptimeSeconds(),
		CPUPercent:  cpuPercent,
		CPUCores:    cpuCores,
		Load1:       load1,
		Load5:       load5,
		Load15:      load15,
		NetDown:     netDown,
		NetUp:       netUp,
	}
	h.mu.Lock()
	h.snap = snap
	h.snapAt = time.Now()
	h.mu.Unlock()
	return snap
}

// cpuUsage is the percent of busy time since the previous sample.
// A gap longer than a few seconds is discarded so the first look after
// the module was closed is not an average of the whole idle period.
func (h *Host) cpuUsage() (percent float64, cores int, load1, load5, load15 float64) {
	idle, total, cores, load1, load5, load15 := readCPU()
	now := time.Now()
	h.mu.Lock()
	prev := h.cpuPrev
	h.cpuPrev = cpuSample{idle: idle, total: total, at: now}
	h.mu.Unlock()
	if prev.total == 0 || total <= prev.total || now.Sub(prev.at) > 5*time.Second {
		return 0, cores, load1, load5, load15
	}
	return cpuPercent(prev.idle, prev.total, idle, total), cores, load1, load5, load15
}

type netSample struct {
	rx, tx uint64
	at     time.Time
	iface  string
}

// netRates is bytes per second since the previous sample on this interface.
// A gap longer than a few seconds is discarded so reopening the module does
// not report the idle time as a burst.
func (h *Host) netRates(iface string) (down, up float64) {
	rx, tx := readNet(iface)
	now := time.Now()
	h.mu.Lock()
	prev := h.netPrev
	h.netPrev = netSample{rx: rx, tx: tx, at: now, iface: iface}
	h.mu.Unlock()
	if prev.at.IsZero() || prev.iface != iface || now.Sub(prev.at) > 5*time.Second {
		return 0, 0
	}
	return netRate(prev.rx, prev.tx, rx, tx, now.Sub(prev.at))
}

func netRate(prevRx, prevTx, rx, tx uint64, elapsed time.Duration) (down, up float64) {
	seconds := elapsed.Seconds()
	if seconds <= 0 || rx < prevRx || tx < prevTx {
		return 0, 0
	}
	return float64(rx-prevRx) / seconds, float64(tx-prevTx) / seconds
}

func cpuPercent(prevIdle, prevTotal, idle, total uint64) float64 {
	if total <= prevTotal {
		return 0
	}
	dt := total - prevTotal
	var di uint64
	if idle > prevIdle {
		di = idle - prevIdle
	}
	if di > dt {
		di = dt
	}
	return float64(dt-di) / float64(dt) * 100
}

func (h *Host) refreshRSSI(iface string) {
	n, ok := readRSSI(iface)
	h.mu.Lock()
	h.rssiBusy = false
	h.rssiAt = time.Now()
	h.rssiOK = ok
	if ok {
		h.rssi = n
	}
	h.mu.Unlock()
}

// LocalName is the name the machine answers to at home, such as
// kevins-den.local.
func LocalName() string {
	host, _ := os.Hostname()
	return mdnsName(host)
}

func mdnsName(host string) string {
	if host == "" {
		return ""
	}
	if len(host) > 6 && host[len(host)-6:] == ".local" {
		return host
	}
	short := host
	for i := 0; i < len(host); i++ {
		if host[i] == '.' {
			short = host[:i]
			break
		}
	}
	return short + ".local"
}

func primaryInterface() (ip, mac, name string) {
	ifaces, err := net.Interfaces()
	if err != nil {
		return "", "", ""
	}
	for _, iface := range ifaces {
		if iface.Flags&net.FlagUp == 0 || iface.Flags&net.FlagLoopback != 0 {
			continue
		}
		addrs, err := iface.Addrs()
		if err != nil {
			continue
		}
		for _, addr := range addrs {
			ipnet, ok := addr.(*net.IPNet)
			if !ok || ipnet.IP.To4() == nil || ipnet.IP.IsLoopback() {
				continue
			}
			hw := iface.HardwareAddr.String()
			return ipnet.IP.String(), hw, iface.Name
		}
	}
	return "", "", ""
}

// parseMeminfo reads the memory this machine has and how much of it is
// available, in bytes, from the text of /proc/meminfo. The two lines wanted
// are near the top of some fifty, so the rest are not split and parsed to be
// thrown away.
func parseMeminfo(text string) (total, available uint64) {
	found := 0
	for line := range strings.SplitSeq(text, "\n") {
		key, rest, ok := strings.Cut(line, ":")
		if !ok || (key != "MemTotal" && key != "MemAvailable") {
			continue
		}
		fields := strings.Fields(rest)
		if len(fields) == 0 {
			continue
		}
		n, err := strconv.ParseUint(fields[0], 10, 64)
		if err != nil {
			continue
		}
		if key == "MemTotal" {
			total = n * 1024
		} else {
			available = n * 1024
		}
		if found++; found == 2 {
			break
		}
	}
	return total, available
}
