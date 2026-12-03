//go:build linux

package system

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// lookOnly is NetworkManager with every change turned into a note. It lets
// the supervisor take a real step on a real machine without touching it.
type lookOnly struct {
	nmHost
	wanted []string
}

func (h *lookOnly) Up(_ context.Context, profile, _ string, _ time.Duration) error {
	h.wanted = append(h.wanted, "up "+profile)
	return nil
}

func (h *lookOnly) Down(_ context.Context, profile string) error {
	h.wanted = append(h.wanted, "down "+profile)
	return nil
}

func (h *lookOnly) Modify(_ context.Context, profile string, settings ...string) error {
	h.wanted = append(h.wanted, "modify "+profile)
	return nil
}

func (h *lookOnly) RadioOn(context.Context) error {
	h.wanted = append(h.wanted, "radio on")
	return nil
}

func (h *lookOnly) Survey(ctx context.Context, dev string, mode scanMode) ([]seenAP, error) {
	if mode != scanCached {
		h.wanted = append(h.wanted, "scan "+string(mode))
	}
	return h.nmHost.Survey(ctx, dev, scanCached)
}

// TestLooksAtThisMachine reads the real NetworkManager and shows what the
// supervisor would do. It changes nothing and does not scan. Run it on the Pi:
//
//	GOOS=linux GOARCH=arm64 go test -c -o wifi.test ./internal/system/
//	LIVINGROOM_WIFI_PROBE=1 ./wifi.test -test.run LooksAtThisMachine -test.v
func TestLooksAtThisMachine(t *testing.T) {
	if os.Getenv("LIVINGROOM_WIFI_PROBE") == "" {
		t.Skip("set LIVINGROOM_WIFI_PROBE=1 on a machine with NetworkManager")
	}
	ctx := context.Background()
	host := nmHost{}

	started := time.Now()
	devices, err := host.Devices(ctx)
	if err != nil {
		t.Fatalf("devices: %v", err)
	}
	radio, ok := chooseWifiDevice(devices)
	if !ok {
		t.Fatalf("no Wi-Fi radio in %#v", devices)
	}
	profiles, err := host.Profiles(ctx)
	if err != nil {
		t.Fatalf("profiles: %v", err)
	}
	for _, p := range profiles {
		t.Logf("profile %q ssid=%q mode=%q pinned=%q radio=%q autoconnect=%v hidden=%v priority=%d last=%d address=%q secured=%v",
			p.Name, p.SSID, p.Mode, p.BSSID, p.Ifname, p.Autoconnect, p.Hidden, p.Priority, p.Timestamp, p.Address, apSecured(p.KeyMgmt))
	}
	seen, err := host.Survey(ctx, radio.Device, scanCached)
	if err != nil {
		t.Fatalf("survey: %v", err)
	}
	for _, ap := range seen {
		t.Logf("in range %+v", ap)
	}
	stations, err := host.Stations(ctx, radio.Device)
	t.Logf("stations=%d err=%v", stations, err)
	t.Logf("radio %+v link=%d wired=%v saved=%d near=%d (read in %s)", radio, linkOf(radio, profileNamed(profiles, radio.Connection)),
		wiredUp(devices), len(joinable(profiles)), len(inRange(joinable(profiles), seen)), time.Since(started).Round(time.Millisecond))

	started = time.Now()
	status, err := WifiStatus(ctx)
	if err != nil {
		t.Fatalf("status: %v", err)
	}
	t.Logf("status mode=%s connected=%v network=%+v ap=%+v profile=%+v fallback=%v (in %s)",
		status.Mode, status.Connected, status.Network, status.AP, status.Profile, status.Fallback, time.Since(started).Round(time.Millisecond))

	look := &lookOnly{}
	w := newWifiWatch(look, filepath.Join(t.TempDir(), "fallback"))
	started = time.Now()
	delay := w.step(ctx)
	t.Logf("one supervisor step took %s, next in %s, online=%v, would do: %v", time.Since(started).Round(time.Millisecond), delay, w.online, look.wanted)
}
