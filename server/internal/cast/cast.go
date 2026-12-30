// Package cast plays videos and music on the devices of the home network
// that take them: a Chromecast and what has one built in, and a TV, a
// speaker or a console that speaks DLNA.
//
// A phone's browser can only hand a film to what its maker lets it: an
// iPhone to AirPlay, and nothing else. So the device does it. It looks for
// what is on the network, tells one of them an address of its own to play
// from, and is the remote for it: every open dashboard shows what plays
// there and steers it, as with the screen plugged into the device.
//
// One thing plays at a time. The device fetches the file from this server
// over the home network, under an address that holds a key made for that
// one sitting, as a cast device cannot sign in.
package cast

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"log/slog"
	"math"
	mathrand "math/rand/v2"
	"net"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

// The kinds of device, and of what plays.
const (
	Chromecast = "chromecast"
	DLNA       = "dlna"

	KindVideo = "video"
	KindMusic = "music"

	RepeatOff = "off"
	RepeatAll = "all"
	RepeatOne = "one"

	// MaxQueue bounds one play request, as the TV's does.
	MaxQueue = 10000
)

const (
	// A look around the network takes this long, and is not started again
	// sooner than scanEvery after the last one began.
	scanFor   = 3 * time.Second
	scanEvery = 10 * time.Second
	// A device that has not answered for this long is not listed any more.
	forgetAfter = 3 * time.Minute

	saveEvery = 10 * time.Second
	// How long one thing asked of a device may take, and loading a film.
	commandLimit = 5 * time.Second
	loadLimit    = 25 * time.Second
	// A device that has not answered this many times in a row is gone.
	lostAfter = 6
	// How long the dashboard is told why something did not play.
	problemFor = time.Minute
)

// pollEvery is how often a device is asked what it is doing. Tests shorten it.
var pollEvery = time.Second

// Problem is a refusal worded for the person holding the remote. The
// dashboard shows it as it is.
type Problem string

func (p Problem) Error() string { return string(p) }

// Device is something on the network that plays what it is sent.
type Device struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	// Kind is Chromecast or DLNA.
	Kind  string `json:"kind"`
	Model string `json:"model,omitempty"`
	// SoundOnly marks a speaker, which has no screen for a video.
	SoundOnly bool `json:"soundOnly,omitempty"`

	// addr is where a Chromecast listens, as host:port.
	addr string
	// transport and rendering are the addresses a DLNA device takes its
	// commands at. One without the second has no volume to set from here.
	transport string
	rendering string
	seen      time.Time
}

// host is the device's address on the network.
func (d Device) host() string {
	if d.Kind == Chromecast {
		host, _, _ := net.SplitHostPort(d.addr)
		return host
	}
	if u, err := url.Parse(d.transport); err == nil {
		return u.Hostname()
	}
	return ""
}

// Media is what a device is given to play.
type Media struct {
	// Name is the last part of the address the device fetches, which some
	// read the kind of file from.
	Name string
	// Type is the content type.
	Type     string
	Title    string
	Subtitle string
	// Art says there is a picture for it.
	Art bool
	// Duration is its length in seconds, when the library knows it.
	Duration float64
	// Stream marks a video that is repackaged as it is sent. A device cannot
	// jump in one, so a jump asks for it again from that second on.
	Stream bool

	// url and art are the addresses, which the sitting makes.
	url string
	art string
}

// Request is a list of things to play and where in it to start.
type Request struct {
	Kind     string
	Paths    []string
	Index    int
	Position float64
	Shuffle  bool
	Repeat   string
}

// Status is what plays on a device.
type Status struct {
	Device   Device
	Kind     string
	Path     string
	Index    int
	Count    int
	Loading  bool
	Paused   bool
	Position float64
	Duration float64
	Volume   float64
	Muted    bool
	Shuffle  bool
	Repeat   string
}

// Item is what an address a device fetches stands for.
type Item struct {
	Kind string
	Path string
	// Device is the kind of device that asks.
	Device string
}

// phases of what a device is doing with what it was given.
const (
	phaseLoading = "loading"
	phasePlaying = "playing"
	phasePaused  = "paused"
	// It played to its end.
	phaseEnded = "ended"
	// Somebody stopped it at the device, or gave the device something else.
	phaseStopped = "stopped"
	phaseFailed  = "failed"
)

// state is what a device said it is doing.
type state struct {
	Phase    string
	Position float64
	Duration float64
	// Volume is 0 to 1, or negative when the device did not say.
	Volume float64
	Muted  bool
}

// renderer is one device that is being played on.
type renderer interface {
	// LocalIP is this server's address as the device sees it.
	LocalIP() string
	// Load has the device play m from at seconds in.
	Load(ctx context.Context, m Media, at float64) error
	Play(ctx context.Context) error
	Pause(ctx context.Context) error
	Seek(ctx context.Context, seconds float64) error
	// Stop ends what plays and gives the device back.
	Stop(ctx context.Context) error
	Volume(ctx context.Context, level float64) error
	Mute(ctx context.Context, on bool) error
	State(ctx context.Context) (state, error)
	Close()
}

// Hub finds the devices and keeps the one sitting.
type Hub struct {
	// Port is the port this server answers on, where a device fetches from.
	Port func() int
	// Resolve says what a kind of device is given for a path.
	Resolve func(kind, path, device string) (Media, error)
	// Progress is told where a video is, and when it has finished, so it can
	// be continued later anywhere.
	Progress func(path string, seconds, duration float64, finished bool)
	// Heard is told of each song that played to its end.
	Heard func(path string)

	mu       sync.Mutex
	devices  map[string]Device
	scanning bool
	scanned  time.Time
	sitting  *sitting
	problem  string
	// problemOn is the name of the device the problem was with, and
	// problemAt when it was.
	problemOn string
	problemAt time.Time

	// described is what DLNA devices said about themselves, by the address
	// they said it at, so that each is asked once.
	described map[string]Device

	// Tests replace these.
	find func(ctx context.Context, h *Hub) []Device
	open func(ctx context.Context, d Device) (renderer, error)
}

// New makes a hub. Its fields are filled in before it is used.
func New() *Hub {
	return &Hub{devices: map[string]Device{}, described: map[string]Device{}, find: findDevices, open: openDevice}
}

// Renderer is a DLNA device that is known by the addresses it takes its
// commands at, and not from a search: `transport` for what plays, and
// `rendering` for the volume, which may be empty.
func Renderer(id, name, transport, rendering string) Device {
	return Device{ID: id, Name: name, Kind: DLNA, transport: transport, rendering: rendering}
}

// Remember lists a device that no search found.
func (h *Hub) Remember(d Device) {
	h.mu.Lock()
	defer h.mu.Unlock()
	d.seen = time.Now()
	h.devices[d.ID] = d
}

// Devices lists what was found, by name, and says whether a look around is
// under way. Asking starts one when the last is a while ago, so the list is
// kept current for as long as somebody has it open, and the network is left
// alone otherwise.
func (h *Hub) Devices() (list []Device, scanning bool) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if !h.scanning && time.Since(h.scanned) >= scanEvery {
		h.scanning = true
		h.scanned = time.Now()
		go h.scan()
	}
	list = make([]Device, 0, len(h.devices))
	for _, d := range h.devices {
		list = append(list, d)
	}
	sort.Slice(list, func(i, j int) bool {
		a, b := strings.ToLower(list[i].Name), strings.ToLower(list[j].Name)
		if a != b {
			return a < b
		}
		return list[i].ID < list[j].ID
	})
	return list, h.scanning
}

func (h *Hub) scan() {
	ctx, cancel := context.WithTimeout(context.Background(), scanFor+2*time.Second)
	defer cancel()
	found := h.find(ctx, h)
	now := time.Now()
	h.mu.Lock()
	defer h.mu.Unlock()
	for _, d := range found {
		if _, known := h.devices[d.ID]; !known {
			slog.Info("📡 found a device to cast to", "name", d.Name, "kind", d.Kind, "model", d.Model)
		}
		d.seen = now
		h.devices[d.ID] = d
	}
	for id, d := range h.devices {
		// The one that plays is kept, whether or not it answered this time.
		if h.sitting != nil && h.sitting.device.ID == id {
			continue
		}
		if now.Sub(d.seen) > forgetAfter {
			delete(h.devices, id)
		}
	}
	h.scanning = false
}

// findDevices looks for both kinds at once.
func findDevices(ctx context.Context, h *Hub) []Device {
	var wg sync.WaitGroup
	var casts, renderers []Device
	wg.Add(2)
	go func() {
		defer wg.Done()
		casts = findChromecasts(ctx, scanFor)
	}()
	go func() {
		defer wg.Done()
		renderers = h.findRenderers(ctx, scanFor)
	}()
	wg.Wait()
	// A TV with a Chromecast built in often speaks DLNA as well. It is
	// listed once, as the Chromecast, which says more about what it does.
	hosts := map[string]bool{}
	for _, d := range casts {
		hosts[d.host()] = true
	}
	out := casts
	for _, d := range renderers {
		if !hosts[d.host()] {
			out = append(out, d)
		}
	}
	return out
}

func openDevice(ctx context.Context, d Device) (renderer, error) {
	if d.Kind == Chromecast {
		return dialChromecast(ctx, d)
	}
	return dialDLNA(ctx, d)
}

// Live reports whether something plays on a device.
func (h *Hub) Live() bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.sitting != nil
}

// Status is what plays on a device. The second value is false when nothing does.
func (h *Hub) Status() (Status, bool) {
	h.mu.Lock()
	s := h.sitting
	h.mu.Unlock()
	if s == nil {
		return Status{}, false
	}
	return s.status(), true
}

// Problem is why the last thing sent to a device did not play, and the name
// of that device. It is forgotten when something is played again, and after
// a while by itself: it is news for whoever just pressed the button, and
// not for a dashboard that is opened the next day.
func (h *Hub) Problem() (problem, on string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.problem == "" || time.Since(h.problemAt) > problemFor {
		return "", ""
	}
	return h.problem, h.problemOn
}

// Forget drops that problem: something else was started since.
func (h *Hub) Forget() {
	h.mu.Lock()
	h.problem, h.problemOn = "", ""
	h.mu.Unlock()
}

// Item is what a device asks for with the key and the place in the list
// that are in an address.
func (h *Hub) Item(key string, index int) (Item, bool) {
	h.mu.Lock()
	s := h.sitting
	h.mu.Unlock()
	if s == nil || key == "" || subtle.ConstantTimeCompare([]byte(key), []byte(s.key)) != 1 {
		return Item{}, false
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if index < 0 || index >= len(s.paths) {
		return Item{}, false
	}
	return Item{Kind: s.kind, Path: s.paths[index], Device: s.device.Kind}, true
}

// Listed is the paths in the list that is playing, for whoever must not
// take one of those files away.
func (h *Hub) Listed() map[string]bool {
	h.mu.Lock()
	s := h.sitting
	h.mu.Unlock()
	if s == nil {
		return nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make(map[string]bool, len(s.paths))
	for _, path := range s.paths {
		out[path] = true
	}
	return out
}

// Play has the device with that id play the list in req, in place of
// whatever a device was playing. It answers once the device was reached.
// The film itself is loaded after that, and a device that turns it down is
// reported as the Problem.
func (h *Hub) Play(ctx context.Context, id string, req Request) error {
	if req.Kind != KindVideo && req.Kind != KindMusic {
		return Problem("Only videos and music can be cast")
	}
	if len(req.Paths) == 0 || len(req.Paths) > MaxQueue {
		return Problem("Nothing to play")
	}
	if req.Index < 0 || req.Index >= len(req.Paths) {
		req.Index = 0
	}
	h.mu.Lock()
	device, known := h.devices[id]
	old := h.sitting
	h.mu.Unlock()
	if !known {
		return Problem("That device is not on the network any more")
	}
	if h.Resolve == nil {
		return Problem("Casting is not set up on this device")
	}
	if device.SoundOnly && req.Kind == KindVideo {
		return Problem(device.Name + " is a speaker, so it only plays music")
	}
	// The one that was picked has to be something this device can be given.
	if _, err := h.Resolve(req.Kind, req.Paths[req.Index], device.Kind); err != nil {
		return asProblem(err, device.Name+" cannot play that")
	}
	h.Forget()

	// A list for the device that already plays replaces its list. The
	// connection stays, and so does the player on the device.
	if old != nil && old.device.ID == id && old.replace(req) {
		return nil
	}
	if old != nil {
		old.end(ctx, true)
	}
	opening, cancel := context.WithTimeout(ctx, commandLimit)
	r, err := h.open(opening, device)
	cancel()
	if err != nil {
		slog.Warn("📡 could not reach the device", "name", device.Name, "err", err)
		return Problem("Could not reach " + device.Name)
	}
	s := newSitting(h, device, r, req)
	h.mu.Lock()
	// Two taps at once: the later one has the device.
	if other := h.sitting; other != nil {
		h.mu.Unlock()
		other.end(ctx, true)
		h.mu.Lock()
	}
	h.sitting = s
	h.mu.Unlock()
	slog.Info("📡 casting", "to", device.Name, "kind", req.Kind, "count", len(req.Paths))
	go s.run()
	return nil
}

// Stop ends what plays on a device, when something does.
func (h *Hub) Stop(ctx context.Context) {
	h.mu.Lock()
	s := h.sitting
	h.mu.Unlock()
	if s != nil {
		s.end(ctx, true)
	}
}

// Control is one press on the remote, as the TV's: pause, resume, toggle,
// stop, next, previous, seek (seconds), volume (0 to 1), mute, shuffle, and
// repeat (off, all, one).
func (h *Hub) Control(ctx context.Context, action string, value json.RawMessage) error {
	h.mu.Lock()
	s := h.sitting
	h.mu.Unlock()
	if s == nil {
		return Problem("Nothing is being cast")
	}
	return s.control(ctx, action, value)
}

func asProblem(err error, fallback string) error {
	if p, ok := err.(Problem); ok {
		return p
	}
	return Problem(fallback)
}

// sitting is one device playing one list, from the first film to the stop.
type sitting struct {
	hub    *Hub
	device Device
	r      renderer
	// key is in every address the device fetches.
	key string

	// op is held by whoever is talking to the device.
	op opLock

	mu      sync.Mutex
	kind    string
	paths   []string
	asGiven []string
	index   int
	repeat  string
	shuffle bool
	media   Media
	// base is where in the video a stream began. The device counts from
	// there.
	base     float64
	now      state
	readAt   time.Time
	loading  bool
	lastSave time.Time
	misses   int
	// reload is set when the item the list is at has to be given to the
	// device again, from that many seconds in: another list was sent, a
	// button went to the next one, or somebody jumped in a stream.
	reload *float64
	ended  bool

	stop context.CancelFunc
	life context.Context
}

func newSitting(h *Hub, d Device, r renderer, req Request) *sitting {
	raw := make([]byte, 16)
	_, _ = rand.Read(raw)
	life, stop := context.WithCancel(context.Background())
	s := &sitting{hub: h, device: d, r: r, key: hex.EncodeToString(raw), life: life, stop: stop}
	s.take(req)
	return s
}

// take makes req the list. Its caller holds mu, or nobody else has s yet.
func (s *sitting) take(req Request) {
	s.kind = req.Kind
	s.asGiven = append([]string(nil), req.Paths...)
	s.paths = append([]string(nil), req.Paths...)
	s.index = req.Index
	s.repeat = repeatOf(req.Repeat)
	s.shuffle = false
	if req.Shuffle {
		s.mix(true)
	}
	s.loading = true
	s.media = Media{}
	s.base = 0
	s.now = state{Phase: phaseLoading, Position: math.Max(0, req.Position), Volume: s.now.Volume, Muted: s.now.Muted}
	if s.readAt.IsZero() {
		s.now.Volume = -1
	}
	s.readAt = time.Now()
}

// mix shuffles what follows the one that plays, or puts the list back in
// the order it was given in. Its caller holds mu.
func (s *sitting) mix(on bool) {
	if len(s.paths) == 0 {
		return
	}
	current := s.paths[s.index]
	if on {
		rest := append(append([]string(nil), s.paths[:s.index]...), s.paths[s.index+1:]...)
		mathrand.Shuffle(len(rest), func(i, j int) { rest[i], rest[j] = rest[j], rest[i] })
		s.paths = append([]string{current}, rest...)
		s.index = 0
	} else {
		s.paths = append([]string(nil), s.asGiven...)
		for i, path := range s.paths {
			if path == current {
				s.index = i
				break
			}
		}
	}
	s.shuffle = on
}

func repeatOf(mode string) string {
	if mode == RepeatAll || mode == RepeatOne {
		return mode
	}
	return RepeatOff
}

// replace swaps the list for another while the device keeps the player. It
// answers false when the sitting is over, and has nothing to swap.
func (s *sitting) replace(req Request) bool {
	s.remember(false)
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.ended {
		return false
	}
	s.take(req)
	at := math.Max(0, req.Position)
	s.reload = &at
	return true
}

// run plays the list until it is through or somebody stops it.
func (s *sitting) run() {
	s.mu.Lock()
	at := s.now.Position
	s.mu.Unlock()
	if !s.load(at, true) {
		return
	}
	ticker := time.NewTicker(pollEvery)
	defer ticker.Stop()
	for {
		select {
		case <-s.life.Done():
			return
		case <-ticker.C:
		}
		s.mu.Lock()
		reload := s.reload
		s.reload = nil
		s.mu.Unlock()
		if reload != nil {
			if !s.load(*reload, true) {
				return
			}
			continue
		}
		if !s.look() {
			return
		}
	}
}

// base address of what the device fetches for the item at index.
func (s *sitting) address(index int) string {
	port := 80
	if s.hub.Port != nil {
		if p := s.hub.Port(); p > 0 {
			port = p
		}
	}
	return fmt.Sprintf("http://%s/cast/%s/%d", net.JoinHostPort(s.r.LocalIP(), strconv.Itoa(port)), s.key, index)
}

// load gives the device the item the list is at, from `at` seconds in. With
// `chosen`, an item the device cannot be given ends the sitting. Without, the
// list goes on to the next one. It answers false when the sitting is over.
func (s *sitting) load(at float64, chosen bool) bool {
	for tries := 0; ; tries++ {
		s.mu.Lock()
		index, count := s.index, len(s.paths)
		path := s.paths[index]
		kind := s.kind
		s.loading = true
		s.now.Phase, s.now.Position, s.now.Duration = phaseLoading, math.Max(0, at), 0
		s.readAt = time.Now()
		s.mu.Unlock()

		media, err := s.hub.Resolve(kind, path, s.device.Kind)
		if err == nil {
			base := s.address(index)
			media.url = base + "/" + url.PathEscape(media.Name)
			if media.Art {
				media.art = base + "/art.jpg"
			}
			from := at
			if media.Stream {
				// The stream starts where the film is to start, and the
				// device plays it from its beginning.
				if at > 0 {
					media.url += "?t=" + strconv.FormatFloat(at, 'f', 3, 64)
				}
				from = 0
			}
			s.mu.Lock()
			s.media = media
			s.base = 0
			if media.Stream {
				s.base = at
			}
			s.now.Duration = media.Duration
			s.mu.Unlock()
			ctx, cancel := context.WithTimeout(s.life, loadLimit)
			s.op.Lock()
			err = s.r.Load(ctx, media, from)
			s.op.Unlock()
			cancel()
		}
		if s.life.Err() != nil {
			return false
		}
		if err == nil {
			slog.Info("📡 cast", "to", s.device.Name, "path", path, "from", int(at), "stream", media.Stream)
			s.mu.Lock()
			s.misses = 0
			s.lastSave = time.Now()
			s.mu.Unlock()
			return true
		}
		slog.Warn("📡 the device did not take it", "to", s.device.Name, "path", path, "err", err)
		if chosen || tries+1 >= count || !s.step(1, false) {
			s.fail(asProblem(err, s.device.Name+" could not play "+titleOf(media, path)).Error())
			return false
		}
		at = 0
	}
}

func titleOf(m Media, path string) string {
	if m.Title != "" {
		return m.Title
	}
	if i := strings.LastIndex(path, "/"); i >= 0 {
		return path[i+1:]
	}
	return path
}

// step moves the list by delta. `wrap` goes round at the ends, for a list
// that repeats. It answers false at an end.
func (s *sitting) step(delta int, wrap bool) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	next := s.index + delta
	if next < 0 || next >= len(s.paths) {
		if !wrap {
			return false
		}
		next = (next + len(s.paths)) % len(s.paths)
	}
	s.index = next
	return true
}

// look asks the device what it is doing, and goes on with the list when the
// film or the song is through. It answers false when the sitting is over.
func (s *sitting) look() bool {
	ctx, cancel := context.WithTimeout(s.life, commandLimit)
	s.op.Lock()
	now, err := s.r.State(ctx)
	s.op.Unlock()
	cancel()
	if s.life.Err() != nil {
		return false
	}
	if err != nil {
		s.mu.Lock()
		s.misses++
		lost := s.misses >= lostAfter
		s.mu.Unlock()
		if lost {
			slog.Warn("📡 the device stopped answering", "name", s.device.Name, "err", err)
			s.remember(false)
			s.fail("Lost touch with " + s.device.Name)
			return false
		}
		return true
	}
	switch now.Phase {
	case phaseEnded:
		return s.through()
	case phaseStopped:
		// Somebody took the device, with its own remote or another app.
		slog.Info("📡 the device was stopped at the device", "name", s.device.Name)
		s.remember(false)
		s.end(context.Background(), false)
		return false
	case phaseFailed:
		s.mu.Lock()
		media, path := s.media, s.paths[s.index]
		s.mu.Unlock()
		s.fail(s.device.Name + " could not play " + titleOf(media, path))
		return false
	}
	s.mu.Lock()
	s.misses = 0
	s.keep(now)
	save := s.kind == KindVideo && now.Phase == phasePlaying && time.Since(s.lastSave) >= saveEvery
	if save {
		s.lastSave = time.Now()
	}
	s.mu.Unlock()
	if save {
		s.remember(false)
	}
	return true
}

// keep takes what the device said. Its caller holds mu.
func (s *sitting) keep(now state) {
	now.Position += s.base
	// A stream has no length of its own: what the device calls its length
	// is how much of it has come so far, which is never shown. A stream
	// whose length nobody knows has none, and the remote then has no
	// timeline to jump on. For a file, the library's length stands in until
	// the device has read it.
	if s.media.Stream {
		now.Duration = s.media.Duration
	} else if now.Duration <= 0 {
		now.Duration = s.media.Duration
	}
	if now.Volume < 0 {
		now.Volume, now.Muted = s.now.Volume, s.now.Muted
	}
	// While it loads, the device has no place yet. The one it was sent
	// with is the one to show.
	if now.Phase == phaseLoading && now.Position <= s.base {
		now.Position = s.now.Position
	}
	s.loading = now.Phase == phaseLoading
	s.now = now
	s.readAt = time.Now()
}

// through is what follows a film or a song that played to its end.
func (s *sitting) through() bool {
	s.mu.Lock()
	path, kind, repeat := s.paths[s.index], s.kind, s.repeat
	total := s.now.Duration
	s.mu.Unlock()
	if kind == KindVideo {
		if s.hub.Progress != nil {
			s.hub.Progress(path, total, total, true)
		}
	} else if s.hub.Heard != nil {
		s.hub.Heard(path)
	}
	if repeat != RepeatOne && !s.step(1, repeat == RepeatAll) {
		slog.Info("📡 the list is through", "on", s.device.Name)
		s.end(context.Background(), true)
		return false
	}
	return s.load(0, false)
}

// remember tells the library where the video is.
func (s *sitting) remember(finished bool) {
	s.mu.Lock()
	kind, loading := s.kind, s.loading
	path := ""
	if s.index < len(s.paths) {
		path = s.paths[s.index]
	}
	seconds, total := s.place(), s.now.Duration
	s.mu.Unlock()
	if kind != KindVideo || path == "" || s.hub.Progress == nil || (loading && seconds < 1) {
		return
	}
	s.hub.Progress(path, seconds, total, finished)
}

// place is where it is now: where the device last said, and on from there
// while it plays. Its caller holds mu.
func (s *sitting) place() float64 {
	at := s.now.Position
	if s.now.Phase == phasePlaying {
		at += math.Min(time.Since(s.readAt).Seconds(), 3)
	}
	if s.now.Duration > 0 {
		at = math.Min(at, s.now.Duration)
	}
	return math.Max(0, at)
}

func (s *sitting) status() Status {
	s.mu.Lock()
	defer s.mu.Unlock()
	st := Status{
		Device:   s.device,
		Kind:     s.kind,
		Index:    s.index,
		Count:    len(s.paths),
		Loading:  s.loading,
		Paused:   s.now.Phase == phasePaused,
		Position: s.place(),
		Duration: math.Max(0, s.now.Duration),
		Volume:   math.Max(0, math.Min(1, s.now.Volume)),
		Muted:    s.now.Muted,
		Shuffle:  s.shuffle,
		Repeat:   s.repeat,
	}
	if s.index < len(s.paths) {
		st.Path = s.paths[s.index]
	}
	return st
}

// fail ends the sitting and keeps why, for the dashboard to say.
func (s *sitting) fail(problem string) {
	s.hub.mu.Lock()
	if s.hub.sitting == s {
		s.hub.problem, s.hub.problemOn, s.hub.problemAt = problem, s.device.Name, time.Now()
	}
	s.hub.mu.Unlock()
	s.end(context.Background(), true)
}

// end is the sitting over. With `tell`, the device is told to stop, which it
// is not when it stopped by itself or went to somebody else.
func (s *sitting) end(ctx context.Context, tell bool) {
	s.mu.Lock()
	if s.ended {
		s.mu.Unlock()
		return
	}
	s.ended = true
	s.mu.Unlock()
	if tell {
		s.remember(false)
	}
	s.stop()
	s.hub.mu.Lock()
	if s.hub.sitting == s {
		s.hub.sitting = nil
	}
	s.hub.mu.Unlock()
	if tell {
		stopping, cancel := context.WithTimeout(context.WithoutCancel(ctx), commandLimit)
		s.op.Lock()
		if err := s.r.Stop(stopping); err != nil {
			slog.Debug("📡 the device did not stop", "name", s.device.Name, "err", err)
		}
		s.op.Unlock()
		cancel()
	}
	s.r.Close()
	slog.Info("📡 casting ended", "on", s.device.Name)
}

func (s *sitting) control(ctx context.Context, action string, value json.RawMessage) error {
	if action == "stop" {
		s.end(ctx, true)
		return nil
	}
	ctx, cancel := context.WithTimeout(ctx, commandLimit)
	defer cancel()
	s.mu.Lock()
	phase, stream, total := s.now.Phase, s.media.Stream, s.now.Duration
	s.mu.Unlock()
	var err error
	do := func(act func() error) {
		// A film that is still loading holds the device for a while.
		if !s.op.LockContext(ctx) {
			err = ctx.Err()
			return
		}
		err = act()
		s.op.Unlock()
	}
	set := func(change func()) {
		s.mu.Lock()
		change()
		s.readAt = time.Now()
		s.mu.Unlock()
	}
	switch action {
	case "pause", "resume", "toggle":
		pause := action == "pause" || (action == "toggle" && phase != phasePaused)
		if pause {
			do(func() error { return s.r.Pause(ctx) })
		} else {
			do(func() error { return s.r.Play(ctx) })
		}
		if err == nil {
			at := 0.0
			set(func() {
				s.now.Position = s.place()
				at = s.now.Position
				if pause {
					s.now.Phase = phasePaused
				} else if s.now.Phase == phasePaused {
					s.now.Phase = phasePlaying
				}
			})
			if pause && at > 0 {
				s.remember(false)
			}
		}
	case "next", "previous":
		delta := 1
		if action == "previous" {
			delta = -1
		}
		s.remember(false)
		s.mu.Lock()
		wrap := s.repeat == RepeatAll
		s.mu.Unlock()
		// At the first one, "previous" starts it again.
		if !s.step(delta, wrap) && delta > 0 {
			return Problem("That was the last one")
		}
		s.again(0)
	case "seek":
		seconds := math.Max(0, numberOf(value))
		if total > 0 {
			seconds = math.Min(seconds, total)
		}
		if stream {
			// A stream is asked for again from there.
			s.again(seconds)
			break
		}
		do(func() error { return s.r.Seek(ctx, seconds) })
		if err == nil {
			set(func() { s.now.Position = seconds })
			s.remember(false)
		}
	case "volume":
		level := math.Max(0, math.Min(1, numberOf(value)))
		do(func() error { return s.r.Volume(ctx, level) })
		if err == nil {
			set(func() { s.now.Volume = level })
		}
	case "mute":
		on := boolOf(value)
		do(func() error { return s.r.Mute(ctx, on) })
		if err == nil {
			set(func() { s.now.Muted = on })
		}
	case "shuffle":
		on := boolOf(value)
		s.mu.Lock()
		s.mix(on)
		s.mu.Unlock()
	case "repeat":
		var mode string
		_ = json.Unmarshal(value, &mode)
		s.mu.Lock()
		s.repeat = repeatOf(mode)
		s.mu.Unlock()
	default:
		return Problem(s.device.Name + " has no such button")
	}
	if err != nil {
		slog.Warn("📡 the device did not do that", "name", s.device.Name, "action", action, "err", err)
		return Problem(s.device.Name + " did not answer")
	}
	return nil
}

// again has the item the list is at loaded at the next turn of the loop,
// from `at` seconds in.
func (s *sitting) again(at float64) {
	s.mu.Lock()
	s.loading = true
	s.now.Phase, s.now.Position = phaseLoading, at
	s.readAt = time.Now()
	s.reload = &at
	s.mu.Unlock()
}

// opLock is a lock that whoever waits for it can give up on.
type opLock struct {
	once sync.Once
	held chan struct{}
}

func (l *opLock) init() { l.once.Do(func() { l.held = make(chan struct{}, 1) }) }

func (l *opLock) Lock() {
	l.init()
	l.held <- struct{}{}
}

func (l *opLock) LockContext(ctx context.Context) bool {
	l.init()
	select {
	case l.held <- struct{}{}:
		return true
	case <-ctx.Done():
		return false
	}
}

func (l *opLock) Unlock() { <-l.held }

func boolOf(data json.RawMessage) bool {
	var v bool
	_ = json.Unmarshal(data, &v)
	return v
}

func numberOf(data json.RawMessage) float64 {
	var v float64
	if json.Unmarshal(data, &v) != nil || math.IsNaN(v) || math.IsInf(v, 0) {
		return 0
	}
	return v
}
