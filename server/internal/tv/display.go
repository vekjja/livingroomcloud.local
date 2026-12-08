package tv

import (
	"context"
	"log/slog"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
)

// DefaultModeFile is where the resolution chosen in the dashboard is kept.
// The launcher that starts mpv reads it, so the folder is the player
// service's own, made by systemd.
const DefaultModeFile = "/var/lib/livingroom-tv/mode"

const (
	// How often to look whether the screen is still plugged in.
	screenEvery = 2 * time.Second
	// A TV that changes input, or an amplifier that wakes up, lets go of the
	// cable for a moment. Only a screen gone for this long is gone.
	screenGrace = 6 * time.Second
	// How long what was playing is kept for an mpv that is restarting.
	resumeWithin = 45 * time.Second
)

var modePattern = regexp.MustCompile(`^[1-9][0-9]{2,4}x[1-9][0-9]{2,4}$`)

// screen is what the HDMI outputs say is plugged into them.
type screen struct {
	// Known is false on a machine with no HDMI outputs to ask, such as a
	// laptop that runs mpv in a window. Nothing can be said there, and the
	// TV counts as connected for as long as mpv answers.
	Known bool
	// Socket is the HDMI output with a screen in it, counted from 1 as the
	// kernel names them, or 0 when none has one.
	Socket int
	// Native is the resolution the screen asks for.
	Native string
	// Modes are the resolutions it offers, largest first.
	Modes []string
}

func (s screen) connected() bool { return !s.Known || s.Socket > 0 }

func (s screen) offers(mode string) bool {
	for _, have := range s.Modes {
		if have == mode {
			return true
		}
	}
	return false
}

// readScreen asks the kernel. sysfs is /sys/class/drm.
func readScreen(sysfs string) screen {
	found, _ := filepath.Glob(filepath.Join(sysfs, "card*-HDMI-A-*", "status"))
	out := screen{Known: len(found) > 0}
	dir := ""
	for _, status := range found {
		data, err := os.ReadFile(status)
		if err != nil || strings.TrimSpace(string(data)) != "connected" {
			continue
		}
		name := filepath.Base(filepath.Dir(status))
		n, err := strconv.Atoi(name[strings.LastIndex(name, "-")+1:])
		if err != nil || n <= 0 {
			continue
		}
		if out.Socket == 0 || n < out.Socket {
			out.Socket, dir = n, filepath.Dir(status)
		}
	}
	if dir == "" {
		return out
	}
	data, _ := os.ReadFile(filepath.Join(dir, "modes"))
	out.Native, out.Modes = parseModes(string(data))
	return out
}

// parseModes reads the kernel's list of a screen's modes: one "1920x1080" a
// line, the one the screen prefers first, and one line for every refresh
// rate. Interlaced modes end in "i" and are left out.
func parseModes(list string) (native string, modes []string) {
	seen := map[string]bool{}
	for _, line := range strings.Split(list, "\n") {
		mode := strings.TrimSpace(line)
		if !modePattern.MatchString(mode) || seen[mode] {
			continue
		}
		seen[mode] = true
		if native == "" {
			native = mode
		}
		modes = append(modes, mode)
	}
	area := func(mode string) int {
		w, h, _ := strings.Cut(mode, "x")
		width, _ := strconv.Atoi(w)
		height, _ := strconv.Atoi(h)
		return width * height
	}
	sort.SliceStable(modes, func(i, j int) bool { return area(modes[i]) > area(modes[j]) })
	return native, modes
}

// screenNow is the screen as it is at this moment.
func (p *Player) screenNow() screen {
	if p.display != nil {
		return p.display()
	}
	return readScreen("/sys/class/drm")
}

// installed reports whether this device was set up to play on a TV. The
// player's service makes the folder its socket lives in, also while it is
// still waiting for a screen.
func (p *Player) installed() bool {
	if p.Socket == "" {
		return false
	}
	st, err := os.Stat(filepath.Dir(p.Socket))
	return err == nil && st.IsDir()
}

// chosenMode is the resolution picked in the dashboard, or empty for the
// one the screen asks for.
func (p *Player) chosenMode() string {
	if p.ModeFile == "" {
		return ""
	}
	data, err := os.ReadFile(p.ModeFile)
	if err != nil {
		return ""
	}
	mode := strings.TrimSpace(string(data))
	if !modePattern.MatchString(mode) {
		return ""
	}
	return mode
}

// canChooseMode reports whether a resolution picked here would be used: the
// launcher that reads the choice comes with the folder it is kept in.
func (p *Player) canChooseMode() bool {
	if p.ModeFile == "" {
		return false
	}
	st, err := os.Stat(filepath.Dir(p.ModeFile))
	return err == nil && st.IsDir()
}

// resume is what the TV was doing when mpv had to be started again, to be
// picked up by the mpv that takes its place.
type resume struct {
	req    PlayRequest
	paused bool
	volume float64
	muted  bool
	until  time.Time
}

// SetResolution drives the screen at mode, such as "1920x1080", or at the
// resolution the screen asks for when mode is "auto". mpv picks its
// resolution as it starts, so it is started again, and carries on with
// what it was playing.
func (p *Player) SetResolution(ctx context.Context, mode string) error {
	c, err := p.connection()
	if err != nil {
		return err
	}
	if !p.canChooseMode() {
		return Problem("Set this device up again to change the TV's resolution")
	}
	mode = strings.TrimSpace(mode)
	if mode == "auto" {
		mode = ""
	}
	if mode != "" && !p.screenNow().offers(mode) {
		return Problem("The TV does not offer " + mode)
	}
	if mode == p.chosenMode() {
		return nil
	}
	if mode == "" {
		err = os.Remove(p.ModeFile)
		if os.IsNotExist(err) {
			err = nil
		}
	} else {
		err = os.WriteFile(p.ModeFile, []byte(mode+"\n"), 0o644)
	}
	if err != nil {
		slog.Warn("📺 could not save the TV's resolution", "file", p.ModeFile, "err", err)
		return Problem("The resolution could not be saved")
	}
	slog.Info("📺 TV resolution chosen", "mode", mode, "auto", mode == "")
	p.restart(ctx, c)
	return nil
}

// restart ends mpv, which its service starts again at once, and keeps what
// it was playing for the new one.
func (p *Player) restart(ctx context.Context, c *conn) {
	p.queueMu.Lock()
	defer p.queueMu.Unlock()
	p.remember(ctx, c)
	kept := p.snapshot(ctx, c)
	p.mu.Lock()
	p.pending = kept
	playing := p.media != nil
	p.mu.Unlock()
	if playing {
		p.hush(ctx, c)
	}
	_, _ = p.do(ctx, c, "quit")
}

// snapshot is what mpv is playing, as a request that would play it again.
func (p *Player) snapshot(ctx context.Context, c *conn) *resume {
	var list []struct {
		Filename string `json:"filename"`
		Current  bool   `json:"current"`
	}
	_ = p.get(ctx, c, "playlist", &list)

	p.mu.Lock()
	defer p.mu.Unlock()
	kept := &resume{paused: p.paused, volume: p.volume, muted: p.muted, until: time.Now().Add(resumeWithin)}
	if p.media == nil {
		return kept
	}
	kept.req = PlayRequest{Kind: p.media.Kind, Shuffle: p.media.Shuffle, Repeat: p.media.Repeat, Position: p.position}
	for _, item := range list {
		path := p.media.Files[item.Filename]
		if path == "" {
			continue
		}
		if item.Current || item.Filename == p.file {
			kept.req.Index = len(kept.req.Paths)
		}
		kept.req.Paths = append(kept.req.Paths, path)
	}
	// mpv did not say. The one file this player knows is on is enough.
	if len(kept.req.Paths) == 0 && p.media.Files[p.file] != "" {
		kept.req.Paths, kept.req.Index = []string{p.media.Files[p.file]}, 0
	}
	return kept
}

// takePending is what a new mpv has to carry on with, once.
func (p *Player) takePending() *resume {
	p.mu.Lock()
	defer p.mu.Unlock()
	kept := p.pending
	p.pending = nil
	if kept == nil || time.Now().After(kept.until) {
		return nil
	}
	return kept
}

// carryOn puts back on the TV what a restart of mpv took off it.
func (p *Player) carryOn(ctx context.Context, c *conn, kept *resume) {
	if kept.volume > 0 {
		_ = p.set(ctx, c, "volume", kept.volume)
	}
	if kept.muted {
		_ = p.set(ctx, c, "mute", true)
	}
	if len(kept.req.Paths) == 0 {
		return
	}
	if err := p.Play(ctx, kept.req); err != nil {
		slog.Warn("📺 could not carry on after the TV restarted", "err", err)
		return
	}
	if kept.paused {
		_ = p.set(ctx, c, "pause", true)
	}
}

// watchScreen is called every few seconds while mpv is connected. A screen
// that has been unplugged for a while ends mpv: the service that starts it
// again waits for a screen, and the next one may be a different TV with
// other resolutions. It reports whether mpv was told to go.
func (p *Player) watchScreen(ctx context.Context, c *conn) bool {
	if p.screenNow().connected() {
		p.mu.Lock()
		p.unplugged = time.Time{}
		p.mu.Unlock()
		return false
	}
	p.mu.Lock()
	if p.unplugged.IsZero() {
		p.unplugged = time.Now()
	}
	gone := time.Since(p.unplugged)
	p.mu.Unlock()
	grace := p.grace
	if grace <= 0 {
		grace = screenGrace
	}
	if gone < grace {
		return false
	}
	slog.Info("📺 the screen was unplugged; the TV player waits for one")
	p.remember(ctx, c)
	_, _ = p.do(ctx, c, "quit")
	return true
}
