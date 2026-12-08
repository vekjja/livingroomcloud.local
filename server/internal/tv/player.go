// Package tv plays videos and music on the screen plugged into the device.
//
// The picture and the sound come from mpv, which provisioning starts as its
// own service on the HDMI output. This package is the remote control: it
// connects to mpv's control socket, tells it what to play, and reports what
// it is doing so that every open dashboard can show and steer it.
//
// A device that was not provisioned for a screen has no socket. The player
// then reports that no TV is available and the dashboard hides the buttons.
package tv

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"hash/fnv"
	"log/slog"
	"math"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

const (
	KindVideo = "video"
	KindMusic = "music"

	RepeatOff = "off"
	RepeatAll = "all"
	RepeatOne = "one"

	// DefaultSocket is where the provisioned mpv service listens.
	DefaultSocket = "/run/livingroom-tv/mpv.sock"

	// MaxQueue bounds one play request. A music library is the long case.
	MaxQueue = 10000

	retryEvery   = 3 * time.Second
	saveEvery    = 10 * time.Second
	commandLimit = 3 * time.Second

	// hushFor is how long a paused film is given to fill the sound output
	// with silence. mpv and the sound card hold about 300 ms between them.
	hushFor = 450 * time.Millisecond
)

// Problem is a refusal worded for the person holding the remote. The
// dashboard shows it as it is.
type Problem string

func (p Problem) Error() string { return string(p) }

// ErrUnavailable means no TV player is running on this device.
const ErrUnavailable = Problem("No TV is connected to this device")

// Track is one audio or subtitle track of the video on the TV.
type Track struct {
	ID       int    `json:"id"`
	Label    string `json:"label"`
	Language string `json:"language,omitempty"`
}

// Status is what the TV is doing. Kind is empty while it shows the logo.
type Status struct {
	Available bool   `json:"available"`
	Kind      string `json:"kind,omitempty"`
	// Path is the playing item, as the dashboard named it.
	Path      string  `json:"path,omitempty"`
	Index     int     `json:"index"`
	Count     int     `json:"count"`
	Loading   bool    `json:"loading,omitempty"`
	Paused    bool    `json:"paused"`
	Position  float64 `json:"position"`
	Duration  float64 `json:"duration"`
	Volume    float64 `json:"volume"`
	Muted     bool    `json:"muted"`
	Speed     float64 `json:"speed"`
	Shuffle   bool    `json:"shuffle"`
	Repeat    string  `json:"repeat"`
	Audio     int     `json:"audio"`
	Subtitle  int     `json:"subtitle"`
	Audios    []Track `json:"audios"`
	Subtitles []Track `json:"subtitles"`
	// Error is why the last thing sent to the TV did not play.
	Error string `json:"error,omitempty"`
	// Wallpaper is when the picture that replaces the logo was chosen, in
	// seconds since 1970. Zero means the TV shows the logo.
	Wallpaper int64 `json:"wallpaper"`
	// Installed says this device was set up to play on a TV. Without a
	// screen plugged in it is installed and not available.
	Installed bool `json:"installed"`
	// Slideshow is the folder of pictures chosen for the idle TV and how
	// they follow each other, Slides how many pictures it holds, and Picture
	// a mark that changes whenever the picture on the idle TV does.
	Slideshow Slideshow `json:"slideshow"`
	Slides    int       `json:"slides"`
	Picture   string    `json:"picture"`
	// Display is the resolution the screen is driven at, such as
	// "1920x1080". Modes are the ones it offers, largest first, and Native
	// is the one it asks for. Mode is the one chosen in the dashboard, or
	// empty while the screen's own choice is used. Modes is empty on a
	// device where the resolution cannot be chosen.
	Display string   `json:"display,omitempty"`
	Native  string   `json:"native,omitempty"`
	Modes   []string `json:"modes"`
	Mode    string   `json:"mode"`
}

// PlayRequest is a list of things to play and where in it to start.
type PlayRequest struct {
	Kind  string   `json:"kind"`
	Paths []string `json:"paths"`
	Index int      `json:"index"`
	// Position is where in the first item to start, in seconds.
	Position float64 `json:"position"`
	Shuffle  bool    `json:"shuffle"`
	Repeat   string  `json:"repeat"`
}

// Player controls the mpv that owns the screen.
type Player struct {
	// Socket is mpv's control socket.
	Socket string
	// Splash is the picture shown while nothing plays: the logo.
	Splash string
	// Wallpaper is where a picture of the owner's choosing is kept. While
	// that file is there it is shown in place of the logo.
	Wallpaper string
	// State is a file that remembers what was sent to the TV, so a server
	// that restarts during a film can still show and control it.
	State string
	// Resolve turns a path from the dashboard into the file to play.
	Resolve func(kind, path string) (string, error)
	// Progress is told where a video is, and when it has finished, so it can
	// be continued later on any device.
	Progress func(path string, seconds, duration float64, finished bool)
	// Heard is told of each song that played to its end.
	Heard func(path string)

	// ModeFile holds the resolution chosen in the dashboard, for the
	// launcher that starts mpv. Empty means none can be chosen.
	ModeFile string
	// SlidesFile remembers the folder of pictures chosen for the idle TV,
	// and Folder turns that folder, as the dashboard names it, into one on
	// disk.
	SlidesFile string
	Folder     func(path string) (string, error)

	// hdmi reports which HDMI socket has a screen. Tests replace it.
	hdmi func() int
	// display reports what is plugged into the HDMI outputs. Tests replace it.
	display func() screen
	// grace is how long a screen may be gone before mpv is ended. Tests
	// shorten it.
	grace time.Duration
	// retry is how long to wait before looking for mpv again. Tests shorten it.
	retry time.Duration
	// quiet is how long to wait for silence. Tests shorten it.
	quiet time.Duration

	// One play or stop at a time.
	queueMu sync.Mutex

	mu       sync.Mutex
	c        *conn
	media    *media
	file     string
	loading  bool
	startSet bool
	// splash is the picture that was last put up while nothing plays. mpv
	// stays paused until it is there.
	splash   string
	paused   bool
	position float64
	duration float64
	volume   float64
	muted    bool
	speed    float64
	audio    int
	subtitle int
	audios   []Track
	subs     []Track
	index    int
	count    int
	err      string
	offline  string
	// shown is the resolution mpv drives the screen at.
	shown string
	// pending is what a restarting mpv was playing.
	pending *resume
	// unplugged is when the screen was first seen gone.
	unplugged time.Time
	slides    slideState
}

// media is what the dashboard last sent to the TV.
type media struct {
	Kind    string `json:"kind"`
	Shuffle bool   `json:"shuffle"`
	Repeat  string `json:"repeat"`
	// Files maps each file on disk to the path the dashboard knows it by.
	Files map[string]string `json:"files"`
}

// Run keeps a connection to mpv for as long as ctx lives.
func (p *Player) Run(ctx context.Context) {
	if p.Socket == "" {
		return
	}
	wait := p.retry
	if wait <= 0 {
		wait = retryEvery
	}
	for {
		err := p.session(ctx)
		if ctx.Err() != nil {
			return
		}
		p.noteOffline(err)
		select {
		case <-ctx.Done():
			return
		case <-time.After(wait):
		}
	}
}

// noteOffline logs why there is no TV, once per reason. A device without a
// screen has no socket at all, which is not worth a line.
func (p *Player) noteOffline(err error) {
	reason := ""
	if err != nil && !errors.Is(err, os.ErrNotExist) && !errors.Is(err, errUnplugged) {
		reason = err.Error()
	}
	p.mu.Lock()
	changed := reason != p.offline
	p.offline = reason
	p.mu.Unlock()
	if changed && reason != "" {
		slog.Warn("📺 TV player is not reachable", "socket", p.Socket, "err", reason)
	}
}

func (p *Player) session(ctx context.Context) error {
	if _, err := os.Stat(p.Socket); err != nil {
		return err
	}
	c, err := dial(ctx, p.Socket)
	if err != nil {
		return err
	}
	defer p.detach(c)
	if err := p.setup(ctx, c); err != nil {
		return err
	}
	slog.Info("📺 TV player connected", "socket", p.Socket, "display", p.shownMode())
	if kept := p.takePending(); kept != nil {
		p.carryOn(ctx, c, kept)
	}
	ticker := time.NewTicker(saveEvery)
	defer ticker.Stop()
	every := screenEvery
	if p.grace > 0 && p.grace < every {
		every = p.grace
	}
	look := time.NewTicker(every)
	defer look.Stop()
	for {
		select {
		case <-ctx.Done():
			// The server is stopping. Its context is already over, and a
			// question asked with it would not be sent, so the place the
			// video is at is asked for with one that still runs.
			p.remember(context.WithoutCancel(ctx), c)
			return nil
		case <-c.done:
			return errClosed
		case <-look.C:
			if p.watchScreen(ctx, c) {
				return errUnplugged
			}
			p.turnSlide(ctx, c)
		case <-c.wake:
			for _, msg := range c.take() {
				p.handle(ctx, c, msg)
			}
		case <-ticker.C:
			p.mu.Lock()
			moving := p.media != nil && !p.paused && !p.loading
			p.mu.Unlock()
			if moving {
				p.remember(ctx, c)
			}
		}
	}
}

var observed = []string{
	"pause", "duration", "volume", "mute", "speed", "aid", "sid",
	"track-list", "playlist-pos", "playlist-count", "idle-active",
}

// setup tells mpv what to report and brings this player level with what mpv
// is already doing. mpv keeps playing while the server restarts.
func (p *Player) setup(ctx context.Context, c *conn) error {
	for i, name := range observed {
		if _, err := p.do(ctx, c, "observe_property", i+1, name); err != nil {
			return err
		}
	}
	// A still picture stays up until something replaces it.
	_ = p.set(ctx, c, "image-display-duration", "inf")
	// A paused film keeps sending silence to the TV. Left unfed, the Pi's
	// HDMI sound output can hold a steady tone until the film carries on.
	_ = p.set(ctx, c, "audio-stream-silence", true)
	p.chooseAudio(ctx, c)
	p.chooseDecoder(ctx, c)
	var width, height int
	_ = p.get(ctx, c, "display-width", &width)
	_ = p.get(ctx, c, "display-height", &height)
	shown := ""
	if width > 0 && height > 0 {
		shown = fmt.Sprintf("%dx%d", width, height)
	}

	var file string
	_ = p.get(ctx, c, "path", &file)
	// What was playing is only read back when mpv still has a file.
	var saved *media
	if file != "" {
		saved = p.loadState()
	}
	adopted := saved != nil && saved.Files[file] != ""

	p.mu.Lock()
	p.c = c
	p.offline = ""
	p.loading = false
	p.startSet = false
	p.shown = shown
	p.unplugged = time.Time{}
	if adopted {
		p.media = saved
		p.file = file
	} else {
		p.media = nil
		p.file = ""
	}
	p.mu.Unlock()

	if adopted {
		p.backdrop(ctx, c, saved.Kind)
		p.refresh(ctx, c)
		return nil
	}
	p.saveState(nil)
	return p.showSplash(ctx, c)
}

// backdrop gives a song with no cover of its own the logo to show, in place
// of a black screen. Everything else gets none: mpv shows a picture named
// this way in place of a film's own video.
func (p *Player) backdrop(ctx context.Context, c *conn, kind string) {
	files := []string{}
	if picture := p.picture(); kind == KindMusic && picture != "" {
		files = []string{picture}
	}
	_ = p.set(ctx, c, "cover-art-files", files)
	// A film is drawn as it is. A picture is first brought down to a size
	// every Pi can draw.
	fit := pictureFit
	if kind == KindVideo {
		fit = ""
	}
	_, _ = p.do(ctx, c, "vf", "set", fit)
}

func (p *Player) detach(c *conn) {
	c.shut()
	p.mu.Lock()
	was := p.c == c
	var path string
	var seconds, total float64
	if was {
		p.c = nil
		if p.media != nil && p.media.Kind == KindVideo {
			path, seconds, total = p.media.Files[p.file], p.position, p.duration
		}
		p.loading = false
	}
	p.mu.Unlock()
	if !was {
		return
	}
	slog.Info("📺 TV player disconnected")
	if path != "" && p.Progress != nil {
		p.Progress(path, seconds, total, false)
	}
}

func (p *Player) do(ctx context.Context, c *conn, args ...any) (json.RawMessage, error) {
	ctx, cancel := context.WithTimeout(ctx, commandLimit)
	defer cancel()
	return c.call(ctx, args...)
}

// get reads one property into out.
func (p *Player) get(ctx context.Context, c *conn, name string, out any) error {
	data, err := p.do(ctx, c, "get_property", name)
	if err != nil {
		return err
	}
	return json.Unmarshal(data, out)
}

func (p *Player) set(ctx context.Context, c *conn, name string, value any) error {
	_, err := p.do(ctx, c, "set_property", name, value)
	return err
}

// picture is what the TV shows while nothing plays: the owner's wallpaper
// when there is one, and the logo otherwise.
func (p *Player) picture() string {
	if slide := p.slide(false); slide != "" {
		return slide
	}
	if at := p.wallpaperTime(); at != 0 {
		return p.Wallpaper
	}
	return p.Splash
}

// Picture is the file the idle TV shows at this moment, for a preview.
func (p *Player) Picture() string { return p.picture() }

// pictureStamp changes whenever the idle picture does: another file, or
// the same file with other contents.
func (p *Player) pictureStamp() string {
	picture := p.picture()
	st, err := os.Stat(picture)
	if err != nil {
		return ""
	}
	sum := fnv.New32a()
	_, _ = sum.Write([]byte(picture))
	return fmt.Sprintf("%x-%x", sum.Sum32(), st.ModTime().UnixNano())
}

// wallpaperTime is when the wallpaper was chosen, or zero without one.
func (p *Player) wallpaperTime() int64 {
	if p.Wallpaper == "" {
		return 0
	}
	st, err := os.Stat(p.Wallpaper)
	if err != nil || !st.Mode().IsRegular() || st.Size() == 0 {
		return 0
	}
	return st.ModTime().Unix()
}

// ShowPicture puts the idle picture up again, after the wallpaper was
// changed. A TV that is playing something is left alone, and so is a device
// with no TV: both show the new picture the next time they are idle.
func (p *Player) ShowPicture(ctx context.Context) {
	c, err := p.connection()
	if err != nil {
		return
	}
	p.queueMu.Lock()
	defer p.queueMu.Unlock()
	p.mu.Lock()
	idle := p.media == nil
	p.mu.Unlock()
	if idle {
		_ = p.showSplash(ctx, c)
	}
}

// hush pauses what is playing and waits until only silence is on its way to
// the TV. The Pi's HDMI sound output holds on to what is in it when it is
// closed: cut off in the middle of a note, the TV is left with a steady tone.
func (p *Player) hush(ctx context.Context, c *conn) {
	p.mu.Lock()
	paused := p.paused
	p.mu.Unlock()
	if paused || p.set(ctx, c, "pause", true) != nil {
		return
	}
	wait := p.quiet
	if wait <= 0 {
		wait = hushFor
	}
	select {
	case <-c.done:
	case <-time.After(wait):
	}
}

// showSplash puts the logo on the screen. Without a picture the screen is
// left black. What was playing stays paused until the picture is there, so
// that nothing of it is heard again.
func (p *Player) showSplash(ctx context.Context, c *conn) error {
	_ = p.set(ctx, c, "start", "none")
	_ = p.set(ctx, c, "loop-file", "no")
	_ = p.set(ctx, c, "loop-playlist", "no")
	_ = p.set(ctx, c, "speed", 1)
	p.backdrop(ctx, c, "")
	if picture := p.picture(); picture != "" {
		if _, err := os.Stat(picture); err == nil {
			p.mu.Lock()
			p.splash = picture
			p.mu.Unlock()
			_, err := p.do(ctx, c, "loadfile", picture, "replace")
			return err
		}
	}
	_, err := p.do(ctx, c, "stop")
	return err
}

func (p *Player) handle(ctx context.Context, c *conn, msg message) {
	switch msg.Event {
	case "property-change":
		p.property(ctx, c, msg.Name, msg.Data)
	case "start-file":
		// The file mpv is opening. Asking here, in the order the events
		// came, is what ties a later "end-file" to the right file.
		var file string
		_ = p.get(ctx, c, "path", &file)
		p.mu.Lock()
		if p.media != nil && p.media.Files[file] != "" {
			p.file = file
			p.loading = true
			p.duration = 0
			// The first file opens at the position that was asked for.
			if !p.startSet {
				p.position = 0
			}
		}
		p.mu.Unlock()
	case "file-loaded":
		p.mu.Lock()
		reset := p.startSet
		p.startSet = false
		if p.media != nil {
			p.loading = false
		}
		p.mu.Unlock()
		// The starting position belonged to the first file only.
		if reset {
			_ = p.set(ctx, c, "start", "none")
		}
		p.splashed(ctx, c)
	case "end-file":
		p.ended(msg)
	}
}

// splashed lets mpv run again once the picture of the idle TV is up.
func (p *Player) splashed(ctx context.Context, c *conn) {
	p.mu.Lock()
	splash, idle, paused := p.splash, p.media == nil, p.paused
	p.mu.Unlock()
	if !idle || !paused || splash == "" {
		return
	}
	var file string
	if p.get(ctx, c, "path", &file) == nil && file == splash {
		_ = p.set(ctx, c, "pause", false)
	}
}

func (p *Player) ended(msg message) {
	p.mu.Lock()
	var path, kind string
	if p.media != nil {
		kind = p.media.Kind
		path = p.media.Files[p.file]
	}
	total := p.duration
	if path != "" && msg.Reason == "error" {
		p.err = "The TV could not play " + filepath.Base(path)
		slog.Warn("📺 TV playback failed", "path", path, "err", msg.FileError)
	}
	p.mu.Unlock()
	if path == "" || msg.Reason != "eof" {
		return
	}
	slog.Info("📺 TV finished", "path", path)
	if kind == KindVideo && p.Progress != nil {
		p.Progress(path, total, total, true)
	}
	if kind == KindMusic && p.Heard != nil {
		p.Heard(path)
	}
}

func (p *Player) property(ctx context.Context, c *conn, name string, data json.RawMessage) {
	if name == "idle-active" {
		if boolOf(data) {
			p.idle(ctx, c)
		}
		return
	}
	wasPaused := false
	p.mu.Lock()
	switch name {
	case "pause":
		wasPaused = p.paused
		p.paused = boolOf(data)
	case "duration":
		p.duration = numberOf(data)
	case "volume":
		p.volume = numberOf(data)
	case "mute":
		p.muted = boolOf(data)
	case "speed":
		p.speed = numberOf(data)
	case "aid":
		p.audio = int(numberOf(data))
	case "sid":
		p.subtitle = int(numberOf(data))
	case "playlist-pos":
		p.index = int(numberOf(data))
	case "playlist-count":
		p.count = int(numberOf(data))
	case "track-list":
		p.audios, p.subs = tracksOf(data)
	}
	paused := name == "pause" && p.paused && !wasPaused && p.media != nil
	p.mu.Unlock()
	if paused {
		p.remember(ctx, c)
	}
}

// idle runs when mpv has nothing left to play: the list ended, or the only
// file in it could not be opened. The logo goes back up.
func (p *Player) idle(ctx context.Context, c *conn) {
	// A play request may have arrived since mpv said this.
	var still bool
	if err := p.get(ctx, c, "idle-active", &still); err != nil || !still {
		return
	}
	p.queueMu.Lock()
	defer p.queueMu.Unlock()
	if err := p.get(ctx, c, "idle-active", &still); err != nil || !still {
		return
	}
	p.mu.Lock()
	had := p.media != nil
	p.media = nil
	p.file = ""
	p.loading = false
	p.mu.Unlock()
	if had {
		p.saveState(nil)
	}
	if err := p.showSplash(ctx, c); err != nil {
		slog.Warn("📺 could not show the TV logo", "err", err)
	}
}

// refresh reads where mpv is in the current file.
func (p *Player) refresh(ctx context.Context, c *conn) {
	var seconds float64
	if err := p.get(ctx, c, "time-pos", &seconds); err != nil {
		return
	}
	p.mu.Lock()
	if p.media != nil && !p.loading {
		p.position = seconds
	}
	p.mu.Unlock()
}

// remember saves where the video on the TV is.
func (p *Player) remember(ctx context.Context, c *conn) {
	p.mu.Lock()
	video := p.media != nil && p.media.Kind == KindVideo && !p.loading
	p.mu.Unlock()
	if !video || p.Progress == nil {
		return
	}
	p.refresh(ctx, c)
	p.report()
}

// report passes on the position this player last read. A video that
// reached its end is reported where that is noticed, not here.
func (p *Player) report() {
	p.mu.Lock()
	var path string
	if p.media != nil && p.media.Kind == KindVideo {
		path = p.media.Files[p.file]
	}
	seconds, total := p.position, p.duration
	p.mu.Unlock()
	if path != "" && p.Progress != nil {
		p.Progress(path, seconds, total, false)
	}
}

// Status reports what the TV is doing right now.
func (p *Player) Status(ctx context.Context) Status {
	p.mu.Lock()
	c := p.c
	playing := p.media != nil && !p.loading
	p.mu.Unlock()
	if c != nil && playing {
		p.refresh(ctx, c)
	}
	scr := p.screenNow()
	installed := p.installed()
	// The resolution that was chosen is only shown for a screen that
	// offers more than one, so it is only looked up for such a screen.
	choosable := len(scr.Modes) > 1 && p.canChooseMode()
	chosen := ""
	if choosable {
		chosen = p.chosenMode()
	}
	slideshow := p.slideshow()
	slides := len(p.slidePictures())
	picture := p.pictureStamp()
	// Looked at before the lock is taken: the disk is not asked anything
	// while the player is held.
	wallpaper := p.wallpaperTime()
	p.mu.Lock()
	defer p.mu.Unlock()
	st := Status{
		Slideshow: slideshow,
		Slides:    slides,
		Picture:   picture,
		Available: p.c != nil && scr.connected(),
		Installed: installed || p.c != nil,
		Volume:    clamp(p.volume/100, 0, 1),
		Muted:     p.muted,
		Speed:     1,
		Repeat:    RepeatOff,
		Audios:    []Track{},
		Subtitles: []Track{},
		Error:     p.err,
		Wallpaper: wallpaper,
		Modes:     []string{},
	}
	if st.Available {
		st.Display, st.Native = p.shown, scr.Native
		if choosable {
			st.Modes, st.Mode = scr.Modes, chosen
		}
	}
	// mpv is starting again, for a change of resolution. What it was playing
	// is on its way back, and is shown as that.
	if kept := p.pending; kept != nil && p.c == nil && scr.connected() && time.Now().Before(kept.until) {
		st.Available = true
		st.Volume, st.Muted = clamp(kept.volume/100, 0, 1), kept.muted
		if len(kept.req.Paths) > 0 {
			st.Kind, st.Path = kept.req.Kind, kept.req.Paths[kept.req.Index]
			st.Index, st.Count = kept.req.Index, len(kept.req.Paths)
			st.Loading, st.Paused = true, kept.paused
			st.Position = math.Max(0, kept.req.Position)
			st.Shuffle, st.Repeat = kept.req.Shuffle, repeatOf(kept.req.Repeat)
		}
		return st
	}
	if !st.Available || p.media == nil {
		return st
	}
	st.Kind = p.media.Kind
	st.Path = p.media.Files[p.file]
	st.Index = p.index
	st.Count = p.count
	st.Loading = p.loading
	st.Paused = p.paused
	st.Position = math.Max(0, p.position)
	st.Duration = math.Max(0, p.duration)
	if p.speed > 0 {
		st.Speed = p.speed
	}
	st.Shuffle = p.media.Shuffle
	st.Repeat = p.media.Repeat
	st.Audio = p.audio
	st.Subtitle = p.subtitle
	if p.audios != nil {
		st.Audios = p.audios
	}
	if p.subs != nil {
		st.Subtitles = p.subs
	}
	return st
}

func (p *Player) connection() (*conn, error) {
	// mpv outlives the screen for a few seconds. Nothing is sent to a TV
	// that is not there.
	if !p.screenNow().connected() {
		return nil, ErrUnavailable
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.c == nil {
		return nil, ErrUnavailable
	}
	return p.c, nil
}

func (p *Player) shownMode() string {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.shown
}

// Listed is what is on the TV and what is to follow, as the dashboard names
// it.
func (p *Player) Listed() map[string]bool {
	p.mu.Lock()
	defer p.mu.Unlock()
	out := map[string]bool{}
	if p.media != nil {
		for _, path := range p.media.Files {
			out[path] = true
		}
	}
	return out
}

// Play replaces whatever is on the TV with the items in req.
func (p *Player) Play(ctx context.Context, req PlayRequest) error {
	c, err := p.connection()
	if err != nil {
		return err
	}
	if req.Kind != KindVideo && req.Kind != KindMusic {
		return Problem("The TV plays videos and music")
	}
	if len(req.Paths) == 0 || len(req.Paths) > MaxQueue {
		return Problem("Nothing to play")
	}
	if req.Index < 0 || req.Index >= len(req.Paths) {
		req.Index = 0
	}
	if p.Resolve == nil {
		return ErrUnavailable
	}
	// The chosen item has to exist. Others that have gone are left out.
	files := make([]string, 0, len(req.Paths))
	known := make(map[string]string, len(req.Paths))
	place := make(map[string]int, len(req.Paths))
	first := 0
	for i, path := range req.Paths {
		file, err := p.Resolve(req.Kind, path)
		if err == nil && !filepath.IsAbs(file) {
			err = errors.New("not a file on this device")
		}
		if err == nil && i == req.Index {
			_, err = os.Stat(file)
		}
		if err != nil {
			if i == req.Index {
				return Problem("The TV cannot play " + filepath.Base(path))
			}
			continue
		}
		at, listed := place[file]
		if !listed {
			at = len(files)
		}
		if i == req.Index {
			first = at
		}
		if listed {
			continue
		}
		place[file] = at
		known[file] = path
		files = append(files, file)
	}
	next := &media{Kind: req.Kind, Shuffle: req.Shuffle, Repeat: repeatOf(req.Repeat), Files: known}

	p.queueMu.Lock()
	defer p.queueMu.Unlock()
	p.remember(ctx, c)

	start := "none"
	if req.Position >= 1 {
		start = fmt.Sprintf("%.3f", req.Position)
	}
	if err := p.set(ctx, c, "start", start); err != nil {
		return p.failed(err)
	}
	_ = p.set(ctx, c, "pause", false)
	_ = p.set(ctx, c, "speed", 1)
	p.backdrop(ctx, c, next.Kind)
	p.applyRepeat(ctx, c, next.Repeat)

	p.mu.Lock()
	p.media = next
	p.file = files[first]
	p.loading = true
	p.startSet = start != "none"
	p.position = math.Max(0, req.Position)
	p.duration = 0
	p.audios, p.subs = nil, nil
	p.err = ""
	p.mu.Unlock()

	if _, err := p.do(ctx, c, "loadfile", files[first], "replace"); err != nil {
		p.mu.Lock()
		p.media = nil
		p.file = ""
		p.loading = false
		p.mu.Unlock()
		_ = p.showSplash(ctx, c)
		return p.failed(err)
	}
	p.saveState(next)
	slog.Info("📺 playing on the TV", "kind", req.Kind, "path", known[files[first]], "items", len(files), "from", int(req.Position))
	// The picture is on its way. A long list, such as a whole music
	// library, is filled in behind it.
	if len(files) > 1 {
		go p.fill(c, next, files, first)
	}
	return nil
}

// fill adds the rest of a list around the item that is already playing:
// what follows it is appended, and what came before is moved in front.
// It stops as soon as something else is sent to the TV.
func (p *Player) fill(c *conn, list *media, files []string, first int) {
	ctx := context.Background()
	// A few at a time, so a stop or another play does not wait for all of it.
	step := func(work func() error) bool {
		p.queueMu.Lock()
		defer p.queueMu.Unlock()
		p.mu.Lock()
		current := p.media == list && p.c == c
		p.mu.Unlock()
		return current && work() == nil
	}
	const batch = 25
	after := files[first+1:]
	for from := 0; from < len(after); from += batch {
		chunk := after[from:min(from+batch, len(after))]
		ok := step(func() error {
			for _, file := range chunk {
				if _, err := p.do(ctx, c, "loadfile", file, "append"); err != nil {
					return err
				}
			}
			return nil
		})
		if !ok {
			return
		}
	}
	before := files[:first]
	for from := 0; from < len(before); from += batch {
		to := min(from+batch, len(before))
		ok := step(func() error {
			for i := from; i < to; i++ {
				if _, err := p.do(ctx, c, "loadfile", before[i], "append"); err != nil {
					return err
				}
				// The new entry is last. Its place is i from the front.
				if _, err := p.do(ctx, c, "playlist-move", len(files)-first+i, i); err != nil {
					return err
				}
			}
			return nil
		})
		if !ok {
			return
		}
	}
	if list.Shuffle {
		step(func() error {
			_, err := p.do(ctx, c, "playlist-shuffle")
			return err
		})
	}
}

func (p *Player) failed(err error) error {
	slog.Warn("📺 TV command failed", "err", err)
	if errors.Is(err, errClosed) {
		return ErrUnavailable
	}
	return Problem("The TV did not answer")
}

// Stop ends playback and puts the logo back.
func (p *Player) Stop(ctx context.Context) error {
	c, err := p.connection()
	if err != nil {
		return err
	}
	p.queueMu.Lock()
	defer p.queueMu.Unlock()
	p.remember(ctx, c)
	p.mu.Lock()
	had := p.media != nil
	p.media = nil
	p.file = ""
	p.loading = false
	p.startSet = false
	p.mu.Unlock()
	if had {
		p.saveState(nil)
		slog.Info("📺 TV stopped")
		p.hush(ctx, c)
	}
	if err := p.showSplash(ctx, c); err != nil {
		return p.failed(err)
	}
	return nil
}

// Control is one press on the remote. value is read by the actions that
// need one: seconds for "seek", 0 to 1 for "volume", a track id for
// "audio" and "subtitle" (0 turns subtitles off), a rate for "speed",
// true or false for "mute" and "shuffle", and off, all or one for "repeat".
func (p *Player) Control(ctx context.Context, action string, value json.RawMessage) error {
	if action == "stop" {
		return p.Stop(ctx)
	}
	if action == "resolution" {
		var mode string
		_ = json.Unmarshal(value, &mode)
		return p.SetResolution(ctx, mode)
	}
	c, err := p.connection()
	if err != nil {
		return err
	}
	p.mu.Lock()
	on := p.media != nil
	paused := p.paused
	p.mu.Unlock()
	// The volume is the TV's, playing or not. Everything else needs
	// something on the screen.
	if !on && action != "volume" && action != "mute" {
		return Problem("Nothing is playing on the TV")
	}
	switch action {
	case "pause":
		err = p.set(ctx, c, "pause", true)
	case "resume":
		err = p.set(ctx, c, "pause", false)
	case "toggle":
		err = p.set(ctx, c, "pause", !paused)
	case "next":
		_, err = p.do(ctx, c, "playlist-next", "weak")
	case "previous":
		_, err = p.do(ctx, c, "playlist-prev", "weak")
	case "seek":
		seconds := math.Max(0, numberOf(value))
		if _, err = p.do(ctx, c, "seek", seconds, "absolute"); err == nil {
			// mpv moves a moment after it accepts the command, so the
			// place it was asked for is the one to show and to save.
			p.mu.Lock()
			p.position = seconds
			p.mu.Unlock()
			p.report()
		}
	case "volume":
		err = p.set(ctx, c, "volume", math.Round(clamp(numberOf(value), 0, 1)*100))
	case "mute":
		err = p.set(ctx, c, "mute", boolOf(value))
	case "speed":
		err = p.set(ctx, c, "speed", clamp(numberOf(value), 0.25, 4))
	case "audio":
		err = p.set(ctx, c, "aid", int(numberOf(value)))
	case "subtitle":
		if id := int(numberOf(value)); id > 0 {
			err = p.set(ctx, c, "sid", id)
		} else {
			err = p.set(ctx, c, "sid", "no")
		}
	case "shuffle":
		err = p.shuffle(ctx, c, boolOf(value))
	case "repeat":
		var mode string
		_ = json.Unmarshal(value, &mode)
		mode = repeatOf(mode)
		p.applyRepeat(ctx, c, mode)
		p.mu.Lock()
		if p.media != nil {
			p.media.Repeat = mode
		}
		p.mu.Unlock()
	default:
		return Problem("The TV does not know that button")
	}
	if err != nil {
		return p.failed(err)
	}
	return nil
}

func (p *Player) shuffle(ctx context.Context, c *conn, on bool) error {
	command := "playlist-unshuffle"
	if on {
		command = "playlist-shuffle"
	}
	if _, err := p.do(ctx, c, command); err != nil {
		return err
	}
	p.mu.Lock()
	if p.media != nil {
		p.media.Shuffle = on
	}
	p.mu.Unlock()
	return nil
}

func (p *Player) applyRepeat(ctx context.Context, c *conn, mode string) {
	one, all := "no", "no"
	switch mode {
	case RepeatOne:
		one = "inf"
	case RepeatAll:
		all = "inf"
	}
	_ = p.set(ctx, c, "loop-file", one)
	_ = p.set(ctx, c, "loop-playlist", all)
}

func repeatOf(mode string) string {
	switch mode {
	case RepeatAll, RepeatOne:
		return mode
	}
	return RepeatOff
}

func (p *Player) loadState() *media {
	if p.State == "" {
		return nil
	}
	data, err := os.ReadFile(p.State)
	if err != nil {
		return nil
	}
	var saved media
	if json.Unmarshal(data, &saved) != nil || saved.Kind == "" || len(saved.Files) == 0 {
		return nil
	}
	saved.Repeat = repeatOf(saved.Repeat)
	return &saved
}

func (p *Player) saveState(m *media) {
	if p.State == "" {
		return
	}
	if m == nil {
		if err := os.Remove(p.State); err != nil && !errors.Is(err, os.ErrNotExist) {
			slog.Warn("📺 could not clear the TV state", "err", err)
		}
		return
	}
	data, err := json.Marshal(m)
	if err == nil {
		err = os.MkdirAll(filepath.Dir(p.State), 0o755)
	}
	if err == nil {
		err = os.WriteFile(p.State, data, 0o644)
	}
	if err != nil {
		slog.Warn("📺 could not save the TV state", "err", err)
	}
}

// boolOf and numberOf read a value mpv or the dashboard sent. mpv reports a
// track that is switched off as false or "no", which reads as 0.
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

func clamp(v, low, high float64) float64 {
	return math.Min(high, math.Max(low, v))
}

// tracksOf picks the audio and subtitle tracks out of mpv's track list.
func tracksOf(data json.RawMessage) (audios, subs []Track) {
	var list []struct {
		ID    int    `json:"id"`
		Type  string `json:"type"`
		Lang  string `json:"lang"`
		Title string `json:"title"`
	}
	_ = json.Unmarshal(data, &list)
	audios, subs = []Track{}, []Track{}
	for _, item := range list {
		track := Track{ID: item.ID, Language: item.Lang}
		switch item.Type {
		case "audio":
			track.Label = trackLabel("Audio", item.Title, item.Lang, len(audios)+1)
			audios = append(audios, track)
		case "sub":
			track.Label = trackLabel("Subtitle", item.Title, item.Lang, len(subs)+1)
			subs = append(subs, track)
		}
	}
	return audios, subs
}

func trackLabel(kind, title, lang string, n int) string {
	if title = strings.TrimSpace(title); title != "" {
		return title
	}
	if lang = strings.TrimSpace(lang); lang != "" && lang != "und" {
		if name := languageNames[strings.ToLower(lang)]; name != "" {
			return name
		}
		return strings.ToUpper(lang)
	}
	return fmt.Sprintf("%s %d", kind, n)
}

var languageNames = map[string]string{
	"en": "English", "eng": "English",
	"ja": "Japanese", "jpn": "Japanese",
	"fr": "French", "fra": "French", "fre": "French",
	"es": "Spanish", "spa": "Spanish",
	"de": "German", "deu": "German", "ger": "German",
	"it": "Italian", "ita": "Italian",
	"ko": "Korean", "kor": "Korean",
	"zh": "Chinese", "zho": "Chinese", "chi": "Chinese",
	"ru": "Russian", "rus": "Russian",
	"pt": "Portuguese", "por": "Portuguese",
	"hi": "Hindi", "hin": "Hindi",
	"nl": "Dutch", "nld": "Dutch", "dut": "Dutch",
	"sv": "Swedish", "swe": "Swedish",
	"ar": "Arabic", "ara": "Arabic",
}
