// Package system reads the host the dashboard is running on.
package system

import (
	"net"
	"path/filepath"
	"runtime"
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

// Version is the server version shown in the dashboard.
const Version = "0.1.0"

// Snapshot is the device-info object the dashboard already renders.
type Snapshot struct {
	Hostname   string `json:"hostname"`
	MDNS       string `json:"mdns"`
	IP         string `json:"ip"`
	MAC        string `json:"mac"`
	Chip       string `json:"chip"`
	FWVersion  string `json:"fw_version"`
	SDKVersion string `json:"sdk_version"`
	FreeHeap   uint64 `json:"free_heap"`
	TotalHeap  uint64 `json:"total_heap"`
	UsedHeap   uint64 `json:"used_heap"`
	LFSTotal   uint64 `json:"lfs_total"`
	LFSUsed    uint64 `json:"lfs_used"`
	SDTotal    uint64 `json:"sd_total"`
	SDUsed     uint64 `json:"sd_used"`
	Disks      []Disk `json:"disks"`
	RSSI       *int   `json:"rssi"`
	Uptime     int64  `json:"uptime"`
}

// Host caches a short-lived snapshot so the control socket can poll it.
type Host struct {
	mu       sync.Mutex
	snapAt   time.Time
	snap     Snapshot
	rssiAt   time.Time
	rssiBusy bool
	rssiOK   bool
	rssi     int
	iface    string
}

// Collect returns memory, disk, and network details.
// mediaPaths are the library folders. System disk usage is the volume that
// holds dataRoot, which is the OS disk when that directory lives on it.
func (h *Host) Collect(dataRoot string, mediaPaths []string) Snapshot {
	h.mu.Lock()
	if time.Since(h.snapAt) < 750*time.Millisecond && h.snap.Hostname != "" {
		snap := h.snap
		h.mu.Unlock()
		return snap
	}
	h.mu.Unlock()

	host, _ := hostname()
	ip, mac, iface := primaryInterface()
	total, used, free := memory()
	lfsTotal, lfsUsed, _ := DiskUsage(systemDisk(dataRoot))
	sdTotal, sdUsed, _ := MediaUsage(mediaPaths)

	h.mu.Lock()
	h.iface = iface
	if h.rssiOK {
		n := h.rssi
		h.snap.RSSI = &n
	} else {
		h.snap.RSSI = nil
	}
	stale := time.Since(h.rssiAt) > 10*time.Second
	if stale && !h.rssiBusy && iface != "" {
		h.rssiBusy = true
		go h.refreshRSSI(iface)
	}
	rssi := h.snap.RSSI
	h.mu.Unlock()

	snap := Snapshot{
		Hostname:   host,
		MDNS:       mdnsName(host),
		IP:         ip,
		MAC:        mac,
		Chip:       model(),
		FWVersion:  Version,
		SDKVersion: runtime.Version(),
		FreeHeap:   free,
		TotalHeap:  total,
		UsedHeap:   used,
		LFSTotal:   lfsTotal,
		LFSUsed:    lfsUsed,
		SDTotal:    sdTotal,
		SDUsed:     sdUsed,
		Disks:      Discover(Home()),
		RSSI:       rssi,
		Uptime:     uptimeSeconds(),
	}
	h.mu.Lock()
	h.snap = snap
	h.snapAt = time.Now()
	h.mu.Unlock()
	return snap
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

func hostname() (string, error) {
	return osHostname()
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
