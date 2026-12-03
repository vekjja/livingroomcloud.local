package system

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// fakeNet is NetworkManager and the air around one radio. Time only moves
// when the supervisor waits or when an operation takes time.
type fakeNet struct {
	clock    time.Time
	start    time.Time
	radio    WifiDevice
	cable    bool
	profiles []wifiProfile
	air      []seenAP
	refuse   map[string]bool // networks that turn the join down
	stations int
	blind    bool // the radio cannot scan while it shares
	blocked  bool // the radio is switched off, not just slow to start
	calls    []string
	events   []fakeEvent
}

type fakeEvent struct {
	at time.Time
	do func()
}

const (
	homeNear = "AA:AA:AA:AA:AA:01"
	homeFar  = "AA:AA:AA:AA:AA:02"
)

func newFakeNet(profiles ...wifiProfile) *fakeNet {
	start := time.Date(2026, 12, 3, 12, 0, 0, 0, time.UTC)
	all := append([]wifiProfile{{Name: defaultAPConnection, SSID: "Living Room Cloud", Mode: "ap", Address: "10.0.0.10"}}, profiles...)
	return &fakeNet{
		clock:    start,
		start:    start,
		radio:    WifiDevice{Device: "wlan0", Type: "wifi", State: "disconnected"},
		profiles: all,
		refuse:   map[string]bool{},
	}
}

func home() wifiProfile {
	return wifiProfile{Name: "Home", SSID: "Home", Mode: "infrastructure", Autoconnect: true, Timestamp: 100}
}

func (n *fakeNet) watch(t *testing.T) *wifiWatch {
	t.Helper()
	w := newWifiWatch(n, filepath.Join(t.TempDir(), "fallback"))
	w.now = func() time.Time { return n.clock }
	return w
}

// run steps the supervisor for d of the model's time.
func (n *fakeNet) run(w *wifiWatch, d time.Duration) {
	end := n.clock.Add(d)
	for n.clock.Before(end) {
		n.clock = n.clock.Add(w.step(context.Background()))
	}
}

// runUntil steps until the call shows up and reports how long that took.
func (n *fakeNet) runUntil(t *testing.T, w *wifiWatch, call string, limit time.Duration) time.Duration {
	t.Helper()
	from := n.clock
	for n.clock.Sub(from) < limit {
		delay := w.step(context.Background())
		if n.count(call) > 0 {
			return n.clock.Sub(from)
		}
		n.clock = n.clock.Add(delay)
	}
	t.Fatalf("%q did not happen within %s; calls: %v", call, limit, n.calls)
	return 0
}

func (n *fakeNet) after(d time.Duration, do func()) {
	n.events = append(n.events, fakeEvent{at: n.clock.Add(d), do: do})
}

func (n *fakeNet) count(prefix string) int {
	total := 0
	for _, call := range n.calls {
		if strings.HasPrefix(call, prefix) {
			total++
		}
	}
	return total
}

func (n *fakeNet) forget() { n.calls = nil }

func (n *fakeNet) profile(name string) *wifiProfile { return profileNamed(n.profiles, name) }

func (n *fakeNet) connect(name string) {
	n.radio.State, n.radio.Connection = "connected", name
}

func (n *fakeNet) Devices(context.Context) ([]WifiDevice, error) {
	keep := n.events[:0]
	for _, event := range n.events {
		if !event.at.After(n.clock) {
			event.do()
			continue
		}
		keep = append(keep, event)
	}
	n.events = keep
	devices := []WifiDevice{n.radio, {Device: "lo", Type: "loopback", State: "connected (externally)", Connection: "lo"}}
	if n.cable {
		devices = append(devices, WifiDevice{Device: "eth0", Type: "ethernet", State: "connected", Connection: "Wired connection 1"})
	} else {
		devices = append(devices, WifiDevice{Device: "eth0", Type: "ethernet", State: "unavailable"})
	}
	return devices, nil
}

func (n *fakeNet) Profiles(context.Context) ([]wifiProfile, error) {
	return append([]wifiProfile(nil), n.profiles...), nil
}

func (n *fakeNet) Survey(_ context.Context, _ string, mode scanMode) ([]seenAP, error) {
	n.calls = append(n.calls, "scan "+string(mode))
	if mode == scanFresh {
		n.clock = n.clock.Add(3 * time.Second)
	}
	active := n.profile(n.radio.Connection)
	if n.blind && active != nil && active.accessPoint() {
		return nil, nil
	}
	seen := append([]seenAP(nil), n.air...)
	if active != nil && !active.accessPoint() && n.radio.State == "connected" {
		for i := range seen {
			if seen[i].SSID == active.SSID && (active.BSSID == "" || strings.EqualFold(seen[i].BSSID, active.BSSID)) {
				seen[i].InUse = true
				break
			}
		}
	}
	return seen, nil
}

func (n *fakeNet) Up(_ context.Context, name, _ string, wait time.Duration) error {
	n.calls = append(n.calls, "up "+name)
	p := n.profile(name)
	if p == nil {
		return errors.New("no such profile")
	}
	if p.accessPoint() {
		n.clock = n.clock.Add(2 * time.Second)
		n.connect(name)
		return nil
	}
	reachable := seenSSID(n.air, p.SSID) && (p.BSSID == "" || seenBSSID(n.air, p.BSSID)) && !n.refuse[name]
	if !reachable {
		n.clock = n.clock.Add(wait)
		n.radio.State, n.radio.Connection = "disconnected", ""
		return errors.New("activation failed")
	}
	n.clock = n.clock.Add(6 * time.Second)
	n.connect(name)
	return nil
}

func (n *fakeNet) Down(_ context.Context, name string) error {
	n.calls = append(n.calls, "down "+name)
	if n.radio.Connection == name {
		n.radio.State, n.radio.Connection = "disconnected", ""
	}
	return nil
}

func (n *fakeNet) Modify(_ context.Context, name string, settings ...string) error {
	n.calls = append(n.calls, "modify "+name+" "+strings.Join(settings, " "))
	p := n.profile(name)
	if p == nil {
		return errors.New("no such profile")
	}
	for i := 0; i+1 < len(settings); i += 2 {
		switch settings[i] {
		case "802-11-wireless.bssid":
			p.BSSID = settings[i+1]
		case "connection.interface-name":
			p.Ifname = settings[i+1]
		}
	}
	return nil
}

func (n *fakeNet) Stations(context.Context, string) (int, error) { return n.stations, nil }

func (n *fakeNet) RadioOn(context.Context) error {
	n.calls = append(n.calls, "radio on")
	if n.blocked && n.radio.State == "unavailable" {
		n.radio.State = "disconnected"
	}
	return nil
}

func marked(w *wifiWatch) bool { return fallbackMarked(w.mark) }

// The Pi started its access point at every restart because the startup
// routine asked for the saved network again every ten seconds, which
// stopped each join before it had an address. A join in progress is
// NetworkManager's to finish.
func TestSupervisorLeavesAJoinAlone(t *testing.T) {
	pinned := home()
	pinned.BSSID = homeNear
	n := newFakeNet(pinned)
	n.air = []seenAP{{BSSID: homeNear, SSID: "Home", Channel: 11, Signal: 70}}
	n.after(3*time.Second, func() { n.radio.State, n.radio.Connection = "connecting (configuring)", "Home" })
	n.after(14*time.Second, func() { n.radio.State = "connecting (getting IP configuration)" })
	n.after(40*time.Second, func() { n.connect("Home") })
	w := n.watch(t)
	n.run(w, 10*time.Minute)

	if n.count("up ") != 0 || n.count("down ") != 0 || n.count("modify ") != 0 {
		t.Fatalf("the supervisor interfered with the join: %v", n.calls)
	}
	if n.count("scan yes") != 0 {
		t.Fatalf("a good link was scanned: %v", n.calls)
	}
	if marked(w) || !w.online {
		t.Fatal("the machine should be online with no access point")
	}
}

func TestSupervisorSharesAtOnceWithoutSavedNetworks(t *testing.T) {
	n := newFakeNet()
	n.air = []seenAP{{BSSID: "CC:00:00:00:00:01", SSID: "Next door", Channel: 6, Signal: 80}}
	w := n.watch(t)
	took := n.runUntil(t, w, "up "+defaultAPConnection, time.Minute)
	if took > 2*time.Second {
		t.Fatalf("the access point took %s", took)
	}
	if !marked(w) {
		t.Fatal("the access point should be marked as the server's own")
	}
	// The neighbour is on 6, so the access point goes to a clear channel.
	if n.count("modify "+defaultAPConnection+" 802-11-wireless.band bg 802-11-wireless.channel 1") != 1 {
		t.Fatalf("channel: %v", n.calls)
	}
}

func TestSupervisorSharesWhenNoSavedNetworkIsInRange(t *testing.T) {
	n := newFakeNet(home())
	n.air = []seenAP{{BSSID: "CC:00:00:00:00:01", SSID: "Hotel", Channel: 1, Signal: 60}}
	w := n.watch(t)
	took := n.runUntil(t, w, "up "+defaultAPConnection, 2*time.Minute)
	if took < settleStart+scanGap || took > 20*time.Second {
		t.Fatalf("the access point took %s", took)
	}
	// One scan can miss a network, so it looks twice, the second time fresh.
	if n.count("scan ") < 2 || n.count("scan yes") < 1 {
		t.Fatalf("scans: %v", n.calls)
	}
	if n.count("up Home") != 0 {
		t.Fatalf("a network that is not there was tried: %v", n.calls)
	}
	if !marked(w) {
		t.Fatal("the access point should be marked as the server's own")
	}
}

// NetworkManager never tries a profile pinned to an access point it
// cannot see. The supervisor frees it and asks once.
func TestSupervisorFreesAPinToAMissingAccessPoint(t *testing.T) {
	pinned := home()
	pinned.BSSID = "AA:AA:AA:AA:AA:99"
	n := newFakeNet(pinned)
	n.air = []seenAP{{BSSID: homeNear, SSID: "Home", Channel: 6, Signal: 66}}
	w := n.watch(t)
	n.run(w, time.Minute)

	if n.count("modify Home 802-11-wireless.bssid ") < 1 || n.count("up Home") != 1 {
		t.Fatalf("calls: %v", n.calls)
	}
	if n.count("up "+defaultAPConnection) != 0 || !w.online {
		t.Fatalf("the saved network should have been joined: %v", n.calls)
	}
	// Once online the profile is pinned to the access point it is on now.
	if got := n.profile("Home").BSSID; got != homeNear {
		t.Fatalf("pin = %q", got)
	}
}

func TestSupervisorAsksOnceThenShares(t *testing.T) {
	n := newFakeNet(home())
	n.air = []seenAP{{BSSID: homeNear, SSID: "Home", Channel: 6, Signal: 66}}
	n.refuse["Home"] = true // the router's password changed
	w := n.watch(t)
	took := n.runUntil(t, w, "up "+defaultAPConnection, 5*time.Minute)
	if n.count("up Home") != 1 {
		t.Fatalf("the saved network was asked %d times: %v", n.count("up Home"), n.calls)
	}
	if took > settleStart+joinWait+10*time.Second {
		t.Fatalf("the access point took %s", took)
	}
}

func TestSupervisorTriesAPinnedNetworkAgainUnpinned(t *testing.T) {
	pinned := home()
	pinned.BSSID = homeNear
	n := newFakeNet(pinned)
	n.air = []seenAP{{BSSID: homeNear, SSID: "Home", Channel: 6, Signal: 66}, {BSSID: homeFar, SSID: "Home", Channel: 1, Signal: 40}}
	n.refuse["Home"] = true
	w := n.watch(t)
	n.runUntil(t, w, "up "+defaultAPConnection, 5*time.Minute)
	if n.count("up Home") != 2 {
		t.Fatalf("joins = %d: %v", n.count("up Home"), n.calls)
	}
	if got := n.profile("Home").BSSID; got != "" {
		t.Fatalf("the pin should be gone after the access point refused, got %q", got)
	}
}

func TestSupervisorGivesUpOnAJoinThatNeverFinishes(t *testing.T) {
	n := newFakeNet(home())
	n.radio.State, n.radio.Connection = "connecting (configuring)", "Home"
	w := n.watch(t)
	took := n.runUntil(t, w, "up "+defaultAPConnection, 5*time.Minute)
	if took < startPatience || took > startPatience+3*time.Second {
		t.Fatalf("gave up after %s", took)
	}

	// A join that is already on the network and waiting for its address
	// gets a little longer.
	n = newFakeNet(home())
	n.radio.State, n.radio.Connection = "connecting (getting IP configuration)", "Home"
	w = n.watch(t)
	took = n.runUntil(t, w, "up "+defaultAPConnection, 5*time.Minute)
	if took < startPatience+addressGrace {
		t.Fatalf("gave up after %s", took)
	}
}

func TestSupervisorKeepsTheAccessPointOffOnACable(t *testing.T) {
	n := newFakeNet()
	n.cable = true
	w := n.watch(t)
	n.run(w, 30*time.Minute)
	if n.count("up ") != 0 {
		t.Fatalf("calls: %v", n.calls)
	}

	// With a saved network that is out of range it still does not share,
	// and it does not keep the radio scanning either.
	n = newFakeNet(home())
	n.cable = true
	n.air = []seenAP{{BSSID: homeNear, SSID: "Elsewhere", Channel: 6, Signal: 66}}
	w = n.watch(t)
	n.run(w, 30*time.Minute)
	if n.count("up ") != 0 {
		t.Fatalf("calls: %v", n.calls)
	}
	if got := n.count("scan "); got > 32 {
		t.Fatalf("%d scans in half an hour", got)
	}

	// When the network comes back and NetworkManager does not take it,
	// the supervisor asks for it.
	n.air = []seenAP{{BSSID: homeNear, SSID: "Home", Channel: 6, Signal: 66}}
	n.run(w, 2*time.Minute)
	if n.radio.Connection != "Home" {
		t.Fatalf("radio = %#v calls: %v", n.radio, n.calls)
	}
}

// A radio that takes a while to come up does not use up the time a join gets.
func TestSlowRadioDoesNotShortenTheJoin(t *testing.T) {
	n := newFakeNet(home())
	n.radio.State = "unavailable"
	n.after(30*time.Second, func() { n.radio.State, n.radio.Connection = "connecting (configuring)", "Home" })
	n.after(60*time.Second, func() { n.connect("Home") })
	n.air = []seenAP{{BSSID: homeNear, SSID: "Home", Channel: 6, Signal: 66}}
	w := n.watch(t)
	n.run(w, 3*time.Minute)
	if n.count("up ") != 0 || !w.online {
		t.Fatalf("calls: %v", n.calls)
	}
}

// A radio that cannot share is asked less and less often.
func TestAccessPointThatWillNotStartIsNotHammered(t *testing.T) {
	n := newFakeNet()
	n.profiles[0].Name = "elsewhere"
	n.profiles = append(n.profiles, wifiProfile{Name: defaultAPConnection, SSID: "Living Room Cloud", Mode: "ap"})
	w := n.watch(t)
	w.host = brokenAP{n}
	n.run(w, time.Hour)
	// Every five seconds would be 720.
	if got := n.count("up " + defaultAPConnection); got < 5 || got > 40 {
		t.Fatalf("%d attempts in an hour", got)
	}
}

type brokenAP struct{ *fakeNet }

func (b brokenAP) Up(ctx context.Context, name, dev string, wait time.Duration) error {
	b.calls = append(b.calls, "up "+name)
	return errors.New("this radio cannot share")
}

func TestSupervisorTurnsTheRadioOnAtStartup(t *testing.T) {
	n := newFakeNet()
	n.radio.State = "unavailable"
	n.blocked = true
	w := n.watch(t)
	n.runUntil(t, w, "up "+defaultAPConnection, time.Minute)
	if n.count("radio on") != 1 {
		t.Fatalf("calls: %v", n.calls)
	}
}

// sharing puts the model on the access point the supervisor started.
func sharing(t *testing.T, n *fakeNet) *wifiWatch {
	t.Helper()
	w := n.watch(t)
	n.connect(defaultAPConnection)
	if err := os.WriteFile(w.mark, []byte("test\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	return w
}

func TestAccessPointGoesBackToASavedNetwork(t *testing.T) {
	n := newFakeNet(home())
	n.air = []seenAP{{BSSID: "CC:00:00:00:00:01", SSID: "Next door", Channel: 1, Signal: 60}}
	w := sharing(t, n)

	// The router is still starting. The access point stays up and only looks.
	n.run(w, 4*time.Minute)
	if n.count("scan yes") != 1 || n.count("down ") != 0 {
		t.Fatalf("calls: %v", n.calls)
	}

	// The router is back.
	n.air = append(n.air, seenAP{BSSID: homeNear, SSID: "Home", Channel: 6, Signal: 70})
	n.run(w, 10*time.Minute)
	if n.count("down "+defaultAPConnection) != 1 || n.count("up Home") != 1 {
		t.Fatalf("calls: %v", n.calls)
	}
	if n.radio.Connection != "Home" || marked(w) || !w.online {
		t.Fatalf("radio = %#v marked=%v", n.radio, marked(w))
	}
}

func TestAccessPointWaitsWhileSomeoneIsOnIt(t *testing.T) {
	n := newFakeNet(home())
	n.air = []seenAP{{BSSID: homeNear, SSID: "Home", Channel: 6, Signal: 70}}
	n.stations = 1
	w := sharing(t, n)
	n.run(w, time.Hour)
	if len(n.calls) != 0 {
		t.Fatalf("calls: %v", n.calls)
	}

	// They left without choosing a network.
	n.stations = 0
	n.run(w, 3*time.Minute)
	if n.radio.Connection != "Home" {
		t.Fatalf("radio = %#v calls: %v", n.radio, n.calls)
	}
}

// Some radios cannot scan while they share. Those leave the access point
// for a moment to look, and wait longer each time nothing is found.
func TestBlindRadioLeavesTheAccessPointToLook(t *testing.T) {
	n := newFakeNet(home())
	n.blind = true
	n.air = []seenAP{{BSSID: "CC:00:00:00:00:01", SSID: "Next door", Channel: 1, Signal: 60}}
	w := sharing(t, n)

	n.run(w, 4*time.Minute)
	if n.count("down "+defaultAPConnection) != 1 || n.count("up "+defaultAPConnection) != 1 {
		t.Fatalf("calls: %v", n.calls)
	}
	if n.radio.Connection != defaultAPConnection || !marked(w) {
		t.Fatalf("the access point should be back: %#v", n.radio)
	}
	// The first look was after two minutes. The next is five minutes later.
	n.forget()
	n.run(w, 2*time.Minute)
	if len(n.calls) != 0 {
		t.Fatalf("it looked again too soon: %v", n.calls)
	}
	n.run(w, 3*time.Minute)
	if n.count("down "+defaultAPConnection) != 1 {
		t.Fatalf("calls: %v", n.calls)
	}
}

func TestAccessPointAPersonStartedStays(t *testing.T) {
	n := newFakeNet(home())
	n.air = []seenAP{{BSSID: homeNear, SSID: "Home", Channel: 6, Signal: 70}}
	w := n.watch(t)
	n.connect(defaultAPConnection)
	n.run(w, 6*time.Hour)
	if len(n.calls) != 0 {
		t.Fatalf("calls: %v", n.calls)
	}
}

func TestDropWaitsForTheRouter(t *testing.T) {
	pinned := home()
	pinned.BSSID = homeNear
	n := newFakeNet(pinned)
	homeAir := []seenAP{{BSSID: homeNear, SSID: "Home", Channel: 6, Signal: 70}}
	n.air = homeAir
	n.connect("Home")
	w := n.watch(t)
	n.run(w, time.Minute)
	n.forget()

	// The router restarts and is away for three minutes.
	n.radio.State, n.radio.Connection = "disconnected", ""
	n.air = nil
	n.run(w, 3*time.Minute)
	if n.count("up ") != 0 {
		t.Fatalf("calls: %v", n.calls)
	}
	n.air = homeAir
	n.run(w, time.Minute)
	if n.radio.Connection != "Home" || n.count("up "+defaultAPConnection) != 0 {
		t.Fatalf("radio = %#v calls: %v", n.radio, n.calls)
	}

	// A network that stays away is given up on, and the access point
	// keeps the machine reachable.
	n.forget()
	n.radio.State, n.radio.Connection = "disconnected", ""
	n.air = nil
	took := n.runUntil(t, w, "up "+defaultAPConnection, 30*time.Minute)
	if took < dropPatience || took > dropPatience+30*time.Second {
		t.Fatalf("the access point took %s", took)
	}
	if !marked(w) {
		t.Fatal("the access point should be marked as the server's own")
	}
}

func TestTunePinsAndMoves(t *testing.T) {
	n := newFakeNet(home())
	n.air = []seenAP{{BSSID: homeNear, SSID: "Home", Channel: 6, Signal: 70}, {BSSID: homeFar, SSID: "Home", Channel: 1, Signal: 90}}
	n.connect("Home")
	w := n.watch(t)
	n.run(w, 20*time.Minute)
	// A good link is pinned where it is and never scanned or moved, even
	// with a stronger access point nearby.
	if got := n.profile("Home").BSSID; got != homeNear {
		t.Fatalf("pin = %q", got)
	}
	if n.count("scan yes") != 0 || n.count("up ") != 0 || n.count("modify ") != 1 {
		t.Fatalf("calls: %v", n.calls)
	}

	// The signal drops. The radio moves to the access point that is clearly stronger.
	n.forget()
	n.air[0].Signal = 40
	n.run(w, 3*time.Minute)
	if got := n.profile("Home").BSSID; got != homeFar {
		t.Fatalf("pin = %q calls: %v", got, n.calls)
	}
	if n.count("up Home") != 1 {
		t.Fatalf("calls: %v", n.calls)
	}

	// A weak link with nothing better is not scanned every two minutes.
	n.forget()
	n.air = []seenAP{{BSSID: homeFar, SSID: "Home", Channel: 1, Signal: 35}}
	n.run(w, 30*time.Minute)
	if got := n.count("scan yes"); got < 2 || got > 4 {
		t.Fatalf("fresh scans = %d: %v", got, n.calls)
	}
	if n.count("up ") != 0 {
		t.Fatalf("calls: %v", n.calls)
	}
}

func TestSupervisorLeavesAnUnmanagedMachineAlone(t *testing.T) {
	n := newFakeNet()
	n.profiles = nil // no livingroom-ap profile: not set up for this
	w := n.watch(t)
	n.run(w, time.Hour)
	if len(n.calls) != 0 {
		t.Fatalf("calls: %v", n.calls)
	}
}

func TestAPersonsChangeStartsTheWaitAgain(t *testing.T) {
	n := newFakeNet(home())
	n.radio.State, n.radio.Connection = "connecting (configuring)", "Home"
	w := n.watch(t)
	n.run(w, startPatience-5*time.Second)
	wifiChanged()
	<-wifiPoke
	n.run(w, startPatience-5*time.Second)
	if n.count("up ") != 0 {
		t.Fatalf("the access point started during a join a person asked for: %v", n.calls)
	}
	n.run(w, 10*time.Second)
	if n.count("up "+defaultAPConnection) != 1 {
		t.Fatalf("calls: %v", n.calls)
	}
}

func TestLinkOf(t *testing.T) {
	ap := &wifiProfile{Name: defaultAPConnection, Mode: "ap"}
	client := &wifiProfile{Name: "Home", Mode: "infrastructure"}
	cases := []struct {
		state, connection string
		active            *wifiProfile
		want              wifiLink
	}{
		{"connected", "Home", client, linkClient},
		{"connected", defaultAPConnection, ap, linkSharing},
		{"connected", "", nil, linkIdle},
		{"connecting (prepare)", "Home", client, linkJoining},
		{"connecting (need authentication)", "Home", client, linkJoining},
		{"connecting (getting IP configuration)", defaultAPConnection, ap, linkSwitching},
		{"deactivating", "Home", client, linkJoining},
		{"disconnected", "", nil, linkIdle},
		{"connection failed", "", nil, linkIdle},
		{"unavailable", "", nil, linkOff},
		{"unmanaged", "", nil, linkOff},
	}
	for _, c := range cases {
		got := linkOf(WifiDevice{Device: "wlan0", Type: "wifi", State: c.state, Connection: c.connection}, c.active)
		if got != c.want {
			t.Errorf("%q with %q = %d, want %d", c.state, c.connection, got, c.want)
		}
	}
}

func TestFallbackMarkLivesInTheRuntimeDirectory(t *testing.T) {
	dir := t.TempDir()
	t.Setenv("RUNTIME_DIRECTORY", dir+":/run/other")
	if got := fallbackMark(); filepath.Dir(got) != dir {
		t.Fatalf("mark = %q", got)
	}
	t.Setenv("RUNTIME_DIRECTORY", "")
	if got := fallbackMark(); filepath.Dir(got) != filepath.Clean(os.TempDir()) {
		t.Fatalf("mark = %q", got)
	}
}
