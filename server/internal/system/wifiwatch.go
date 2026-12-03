package system

import (
	"context"
	"log/slog"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

// The Wi-Fi supervisor.
//
// NetworkManager joins saved networks by itself, at startup and after a
// drop. The supervisor watches and stays out of its way: a join that is
// interrupted has to start again from the scan, and a server that keeps
// interrupting never lets one finish.
//
// It acts in four cases:
//
//   - No saved network can be joined. It shares the access point, so a
//     phone can open Living Room Cloud and choose a network.
//   - NetworkManager is not trying. A profile pinned to an access point
//     that is gone is never tried, so the supervisor frees it and asks once.
//   - The access point it started is idle. It looks for the saved networks
//     again and goes back to one, so a router that was slow to start does
//     not leave the machine off the network.
//   - The signal is weak. It moves the radio to a stronger access point of
//     the same network.
//
// An access point a person started from the dashboard is theirs: it stays
// until they join a network or the machine restarts.
const (
	watchQuick   = time.Second      // while the link is changing
	watchWaiting = 3 * time.Second  // during an outage the supervisor waits out
	watchIdle    = 5 * time.Second  // when no access point will follow
	watchSettled = 15 * time.Second // while the link is up

	// settle is how long NetworkManager gets to start a join by itself
	// once the radio is free.
	settleStart = 5 * time.Second
	settleProbe = time.Second

	// A join that works finishes in well under these. startPatience is
	// for a machine that has not been online since the server started.
	// dropPatience is for a link that was up: routers restart.
	startPatience = 45 * time.Second
	addressGrace  = 20 * time.Second
	dropPatience  = 5 * time.Minute

	joinWait   = 30 * time.Second
	apWait     = 20 * time.Second
	scanGap    = 4 * time.Second
	outageScan = 15 * time.Second
	idleScan   = time.Minute
	retryJoins = time.Minute

	tuneEvery   = 2 * time.Minute
	tuneWeak    = 10 * time.Minute
	busyRecheck = time.Minute
	profileKeep = 2 * time.Minute
	profileBusy = 10 * time.Second

	// Below this the link is weak enough to look for another access point.
	// NetworkManager's 50 is about -70 dBm. At or above it the radio is
	// left alone: a scan stalls traffic for a few seconds, and a move drops
	// the link for several, which a playing video cannot afford.
	weakSignal = 50
	// A smaller gap is scan noise and would drop the link to chase it.
	moveMargin = 8
)

// apRetryGaps is how long an idle access point waits between looks for the
// saved networks. The first is short for a router that starts slower than
// this machine.
var apRetryGaps = []time.Duration{2 * time.Minute, 5 * time.Minute, 10 * time.Minute, 15 * time.Minute}

func apRetryGap(failed int) time.Duration {
	if failed >= len(apRetryGaps) {
		failed = len(apRetryGaps) - 1
	}
	if failed < 0 {
		failed = 0
	}
	return apRetryGaps[failed]
}

// wifiGate keeps the supervisor and a request from the dashboard from
// switching the radio at the same time.
var wifiGate sync.Mutex

// wifiEpoch counts the changes a person made. The supervisor starts over
// when it moves.
var wifiEpoch atomic.Int64

var wifiPoke = make(chan struct{}, 1)

// wifiChanged tells the supervisor that a person joined a network or
// started the access point.
func wifiChanged() {
	wifiEpoch.Add(1)
	select {
	case wifiPoke <- struct{}{}:
	default:
	}
}

// fallbackMark is the file that says the server started the access point
// by itself. It lives in the service's runtime directory, which a restart
// of the machine clears. An access point without it was started by a person.
func fallbackMark() string {
	dir := strings.TrimSpace(os.Getenv("RUNTIME_DIRECTORY"))
	if i := strings.Index(dir, ":"); i >= 0 {
		dir = dir[:i]
	}
	if dir == "" {
		dir = os.TempDir()
	}
	return filepath.Join(dir, "livingroom-wifi-fallback")
}

func fallbackMarked(path string) bool {
	_, err := os.Stat(path)
	return err == nil
}

// wifiHost is what the supervisor needs from the machine. On the Pi that
// is NetworkManager. Tests give it a model.
type wifiHost interface {
	Devices(ctx context.Context) ([]WifiDevice, error)
	Profiles(ctx context.Context) ([]wifiProfile, error)
	Survey(ctx context.Context, dev string, mode scanMode) ([]seenAP, error)
	Up(ctx context.Context, profile, dev string, wait time.Duration) error
	Down(ctx context.Context, profile string) error
	Modify(ctx context.Context, profile string, settings ...string) error
	Stations(ctx context.Context, dev string) (int, error)
	RadioOn(ctx context.Context) error
}

type wifiLink int

const (
	linkOff       wifiLink = iota // the radio is not ready
	linkIdle                      // free, and NetworkManager is not joining
	linkJoining                   // NetworkManager is joining a network
	linkSwitching                 // the access point is starting
	linkClient
	linkSharing
)

func linkOf(radio WifiDevice, active *wifiProfile) wifiLink {
	state := strings.ToLower(strings.TrimSpace(radio.State))
	sharing := active != nil && active.accessPoint()
	switch {
	case strings.HasPrefix(state, "connected"), strings.HasPrefix(state, "100"):
		if radio.Connection == "" {
			return linkIdle
		}
		if sharing {
			return linkSharing
		}
		return linkClient
	case strings.HasPrefix(state, "connecting"), strings.HasPrefix(state, "deactivating"):
		if sharing {
			return linkSwitching
		}
		return linkJoining
	case strings.HasPrefix(state, "unavailable"), strings.HasPrefix(state, "unmanaged"):
		return linkOff
	}
	return linkIdle
}

// outage is one stretch without a link.
type outage struct {
	began     time.Time // never moved
	since     time.Time // what patience is counted from
	idleSince time.Time
	patient   bool // the link was up before, so wait longer
	probe     bool // the supervisor left its own access point to look
	seen      []seenAP
	scans     int
	scannedAt time.Time
	tried     map[string]int
	pinned    map[string]bool
	triedAt   time.Time
	radioOn   bool
}

func (o *outage) patience() time.Duration {
	if o.patient {
		return dropPatience
	}
	return startPatience
}

func (o *outage) settle() time.Duration {
	if o.probe {
		return settleProbe
	}
	return settleStart
}

// scanEvery and tick pace an outage. One that ends in the access point
// within the minute is watched closely. One that can last, because the
// link was up before or a cable keeps the machine reachable, is not worth
// a scan every few seconds: NetworkManager rejoins by itself when the
// network is back.
func (o *outage) scanEvery(wired bool) time.Duration {
	switch {
	case wired:
		return idleScan
	case o.patient:
		return outageScan
	}
	return scanGap
}

func (o *outage) tick(wired bool) time.Duration {
	switch {
	case wired:
		return watchIdle
	case o.patient:
		return watchWaiting
	}
	return watchQuick
}

// mayTry allows one join per saved network, and one more for a network
// that was first tried through a pinned access point.
func (o *outage) mayTry(p wifiProfile) bool {
	n := o.tried[p.Name]
	return n == 0 || (n == 1 && o.pinned[p.Name])
}

type wifiWatch struct {
	host wifiHost
	now  func() time.Time
	mark string

	epoch      int64
	profiles   []wifiProfile
	profilesAt time.Time
	settled    bool
	online     bool // a client link has been up since the server started or last shared
	retries    int  // looks from the access point that found nothing to join
	nextTune   time.Time
	nextTry    time.Time // when an idle access point looks again
	sharing    bool
	out        outage
	errors     int
	apFailures int
	said       string
}

func newWifiWatch(host wifiHost, mark string) *wifiWatch {
	return &wifiWatch{host: host, now: time.Now, mark: mark, epoch: wifiEpoch.Load()}
}

// runWifiWatch steps the supervisor until ctx ends.
func runWifiWatch(ctx context.Context, w *wifiWatch) {
	for {
		wifiGate.Lock()
		delay := w.step(ctx)
		wifiGate.Unlock()
		timer := time.NewTimer(delay)
		select {
		case <-ctx.Done():
			timer.Stop()
			return
		case <-wifiPoke:
			timer.Stop()
		case <-timer.C:
		}
	}
}

// say logs a situation once, not on every step.
func (w *wifiWatch) say(message string, args ...any) {
	if w.said == message {
		return
	}
	w.said = message
	slog.Info(message, args...)
}

// step looks at the radio once, acts if it has to, and returns how long to
// wait before the next look.
func (w *wifiWatch) step(ctx context.Context) time.Duration {
	if epoch := wifiEpoch.Load(); epoch != w.epoch {
		// A person joined a network or started the access point.
		w.epoch = epoch
		w.out = outage{}
		w.sharing = false
		w.settled = false
		w.nextTune = time.Time{}
		w.profilesAt = time.Time{}
	}
	devices, err := w.host.Devices(ctx)
	if err != nil {
		return w.failed()
	}
	radio, ok := chooseWifiDevice(devices)
	if !ok {
		w.say("📶 no Wi-Fi radio")
		w.out = outage{}
		return watchSettled
	}
	profiles, err := w.loadProfiles(ctx, radio)
	if err != nil {
		return w.failed()
	}
	w.errors = 0
	if profileNamed(profiles, defaultAPConnection) == nil {
		// This machine was not set up for Living Room Cloud Wi-Fi.
		w.say("📶 Wi-Fi is not managed here: no " + defaultAPConnection + " profile")
		w.out = outage{}
		w.settled = true
		return watchSettled
	}
	active := profileNamed(profiles, radio.Connection)
	switch link := linkOf(radio, active); link {
	case linkClient:
		return w.whileOnline(ctx, radio, active)
	case linkSharing:
		return w.whileSharing(ctx, radio, profiles)
	case linkSwitching:
		w.settled = false
		return watchQuick
	default:
		return w.whileDown(ctx, devices, radio, link, profiles)
	}
}

// failed backs off while NetworkManager does not answer. Early on that is
// a machine still starting, so the first waits are short.
func (w *wifiWatch) failed() time.Duration {
	w.errors++
	if w.errors > 15 {
		return 30 * time.Second
	}
	return 2 * time.Second
}

func (w *wifiWatch) loadProfiles(ctx context.Context, radio WifiDevice) ([]wifiProfile, error) {
	keep := profileBusy
	if w.settled {
		keep = profileKeep
	}
	known := radio.Connection == "" || profileNamed(w.profiles, radio.Connection) != nil
	if !w.profilesAt.IsZero() && known && w.now().Sub(w.profilesAt) < keep {
		return w.profiles, nil
	}
	profiles, err := w.host.Profiles(ctx)
	if err != nil {
		return nil, err
	}
	w.profiles = profiles
	w.profilesAt = w.now()
	return profiles, nil
}

func (w *wifiWatch) modify(ctx context.Context, profile string, settings ...string) {
	if err := w.host.Modify(ctx, profile, settings...); err != nil {
		slog.Warn("📶 could not change a Wi-Fi profile", "profile", profile, "err", err)
	}
	w.profilesAt = time.Time{}
}

func (w *wifiWatch) whileOnline(ctx context.Context, radio WifiDevice, active *wifiProfile) time.Duration {
	now := w.now()
	name := radio.Connection
	if active != nil && active.SSID != "" {
		name = active.SSID
	}
	if !w.online || !w.out.since.IsZero() {
		slog.Info("📶 Wi-Fi is connected", "network", name)
	}
	w.said = ""
	w.online = true
	w.retries = 0
	w.sharing = false
	w.out = outage{}
	w.settled = true
	_ = os.Remove(w.mark)
	if active != nil && !now.Before(w.nextTune) {
		w.nextTune = now.Add(tuneEvery)
		w.tune(ctx, radio.Device, *active)
	}
	return watchSettled
}

// tune keeps the profile pinned to the access point it is on, and moves to
// a stronger one once the signal is weak. NetworkManager does not scan in
// the background on a pinned profile, so a good link is never interrupted.
// A pin takes effect the next time the profile connects.
func (w *wifiWatch) tune(ctx context.Context, dev string, active wifiProfile) {
	if active.SSID == "" {
		return
	}
	seen, err := w.host.Survey(ctx, dev, scanCached)
	if err != nil {
		return
	}
	current, best := standing(seen, active.SSID)
	if current == nil || current.Signal < weakSignal {
		// Only a weak link is worth the stall of a scan.
		if seen, err = w.host.Survey(ctx, dev, scanFresh); err != nil {
			return
		}
		current, best = standing(seen, active.SSID)
		w.nextTune = w.now().Add(tuneWeak)
	}
	if current == nil {
		return
	}
	if current.Signal < weakSignal && !strings.EqualFold(best.BSSID, current.BSSID) && best.Signal >= current.Signal+moveMargin {
		slog.Info("📶 weak signal, moving to a stronger access point", "network", active.SSID, "from", current.Signal, "to", best.Signal)
		w.modify(ctx, active.Name, "802-11-wireless.bssid", best.BSSID)
		if err := w.host.Up(ctx, active.Name, dev, joinWait); err != nil {
			slog.Warn("📶 could not move to the stronger access point", "err", err)
		}
		w.nextTune = w.now().Add(tuneEvery)
		return
	}
	if !strings.EqualFold(active.BSSID, current.BSSID) {
		w.modify(ctx, active.Name, "802-11-wireless.bssid", current.BSSID)
	}
}

func (w *wifiWatch) whileSharing(ctx context.Context, radio WifiDevice, profiles []wifiProfile) time.Duration {
	now := w.now()
	w.out = outage{}
	w.settled = true
	if !w.sharing {
		w.sharing = true
		w.nextTry = now.Add(apRetryGap(w.retries))
	}
	if !fallbackMarked(w.mark) {
		// A person started it. It stays until they join a network.
		return watchSettled
	}
	saved := joinable(profiles)
	if len(saved) == 0 || now.Before(w.nextTry) {
		return watchSettled
	}
	if n, err := w.host.Stations(ctx, radio.Device); err == nil && n > 0 {
		// Someone is on the access point, most likely choosing a network.
		w.nextTry = now.Add(busyRecheck)
		return watchSettled
	}
	seen, err := w.host.Survey(ctx, radio.Device, scanFresh)
	blind := err != nil || len(seen) == 0
	if !blind && len(inRange(saved, seen)) == 0 {
		// The radio can look around while it shares, and nothing saved is there.
		w.retries++
		w.nextTry = w.now().Add(apRetryGap(w.retries))
		return watchSettled
	}
	if blind {
		// This radio cannot scan while it shares, so it has to stop to look.
		slog.Info("📶 pausing the access point to look for a saved network")
	} else {
		slog.Info("📶 a saved network is in range, leaving the access point")
	}
	if err := w.host.Down(ctx, defaultAPConnection); err != nil {
		slog.Warn("📶 could not stop the access point", "err", err)
		w.nextTry = w.now().Add(busyRecheck)
		return watchSettled
	}
	w.sharing = false
	w.settled = false
	w.out = outage{began: w.now(), since: w.now(), probe: true}
	return watchQuick
}

func (w *wifiWatch) whileDown(ctx context.Context, devices []WifiDevice, radio WifiDevice, link wifiLink, profiles []wifiProfile) time.Duration {
	now := w.now()
	w.settled = false
	w.sharing = false
	o := &w.out
	if o.since.IsZero() {
		*o = outage{began: now, since: now, patient: w.online}
		if w.online {
			slog.Warn("📶 Wi-Fi dropped")
		}
	}
	// A machine on a cable can be reached without the access point.
	wired := wiredUp(devices)
	down := now.Sub(o.since)

	switch link {
	case linkOff:
		o.idleSince = time.Time{}
		off := now.Sub(o.began)
		// Only at startup: a radio someone turned off later stays off.
		if !o.radioOn && !w.online && !wired && off >= settleStart {
			o.radioOn = true
			if err := w.host.RadioOn(ctx); err == nil {
				slog.Info("📶 turned the Wi-Fi radio on")
			}
		}
		if !o.patient {
			// A join cannot start before the radio is ready, so the wait
			// for one does not start either.
			o.since = now
		}
		if off >= time.Minute {
			return watchIdle
		}
		return o.tick(wired)
	case linkJoining:
		// NetworkManager is working on it. Leave it alone.
		o.idleSince = time.Time{}
		limit := o.patience()
		if strings.Contains(radio.State, "IP") {
			// It is on the network and waiting for an address.
			limit += addressGrace
		}
		if down >= limit && !wired {
			return w.share(ctx, devices, radio, profiles, "could not join "+radio.Connection)
		}
		return o.tick(wired)
	}

	if o.idleSince.IsZero() {
		o.idleSince = now
	}
	saved := joinable(profiles)
	if len(saved) == 0 {
		if wired {
			return watchSettled
		}
		return w.share(ctx, devices, radio, profiles, "no saved network")
	}
	if now.Sub(o.idleSince) < o.settle() {
		return watchQuick
	}
	if down >= o.patience() && !wired {
		return w.share(ctx, devices, radio, profiles, "the saved networks did not connect")
	}

	// NetworkManager is not joining anything. See what is in range.
	if o.scans == 0 || now.Sub(o.scannedAt) >= o.scanEvery(wired) {
		mode := scanRecent
		if o.scans > 0 {
			mode = scanFresh
		}
		seen, err := w.host.Survey(ctx, radio.Device, mode)
		if err != nil {
			return o.tick(wired)
		}
		o.seen = seen
		o.scans++
		o.scannedAt = w.now()
	}
	near := inRange(saved, o.seen)
	if (o.patient || wired) && !o.triedAt.IsZero() && now.Sub(o.triedAt) >= retryJoins {
		// A long outage asks again now and then.
		o.tried, o.pinned = nil, nil
	}
	for _, p := range near {
		if o.mayTry(p) {
			w.join(ctx, devices, radio.Device, p)
			return watchQuick
		}
	}
	if wired || o.patient {
		return o.tick(wired)
	}
	if len(near) == 0 {
		if o.scans < 2 {
			// One scan can miss a network. Look twice before giving up.
			return watchQuick
		}
		return w.share(ctx, devices, radio, profiles, "no saved network is in range")
	}
	names := make([]string, 0, len(near))
	for _, p := range near {
		names = append(names, p.SSID)
	}
	return w.share(ctx, devices, radio, profiles, "could not join "+strings.Join(names, ", "))
}

// join asks NetworkManager for one saved network and waits for the answer.
func (w *wifiWatch) join(ctx context.Context, devices []WifiDevice, dev string, p wifiProfile) {
	o := &w.out
	if o.tried == nil {
		o.tried = map[string]int{}
		o.pinned = map[string]bool{}
	}
	o.tried[p.Name]++
	o.triedAt = w.now()
	if p.Ifname != "" && !hasRadio(devices, p.Ifname) {
		// The profile was saved on a board with another radio.
		w.modify(ctx, p.Name, "connection.interface-name", "")
	}
	if p.BSSID != "" {
		if o.tried[p.Name] > 1 || !seenBSSID(o.seen, p.BSSID) {
			// The pinned access point is gone, or it just refused. Any
			// access point of this network will do.
			w.modify(ctx, p.Name, "802-11-wireless.bssid", "")
		} else {
			o.pinned[p.Name] = true
		}
	}
	slog.Info("📶 joining a saved network", "network", p.SSID)
	if err := w.host.Up(ctx, p.Name, dev, joinWait); err != nil {
		slog.Warn("📶 could not join a saved network", "network", p.SSID, "err", err)
	}
}

// share starts the access point because no saved network could be joined.
func (w *wifiWatch) share(ctx context.Context, devices []WifiDevice, radio WifiDevice, profiles []wifiProfile, why string) time.Duration {
	o := &w.out
	seen := o.seen
	if o.scans == 0 {
		seen, _ = w.host.Survey(ctx, radio.Device, scanRecent)
	}
	channel := quietChannel(channelHits(seen))
	settings := []string{"802-11-wireless.band", "bg", "802-11-wireless.channel", strconv.Itoa(channel)}
	if ap := profileNamed(profiles, defaultAPConnection); ap != nil && ap.Ifname != "" && !hasRadio(devices, ap.Ifname) {
		settings = append(settings, "connection.interface-name", "")
	}
	w.modify(ctx, defaultAPConnection, settings...)
	if err := w.host.Up(ctx, defaultAPConnection, radio.Device, apWait); err != nil {
		// Try again, less and less often: a radio that cannot share will
		// not learn to.
		w.apFailures++
		slog.Warn("📶 could not start the access point", "err", err, "attempt", w.apFailures)
		return min(time.Duration(w.apFailures)*5*time.Second, 5*time.Minute)
	}
	w.apFailures = 0
	if err := os.WriteFile(w.mark, []byte("The server started the access point.\n"), 0o644); err != nil {
		// Without the mark the access point counts as started by a person
		// and stays up.
		slog.Warn("📶 the access point will not go back to a saved network by itself", "err", err)
	}
	if o.probe {
		w.retries++
	}
	slog.Info("📶 sharing the access point", "why", why, "channel", channel)
	w.out = outage{}
	// The next outage is not a drop of a working link. If this access point
	// goes down, it comes back without the long wait.
	w.online = false
	w.sharing = true
	w.nextTry = w.now().Add(apRetryGap(w.retries))
	return watchQuick
}
