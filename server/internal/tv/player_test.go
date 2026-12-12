package tv

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"
)

type progress struct {
	Path     string
	Seconds  int
	Finished bool
}

type rig struct {
	t      *testing.T
	mpv    *fakeMPV
	player *Player
	dir    string
	splash string
	stop   context.CancelFunc
	done   chan struct{}

	mu    sync.Mutex
	saved []progress
}

// newRig starts a stand-in mpv and a player connected to it. Library paths
// such as /Videos/a.mkv resolve to files in a folder of the test.
func newRig(t *testing.T) *rig {
	t.Helper()
	r := &rig{t: t, mpv: newFakeMPV(t), dir: t.TempDir()}
	r.splash = filepath.Join(r.dir, "splash.jpg")
	if err := os.WriteFile(r.splash, []byte("logo"), 0o644); err != nil {
		t.Fatal(err)
	}
	r.launch()
	return r
}

func (r *rig) launch() {
	r.player = &Player{
		Socket: r.mpv.socket,
		Splash: r.splash,
		State:  filepath.Join(r.dir, "tv.json"),
		Resolve: func(_, path string) (string, error) {
			if strings.Contains(path, "missing") {
				return "", os.ErrNotExist
			}
			return r.file(path), nil
		},
		Progress: func(path string, seconds, _ float64, finished bool) {
			r.mu.Lock()
			r.saved = append(r.saved, progress{path, int(seconds), finished})
			r.mu.Unlock()
		},
		hdmi:  func() int { return 1 },
		retry: 10 * time.Millisecond,
		quiet: 5 * time.Millisecond,
	}
	r.start()
}

// start runs the player. A test that changes how it sees the screen stops
// it first, with quit, and starts it again.
func (r *rig) start() {
	ctx, stop := context.WithCancel(context.Background())
	r.stop = stop
	r.done = make(chan struct{})
	go func() {
		defer close(r.done)
		r.player.Run(ctx)
	}()
	r.t.Cleanup(r.quit)
	r.until("the player to connect", func(st Status) bool { return st.Available })
}

func (r *rig) quit() {
	r.stop()
	<-r.done
}

// file is where a library path lives on disk. The file is made on first use.
func (r *rig) file(path string) string {
	full := filepath.Join(r.dir, filepath.FromSlash(path))
	if _, err := os.Stat(full); err != nil {
		_ = os.MkdirAll(filepath.Dir(full), 0o755)
		_ = os.WriteFile(full, []byte("media"), 0o644)
	}
	return full
}

func (r *rig) status() Status { return r.player.Status(context.Background()) }

func (r *rig) until(what string, ok func(Status) bool) Status {
	r.t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for {
		st := r.status()
		if ok(st) {
			return st
		}
		if time.Now().After(deadline) {
			r.t.Fatalf("timed out waiting for %s; status %+v", what, st)
		}
		time.Sleep(5 * time.Millisecond)
	}
}

func (r *rig) untilTrue(what string, ok func() bool) {
	r.t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for !ok() {
		if time.Now().After(deadline) {
			r.t.Fatalf("timed out waiting for %s", what)
		}
		time.Sleep(5 * time.Millisecond)
	}
}

func (r *rig) progress() []progress {
	r.mu.Lock()
	defer r.mu.Unlock()
	return append([]progress{}, r.saved...)
}

func (r *rig) play(req PlayRequest) {
	r.t.Helper()
	if err := r.player.Play(context.Background(), req); err != nil {
		r.t.Fatalf("play: %v", err)
	}
}

func (r *rig) control(action string, value any) {
	r.t.Helper()
	raw, _ := json.Marshal(value)
	if err := r.player.Control(context.Background(), action, raw); err != nil {
		r.t.Fatalf("%s: %v", action, err)
	}
}

func (r *rig) showsLogo() bool {
	queue, pos := r.mpv.queue()
	return len(queue) == 1 && pos == 0 && queue[0] == r.splash
}

func TestIdleShowsTheLogo(t *testing.T) {
	r := newRig(t)
	r.untilTrue("the logo", r.showsLogo)
	st := r.status()
	if st.Kind != "" || st.Path != "" {
		t.Fatalf("an idle TV reported something playing: %+v", st)
	}
	if got := r.mpv.prop("image-display-duration"); got != "inf" {
		t.Fatalf("the logo would not stay up: image-display-duration = %v", got)
	}
}

func TestPlayBuildsTheQueueAroundTheChosenItem(t *testing.T) {
	r := newRig(t)
	paths := []string{"/Videos/Show/s01e01.mkv", "/Videos/Show/s01e02.mkv", "/Videos/Show/s01e03.mkv", "/Videos/Show/s01e04.mkv"}
	r.play(PlayRequest{Kind: KindVideo, Paths: paths, Index: 2, Position: 125})

	st := r.until("the episode to start and the list to fill", func(st Status) bool {
		return st.Path == paths[2] && !st.Loading && st.Count == 4 && st.Index == 2
	})
	if st.Kind != KindVideo || st.Index != 2 || st.Count != 4 {
		t.Fatalf("status = %+v, want video 3 of 4", st)
	}
	if st.Position != 125 || st.Duration != 600 {
		t.Fatalf("position %v of %v, want 125 of 600", st.Position, st.Duration)
	}
	queue, pos := r.mpv.queue()
	want := []string{r.file(paths[0]), r.file(paths[1]), r.file(paths[2]), r.file(paths[3])}
	if !reflect.DeepEqual(queue, want) || pos != 2 {
		t.Fatalf("mpv's playlist = %v at %d, want the library order at 2", queue, pos)
	}
	// The starting position is for the first file only.
	r.untilTrue("the start position to be cleared", func() bool { return r.mpv.prop("start") == "none" })
}

func TestPlaySkipsWhatIsGoneButNotTheChosenItem(t *testing.T) {
	r := newRig(t)
	err := r.player.Play(context.Background(), PlayRequest{Kind: KindMusic, Paths: []string{"/Music/a.mp3", "/Music/missing.mp3"}, Index: 1})
	var problem Problem
	if !errors.As(err, &problem) {
		t.Fatalf("playing a missing song: err = %v, want a Problem", err)
	}
	r.play(PlayRequest{Kind: KindMusic, Paths: []string{"/Music/missing.mp3", "/Music/a.mp3", "/Music/b.mp3"}, Index: 2})
	st := r.until("the song to start", func(st Status) bool { return st.Path == "/Music/b.mp3" && st.Count == 2 && st.Index == 1 })
	if st.Index != 1 || st.Count != 2 {
		t.Fatalf("status = %+v, want song 2 of 2", st)
	}
}

func TestVideoProgressIsSaved(t *testing.T) {
	r := newRig(t)
	paths := []string{"/Videos/one.mkv", "/Videos/two.mkv"}
	r.play(PlayRequest{Kind: KindVideo, Paths: paths, Position: 40})
	r.until("the video to start", func(st Status) bool { return st.Path == paths[0] && !st.Loading && st.Count == 2 })

	r.control("pause", nil)
	r.until("the pause", func(st Status) bool { return st.Paused })
	r.untilTrue("the position to be saved on pause", func() bool {
		saved := r.progress()
		return len(saved) > 0 && saved[len(saved)-1] == progress{paths[0], 40, false}
	})

	r.control("seek", 300)
	r.untilTrue("the position to be saved after a seek", func() bool {
		saved := r.progress()
		return saved[len(saved)-1] == progress{paths[0], 300, false}
	})
	if st := r.status(); st.Position != 300 {
		t.Fatalf("position after seek = %v, want 300", st.Position)
	}

	// The first video plays to its end and the second one follows.
	r.mpv.finish()
	r.until("the next video", func(st Status) bool { return st.Path == paths[1] && !st.Loading })
	finished := false
	for _, mark := range r.progress() {
		if mark.Path == paths[0] && mark.Finished {
			finished = true
		}
		if mark.Path == paths[1] && mark.Finished {
			t.Fatalf("the second video was marked finished: %+v", r.progress())
		}
	}
	if !finished {
		t.Fatalf("the first video was not marked finished: %+v", r.progress())
	}

	// After the last one the logo comes back.
	r.mpv.finish()
	r.until("the TV to go idle", func(st Status) bool { return st.Kind == "" })
	r.untilTrue("the logo", r.showsLogo)
}

func TestMusicDoesNotSaveProgress(t *testing.T) {
	r := newRig(t)
	r.play(PlayRequest{Kind: KindMusic, Paths: []string{"/Music/a.mp3", "/Music/b.mp3"}, Repeat: RepeatAll, Shuffle: true})
	st := r.until("the song to start", func(st Status) bool { return st.Path == "/Music/a.mp3" && !st.Loading && st.Count == 2 })
	if !st.Shuffle || st.Repeat != RepeatAll {
		t.Fatalf("status = %+v, want shuffle with repeat all", st)
	}
	if r.mpv.prop("loop-playlist") != "inf" || r.mpv.prop("loop-file") != "no" {
		t.Fatalf("repeat all: loop-playlist = %v, loop-file = %v", r.mpv.prop("loop-playlist"), r.mpv.prop("loop-file"))
	}
	r.control("repeat", RepeatOne)
	if r.mpv.prop("loop-file") != "inf" || r.mpv.prop("loop-playlist") != "no" {
		t.Fatalf("repeat one: loop-playlist = %v, loop-file = %v", r.mpv.prop("loop-playlist"), r.mpv.prop("loop-file"))
	}
	r.control("pause", nil)
	r.control("next", nil)
	r.until("the next song", func(st Status) bool { return st.Path == "/Music/b.mp3" })
	r.control("stop", nil)
	if saved := r.progress(); len(saved) != 0 {
		t.Fatalf("music saved a watch position: %+v", saved)
	}
}

func TestStopPutsTheLogoBack(t *testing.T) {
	r := newRig(t)
	r.play(PlayRequest{Kind: KindVideo, Paths: []string{"/Videos/film.mkv"}, Position: 90})
	r.until("the film to start", func(st Status) bool { return st.Path == "/Videos/film.mkv" && !st.Loading })
	r.control("stop", nil)
	if st := r.status(); st.Kind != "" || st.Path != "" {
		t.Fatalf("status after stop = %+v", st)
	}
	r.untilTrue("the logo", r.showsLogo)
	saved := r.progress()
	if len(saved) == 0 || saved[len(saved)-1] != (progress{"/Videos/film.mkv", 90, false}) {
		t.Fatalf("stop did not save the position: %+v", saved)
	}
	if err := r.player.Control(context.Background(), "pause", nil); err == nil {
		t.Fatal("pause with nothing playing should be refused")
	}
}

func TestAFileTheTVCannotPlay(t *testing.T) {
	r := newRig(t)
	r.mpv.broken[r.file("/Videos/broken.mkv")] = true
	r.play(PlayRequest{Kind: KindVideo, Paths: []string{"/Videos/broken.mkv"}})
	st := r.until("the failure", func(st Status) bool { return st.Error != "" && st.Kind == "" })
	if !strings.Contains(st.Error, "broken.mkv") {
		t.Fatalf("error = %q, want it to name the file", st.Error)
	}
	r.untilTrue("the logo", r.showsLogo)
	// The next thing that plays clears the message.
	r.play(PlayRequest{Kind: KindVideo, Paths: []string{"/Videos/fine.mkv"}})
	r.until("the next video", func(st Status) bool { return st.Path == "/Videos/fine.mkv" && st.Error == "" })
}

func TestControls(t *testing.T) {
	r := newRig(t)
	r.control("volume", 0.4)
	r.until("the volume", func(st Status) bool { return st.Volume == 0.4 })

	r.play(PlayRequest{Kind: KindVideo, Paths: []string{"/Videos/film.mkv"}})
	r.until("the film to start", func(st Status) bool { return st.Path == "/Videos/film.mkv" && !st.Loading })
	r.mpv.setProp("track-list", []any{
		map[string]any{"id": 1, "type": "video"},
		map[string]any{"id": 1, "type": "audio", "lang": "eng"},
		map[string]any{"id": 2, "type": "audio", "lang": "jpn", "title": "Commentary"},
		map[string]any{"id": 1, "type": "sub", "lang": "und"},
	})
	st := r.until("the tracks", func(st Status) bool { return len(st.Audios) == 2 })
	want := []Track{{1, "English", "eng"}, {2, "Commentary", "jpn"}}
	if !reflect.DeepEqual(st.Audios, want) {
		t.Fatalf("audio tracks = %+v, want %+v", st.Audios, want)
	}
	if len(st.Subtitles) != 1 || st.Subtitles[0].Label != "Subtitle 1" {
		t.Fatalf("subtitles = %+v", st.Subtitles)
	}

	r.control("audio", 2)
	r.control("subtitle", 1)
	r.until("the chosen tracks", func(st Status) bool { return st.Audio == 2 && st.Subtitle == 1 })
	r.control("subtitle", 0)
	if got := r.mpv.prop("sid"); got != "no" {
		t.Fatalf("subtitles off set sid to %v, want no", got)
	}
	r.until("subtitles off", func(st Status) bool { return st.Subtitle == 0 })

	r.control("mute", true)
	r.control("speed", 1.5)
	r.control("toggle", nil)
	st = r.until("mute, speed and pause", func(st Status) bool { return st.Muted && st.Speed == 1.5 && st.Paused })

	if err := r.player.Control(context.Background(), "explode", nil); err == nil {
		t.Fatal("an unknown button should be refused")
	}
}

func TestServerRestartKeepsTheFilm(t *testing.T) {
	r := newRig(t)
	r.play(PlayRequest{Kind: KindVideo, Paths: []string{"/Videos/film.mkv"}, Position: 50})
	r.until("the film to start", func(st Status) bool { return st.Path == "/Videos/film.mkv" && !st.Loading })

	// The server goes away and a new one starts. mpv keeps playing.
	r.quit()
	r.launch()
	st := r.until("the new server to find the film", func(st Status) bool { return st.Path == "/Videos/film.mkv" })
	if st.Kind != KindVideo || st.Position != 50 {
		t.Fatalf("status after restart = %+v", st)
	}
	if r.showsLogo() {
		t.Fatal("the restart replaced the film with the logo")
	}
}

func TestPlayerRestartIsFoundAgain(t *testing.T) {
	r := newRig(t)
	r.play(PlayRequest{Kind: KindVideo, Paths: []string{"/Videos/film.mkv"}, Position: 70})
	r.until("the film to start", func(st Status) bool { return st.Path == "/Videos/film.mkv" && !st.Loading })

	r.mpv.stop()
	r.until("the TV to go away", func(st Status) bool { return !st.Available })
	if err := r.player.Play(context.Background(), PlayRequest{Kind: KindVideo, Paths: []string{"/Videos/film.mkv"}}); !errors.Is(err, ErrUnavailable) {
		t.Fatalf("play without a TV: err = %v, want ErrUnavailable", err)
	}
	r.untilTrue("the position to be saved when the TV goes away", func() bool {
		saved := r.progress()
		return len(saved) > 0 && saved[len(saved)-1] == progress{"/Videos/film.mkv", 70, false}
	})

	// mpv starts again with nothing loaded.
	r.mpv.mu.Lock()
	r.mpv.playlist, r.mpv.pos = nil, -1
	delete(r.mpv.props, "path")
	r.mpv.mu.Unlock()
	r.mpv.start()
	st := r.until("the TV to come back", func(st Status) bool { return st.Available })
	if st.Kind != "" {
		t.Fatalf("a fresh TV player reported the old film: %+v", st)
	}
	r.untilTrue("the logo", r.showsLogo)
}

func TestNoSocketMeansNoTV(t *testing.T) {
	player := &Player{Socket: filepath.Join(t.TempDir(), "none.sock")}
	ctx, stop := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		defer close(done)
		player.Run(ctx)
	}()
	time.Sleep(20 * time.Millisecond)
	if st := player.Status(ctx); st.Available {
		t.Fatalf("status = %+v, want no TV", st)
	}
	if err := player.Stop(ctx); !errors.Is(err, ErrUnavailable) {
		t.Fatalf("stop without a TV: err = %v", err)
	}
	stop()
	<-done
}

func TestPickAudioDevice(t *testing.T) {
	pi5 := []audioDevice{
		{Name: "auto"},
		{Name: "alsa"},
		{Name: "alsa/default:CARD=vc4hdmi0"},
		{Name: "alsa/sysdefault:CARD=vc4hdmi0"},
		{Name: "alsa/hdmi:CARD=vc4hdmi0,DEV=0"},
		{Name: "alsa/default:CARD=vc4hdmi1"},
		{Name: "alsa/sysdefault:CARD=vc4hdmi1"},
		{Name: "alsa/hdmi:CARD=vc4hdmi1,DEV=0"},
	}
	pi4 := append([]audioDevice{
		{Name: "alsa/default:CARD=Headphones"},
		{Name: "alsa/sysdefault:CARD=Headphones"},
	}, pi5...)
	zero := []audioDevice{
		{Name: "auto"},
		{Name: "alsa/sysdefault:CARD=vc4hdmi"},
		{Name: "alsa/hdmi:CARD=vc4hdmi,DEV=0"},
	}
	cases := []struct {
		name    string
		devices []audioDevice
		socket  int
		want    string
	}{
		{"first socket of two", pi5, 1, "alsa/hdmi:CARD=vc4hdmi0,DEV=0"},
		{"second socket of two", pi5, 2, "alsa/hdmi:CARD=vc4hdmi1,DEV=0"},
		{"headphones come first", pi4, 2, "alsa/hdmi:CARD=vc4hdmi1,DEV=0"},
		{"no screen found", pi4, 0, "alsa/hdmi:CARD=vc4hdmi0,DEV=0"},
		{"a board with one socket", zero, 1, "alsa/hdmi:CARD=vc4hdmi,DEV=0"},
		{"no hdmi route", []audioDevice{{Name: "alsa/sysdefault:CARD=vc4hdmi0"}, {Name: "alsa/default:CARD=vc4hdmi0"}}, 1, "alsa/default:CARD=vc4hdmi0"},
		{"only routes the card refuses", []audioDevice{{Name: "alsa/plughw:CARD=vc4hdmi0,DEV=0"}}, 1, ""},
		{"not a pi", []audioDevice{{Name: "auto"}, {Name: "coreaudio/BuiltInSpeakerDevice"}}, 1, ""},
	}
	for _, tc := range cases {
		if got := pickAudioDevice(tc.devices, tc.socket); got != tc.want {
			t.Errorf("%s: picked %q, want %q", tc.name, got, tc.want)
		}
	}
}

func TestConnectedHDMI(t *testing.T) {
	sysfs := t.TempDir()
	put := func(name, status string) {
		dir := filepath.Join(sysfs, name)
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, "status"), []byte(status+"\n"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	if got := connectedHDMI(sysfs); got != 0 {
		t.Fatalf("no sockets: got %d", got)
	}
	put("card1-HDMI-A-1", "disconnected")
	put("card1-HDMI-A-2", "connected")
	put("card1-Writeback-1", "unknown")
	if got := connectedHDMI(sysfs); got != 2 {
		t.Fatalf("screen in the second socket: got %d", got)
	}
	put("card1-HDMI-A-1", "connected")
	if got := connectedHDMI(sysfs); got != 1 {
		t.Fatalf("screens in both sockets: got %d", got)
	}
}

func TestSoundFollowsTheScreen(t *testing.T) {
	mpv := newFakeMPV(t)
	mpv.props["audio-device-list"] = []any{
		map[string]any{"name": "auto"},
		map[string]any{"name": "alsa/hdmi:CARD=vc4hdmi0,DEV=0"},
		map[string]any{"name": "alsa/hdmi:CARD=vc4hdmi1,DEV=0"},
	}
	player := &Player{Socket: mpv.socket, hdmi: func() int { return 2 }}
	ctx, stop := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		defer close(done)
		player.Run(ctx)
	}()
	defer func() {
		stop()
		<-done
	}()
	deadline := time.Now().Add(3 * time.Second)
	for mpv.prop("audio-device") != "alsa/hdmi:CARD=vc4hdmi1,DEV=0" {
		if time.Now().After(deadline) {
			t.Fatalf("audio-device = %v, want the second HDMI card", mpv.prop("audio-device"))
		}
		time.Sleep(5 * time.Millisecond)
	}
}

func TestALongListFillsBehindTheFirstSong(t *testing.T) {
	r := newRig(t)
	paths := make([]string, 180)
	for i := range paths {
		paths[i] = "/Music/" + string(rune('a'+i%26)) + "/" + strings.Repeat("x", i/26+1) + ".mp3"
	}
	r.play(PlayRequest{Kind: KindMusic, Paths: paths, Index: 77})
	r.until("the whole list", func(st Status) bool { return st.Count == len(paths) && st.Index == 77 })
	queue, pos := r.mpv.queue()
	for i, path := range paths {
		if queue[i] != r.file(path) {
			t.Fatalf("entry %d is %s, want %s", i, queue[i], r.file(path))
		}
	}
	if pos != 77 {
		t.Fatalf("playing entry %d, want 77", pos)
	}

	// Something else is sent while a list is still going in.
	r.play(PlayRequest{Kind: KindMusic, Paths: paths, Index: 5})
	r.play(PlayRequest{Kind: KindVideo, Paths: []string{"/Videos/film.mkv"}})
	r.until("the film", func(st Status) bool { return st.Path == "/Videos/film.mkv" && !st.Loading })
	time.Sleep(50 * time.Millisecond)
	if queue, _ := r.mpv.queue(); len(queue) != 1 {
		t.Fatalf("songs from the list that was replaced reached the TV: %d entries", len(queue))
	}
}

func TestHardwareDecodingByVersion(t *testing.T) {
	cases := map[string]string{
		"mpv 0.35.1":           "auto",
		"mpv v0.40.0":          "drm,v4l2m2m-copy",
		"mpv 0.36.0":           "drm,v4l2m2m-copy",
		"mpv v0.41.0-dev-g123": "drm,v4l2m2m-copy",
		"":                     "drm,v4l2m2m-copy",
	}
	for version, want := range cases {
		if got := hwdecFor(version); got != want {
			t.Errorf("hwdec for %q = %q, want %q", version, got, want)
		}
	}

	// A fresh mpv gets the setting. One that was set by hand keeps its own.
	mpv := newFakeMPV(t)
	mpv.props["hwdec"] = "no"
	mpv.props["mpv-version"] = "mpv 0.35.1"
	connect := func() func() {
		player := &Player{Socket: mpv.socket, hdmi: func() int { return 1 }, retry: 10 * time.Millisecond}
		ctx, stop := context.WithCancel(context.Background())
		done := make(chan struct{})
		go func() {
			defer close(done)
			player.Run(ctx)
		}()
		deadline := time.Now().Add(3 * time.Second)
		for !player.Status(ctx).Available {
			if time.Now().After(deadline) {
				t.Fatal("the player did not connect")
			}
			time.Sleep(5 * time.Millisecond)
		}
		return func() {
			stop()
			<-done
		}
	}
	quit := connect()
	if got := mpv.prop("hwdec"); got != "auto" {
		t.Fatalf("hwdec on mpv 0.35 = %v, want auto", got)
	}
	quit()

	// From 0.36 mpv gives the setting as a list.
	mpv.setProp("hwdec", []any{"no"})
	mpv.setProp("mpv-version", "mpv v0.40.0")
	quit = connect()
	if got := mpv.prop("hwdec"); got != "drm,v4l2m2m-copy" {
		t.Fatalf("hwdec on mpv 0.40 = %v, want drm,v4l2m2m-copy", got)
	}
	quit()

	mpv.setProp("hwdec", []any{"v4l2m2m-copy"})
	quit = connect()
	defer quit()
	if got, _ := mpv.prop("hwdec").([]any); len(got) != 1 || got[0] != "v4l2m2m-copy" {
		t.Fatalf("a hand-set hwdec was replaced with %v", mpv.prop("hwdec"))
	}
}

// mpv shows a picture named in "cover-art-files" in place of a file's own
// video, so only music may be opened with the logo there.
func TestOnlyMusicGetsTheLogoBehindIt(t *testing.T) {
	r := newRig(t)
	if got := r.mpv.cover(r.splash); len(got) != 0 {
		t.Fatalf("the logo was opened with a cover of %v", got)
	}

	r.play(PlayRequest{Kind: KindMusic, Paths: []string{"/Music/a.mp3"}})
	if got := r.mpv.cover(r.file("/Music/a.mp3")); len(got) != 1 || got[0] != r.splash {
		t.Fatalf("a song was opened with a cover of %v, want the logo", got)
	}

	r.play(PlayRequest{Kind: KindVideo, Paths: []string{"/Videos/film.mkv"}})
	if got := r.mpv.cover(r.file("/Videos/film.mkv")); len(got) != 0 {
		t.Fatalf("a film was opened with a cover of %v, which mpv would show in its place", got)
	}

	r.control("stop", nil)
	r.untilTrue("the logo", r.showsLogo)
	if got := r.mpv.cover(r.splash); len(got) != 0 {
		t.Fatalf("the logo was opened with a cover of %v", got)
	}
}

func TestAWallpaperReplacesTheLogo(t *testing.T) {
	r := newRig(t)
	shows := func(file string) func() bool {
		return func() bool {
			queue, pos := r.mpv.queue()
			return len(queue) == 1 && pos == 0 && queue[0] == file
		}
	}
	wallpaper := filepath.Join(r.dir, "wallpaper.jpg")
	r.player.Wallpaper = wallpaper
	if got := r.status().Wallpaper; got != 0 {
		t.Fatalf("no wallpaper was chosen, status says %d", got)
	}

	// Chosen while the TV is idle: it is on the screen at once.
	if err := os.WriteFile(wallpaper, []byte("photo"), 0o644); err != nil {
		t.Fatal(err)
	}
	r.player.ShowPicture(context.Background())
	r.untilTrue("the wallpaper", shows(wallpaper))
	if got := r.status().Wallpaper; got == 0 {
		t.Fatal("status does not say a wallpaper is set")
	}

	// A song with no cover of its own gets it too, and a film does not.
	r.play(PlayRequest{Kind: KindMusic, Paths: []string{"/Music/a.mp3"}})
	if got := r.mpv.cover(r.file("/Music/a.mp3")); len(got) != 1 || got[0] != wallpaper {
		t.Fatalf("a song was opened with a cover of %v, want the wallpaper", got)
	}
	r.play(PlayRequest{Kind: KindVideo, Paths: []string{"/Videos/film.mkv"}})

	// Changed while a film plays: the film is left alone.
	if err := os.Remove(wallpaper); err != nil {
		t.Fatal(err)
	}
	r.player.ShowPicture(context.Background())
	if st := r.status(); st.Kind != KindVideo || st.Wallpaper != 0 {
		t.Fatalf("removing the wallpaper during a film: %+v", st)
	}

	// When the film stops, the logo is back.
	r.control("stop", nil)
	r.untilTrue("the logo", r.showsLogo)
}

func TestTheScreensModes(t *testing.T) {
	native, modes := parseModes("2560x1440\n1920x1080\n1920x1080\n1920x1080i\n3840x2160\n1280x720\n\nnonsense\n")
	if native != "2560x1440" {
		t.Fatalf("native = %q, want the first one listed", native)
	}
	want := []string{"3840x2160", "2560x1440", "1920x1080", "1280x720"}
	if !reflect.DeepEqual(modes, want) {
		t.Fatalf("modes = %v, want %v", modes, want)
	}

	// A machine with no HDMI outputs cannot say, and the TV counts as there.
	if scr := readScreen(t.TempDir()); scr.Known || !scr.connected() {
		t.Fatalf("no HDMI outputs: %+v", scr)
	}
	sysfs := t.TempDir()
	write := func(socket, status, modes string) {
		dir := filepath.Join(sysfs, "card1-HDMI-A-"+socket)
		_ = os.MkdirAll(dir, 0o755)
		_ = os.WriteFile(filepath.Join(dir, "status"), []byte(status+"\n"), 0o644)
		_ = os.WriteFile(filepath.Join(dir, "modes"), []byte(modes), 0o644)
	}
	write("1", "disconnected", "")
	write("2", "disconnected", "")
	if scr := readScreen(sysfs); !scr.Known || scr.connected() {
		t.Fatalf("nothing plugged in: %+v", scr)
	}
	write("2", "connected", "1920x1080\n1280x720\n")
	if scr := readScreen(sysfs); scr.Socket != 2 || scr.Native != "1920x1080" || !scr.offers("1280x720") || scr.offers("3840x2160") {
		t.Fatalf("a screen in the second socket: %+v", scr)
	}
}

func TestAPausedFilmKeepsTheSoundOutputFed(t *testing.T) {
	r := newRig(t)
	if got := r.mpv.prop("audio-stream-silence"); got != true {
		t.Fatalf("audio-stream-silence = %v, want it on", got)
	}
}

func TestNothingIsCutOffWhileItIsHeard(t *testing.T) {
	r := newRig(t)
	for _, req := range []PlayRequest{
		{Kind: KindVideo, Paths: []string{"/Videos/film.mkv"}},
		{Kind: KindMusic, Paths: []string{"/Music/song.mp3"}},
	} {
		r.play(req)
		r.until("it to play", func(st Status) bool { return st.Path == req.Paths[0] && !st.Loading && !st.Paused })
		r.control("stop", nil)
		r.untilTrue("the logo", r.showsLogo)
		if r.mpv.heardUntilCut(r.file(req.Paths[0])) {
			t.Errorf("%s was stopped in the middle of its sound", req.Paths[0])
		}
		// The idle TV is not left paused.
		r.untilTrue("the logo to run", func() bool { return r.mpv.prop("pause") == false })
	}
}

func TestAScreenThatIsUnplugged(t *testing.T) {
	r := newRig(t)
	r.quit()
	plugged := true
	var mu sync.Mutex
	r.player.display = func() screen {
		mu.Lock()
		defer mu.Unlock()
		if plugged {
			return screen{Known: true, Socket: 1, Native: "1920x1080", Modes: []string{"1920x1080"}}
		}
		return screen{Known: true}
	}
	r.player.grace = 30 * time.Millisecond
	r.start()

	r.play(PlayRequest{Kind: KindVideo, Paths: []string{"/Videos/film.mkv"}, Position: 120})
	if st := r.status(); !st.Available || !st.Installed || st.Display != "1920x1080" {
		t.Fatalf("with a screen: %+v", st)
	}

	// The cable comes out. mpv is ended, the place in the film is kept, and
	// the dashboard is told there is no TV, though one is set up.
	r.mpv.mu.Lock()
	r.mpv.stayDown = true
	r.mpv.mu.Unlock()
	mu.Lock()
	plugged = false
	mu.Unlock()
	if st := r.status(); st.Available {
		t.Fatalf("the moment the screen is gone: %+v", st)
	}
	if err := r.player.Play(context.Background(), PlayRequest{Kind: KindVideo, Paths: []string{"/Videos/film.mkv"}}); !errors.Is(err, ErrUnavailable) {
		t.Fatalf("play with no screen: %v", err)
	}
	r.untilTrue("mpv to be ended", func() bool {
		r.mpv.mu.Lock()
		defer r.mpv.mu.Unlock()
		return r.mpv.quits == 1
	})
	r.untilTrue("the place in the film", func() bool {
		for _, saved := range r.progress() {
			if saved.Path == "/Videos/film.mkv" && saved.Seconds == 120 && !saved.Finished {
				return true
			}
		}
		return false
	})
	if st := r.status(); st.Available || !st.Installed || st.Kind != "" {
		t.Fatalf("with no screen: %+v", st)
	}
}

func TestChangingTheResolutionCarriesOn(t *testing.T) {
	r := newRig(t)
	r.quit()
	r.player.display = func() screen {
		return screen{Known: true, Socket: 1, Native: "3840x2160", Modes: []string{"3840x2160", "1920x1080", "1280x720"}}
	}
	r.start()
	ctx := context.Background()

	// A device whose launcher does not read the choice offers none.
	r.player.ModeFile = filepath.Join(r.dir, "absent", "mode")
	if st := r.status(); len(st.Modes) != 0 {
		t.Fatalf("modes offered without a place to keep the choice: %v", st.Modes)
	}
	if err := r.player.SetResolution(ctx, "1920x1080"); err == nil {
		t.Fatal("a resolution was accepted that nothing would apply")
	}

	r.player.ModeFile = filepath.Join(r.dir, "mode")
	if st := r.status(); len(st.Modes) != 3 || st.Mode != "" || st.Native != "3840x2160" {
		t.Fatalf("what the screen offers: %+v", st)
	}
	if err := r.player.SetResolution(ctx, "640x480"); err == nil {
		t.Fatal("a resolution the screen does not offer was accepted")
	}

	r.play(PlayRequest{Kind: KindVideo, Paths: []string{"/Videos/s01e01.mkv", "/Videos/s01e02.mkv", "/Videos/s01e03.mkv"}, Index: 1, Position: 300})
	r.untilTrue("the queue", func() bool {
		queue, _ := r.mpv.queue()
		return len(queue) == 3
	})
	r.control("volume", 0.4)
	r.control("pause", nil)

	r.control("resolution", "1920x1080")
	if data, _ := os.ReadFile(r.player.ModeFile); strings.TrimSpace(string(data)) != "1920x1080" {
		t.Fatalf("the launcher would read %q", data)
	}
	// While mpv starts again the dashboard still sees the episode.
	if st := r.status(); !st.Available || st.Path != "/Videos/s01e02.mkv" {
		t.Fatalf("during the restart: %+v", st)
	}
	// The mpv that plays it from here on is a new one.
	r.untilTrue("mpv to start again", func() bool { return r.mpv.spawnCount() == 1 })
	// It is paused and at its place a moment after it is loaded, so that is
	// waited for too.
	st := r.until("the episode to come back", func(st Status) bool {
		queue, pos := r.mpv.queue()
		return !st.Loading && st.Path == "/Videos/s01e02.mkv" && len(queue) == 3 && pos == 1 && st.Paused && int(st.Position) == 300
	})
	if !st.Paused || int(st.Position) != 300 || st.Mode != "1920x1080" || st.Volume < 0.39 || st.Volume > 0.41 {
		t.Fatalf("after the restart: %+v", st)
	}
	if r.mpv.quitCount() != 1 {
		t.Fatalf("mpv was restarted %d times", r.mpv.quits)
	}

	// The same choice again changes nothing. "auto" forgets it.
	r.control("resolution", "1920x1080")
	if r.mpv.quitCount() != 1 {
		t.Fatal("choosing the resolution in use restarted mpv")
	}
	r.control("resume", nil)
	r.until("the episode to play", func(st Status) bool { return !st.Paused })
	r.control("resolution", "auto")
	if r.mpv.heardUntilCut(r.file("/Videos/s01e02.mkv")) {
		t.Error("the episode was cut off in the middle of its sound")
	}
	if _, err := os.Stat(r.player.ModeFile); err == nil {
		t.Fatal("auto left the choice in place")
	}
	r.untilTrue("mpv to start once more", func() bool { return r.mpv.spawnCount() == 2 })
	r.until("the episode after going back to auto", func(st Status) bool {
		queue, pos := r.mpv.queue()
		return !st.Loading && st.Mode == "" && st.Path == "/Videos/s01e02.mkv" && len(queue) == 3 && pos == 1
	})
}

func TestPicturesFromAFolder(t *testing.T) {
	r := newRig(t)
	r.quit()
	r.player.grace = 20 * time.Millisecond // also how often the pictures are looked at
	folder := filepath.Join(r.dir, "Pictures")
	for _, name := range []string{"b.jpg", "a.JPG", "sub/c.png", ".hidden.jpg", "notes.txt", ".trash/d.jpg"} {
		path := filepath.Join(folder, filepath.FromSlash(name))
		_ = os.MkdirAll(filepath.Dir(path), 0o755)
		if err := os.WriteFile(path, []byte("picture"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	empty := filepath.Join(r.dir, "Empty")
	_ = os.MkdirAll(empty, 0o755)
	r.player.SlidesFile = filepath.Join(r.dir, "pictures.json")
	r.player.Folder = func(path string) (string, error) {
		switch path {
		case "/Pictures":
			return folder, nil
		case "/Empty":
			return empty, nil
		}
		return "", os.ErrNotExist
	}
	r.start()
	ctx := context.Background()
	shown := func() string {
		queue, pos := r.mpv.queue()
		if len(queue) != 1 || pos != 0 {
			return ""
		}
		return queue[0]
	}
	a, b, c := filepath.Join(folder, "a.JPG"), filepath.Join(folder, "b.jpg"), filepath.Join(folder, "sub", "c.png")

	for _, bad := range []string{"/Nowhere", "/Empty"} {
		if err := r.player.SetSlideshow(ctx, Slideshow{Folder: bad}); err == nil {
			t.Fatalf("%s was accepted as a folder of pictures", bad)
		}
	}
	if !r.showsLogo() {
		t.Fatal("a refused folder took the logo off the screen")
	}

	// A folder with shuffle off: its first picture, and it stays.
	if err := r.player.SetSlideshow(ctx, Slideshow{Folder: "/Pictures"}); err != nil {
		t.Fatal(err)
	}
	r.untilTrue("the first picture", func() bool { return shown() == a })
	st := r.status()
	if st.Slides != 3 || st.Slideshow.Folder != "/Pictures" || st.Slideshow.Every != defaultSlideSeconds || st.Picture == "" {
		t.Fatalf("status: %+v", st)
	}
	if got := r.mpv.prop("vf"); got != pictureFit {
		t.Fatalf("a picture is shown with vf %q, want it fitted to the screen", got)
	}
	time.Sleep(80 * time.Millisecond)
	if shown() != a {
		t.Fatalf("with shuffle off the picture changed to %s", shown())
	}

	// Shuffle on, in order: each picture has its time, then the next.
	if err := r.player.SetSlideshow(ctx, Slideshow{Folder: "/Pictures", Shuffle: true, Every: 1}); err != nil {
		t.Fatal(err)
	}
	if got := r.status().Slideshow.Every; got != minSlideSeconds {
		t.Fatalf("every = %d, want the shortest allowed", got)
	}
	overdue := func() {
		r.player.mu.Lock()
		r.player.slides.shown = time.Now().Add(-time.Hour)
		r.player.mu.Unlock()
	}
	for _, want := range []string{b, c, a} {
		overdue()
		r.untilTrue("the next picture", func() bool { return shown() == want })
	}

	// A film is not interrupted, and is drawn as it is.
	r.play(PlayRequest{Kind: KindVideo, Paths: []string{"/Videos/film.mkv"}})
	if got := r.mpv.prop("vf"); got != "" {
		t.Fatalf("a film plays with vf %q", got)
	}
	overdue()
	time.Sleep(80 * time.Millisecond)
	if st := r.status(); st.Kind != KindVideo {
		t.Fatalf("the pictures took the film off: %+v", st)
	}
	r.control("stop", nil)
	r.untilTrue("a picture after the film", func() bool { return strings.HasPrefix(shown(), folder) })

	// Random: never the picture that is already up.
	if err := r.player.SetSlideshow(ctx, Slideshow{Folder: "/Pictures", Shuffle: true, Random: true, Every: 30}); err != nil {
		t.Fatal(err)
	}
	for range 20 {
		before := r.player.slide(false)
		if after := r.player.slide(true); after == before {
			t.Fatalf("random picked the picture that was already up: %s", after)
		}
	}

	// The choice survives a restart of the server, and no folder is the logo again.
	restarted := &Player{SlidesFile: filepath.Join(r.dir, "pictures.json")}
	if got := restarted.slideshow(); got.Folder != "/Pictures" || !got.Random || got.Every != 30 {
		t.Fatalf("after a restart: %+v", got)
	}
	if err := r.player.SetSlideshow(ctx, Slideshow{}); err != nil {
		t.Fatal(err)
	}
	r.untilTrue("the logo", r.showsLogo)
}

// When the server stops, the place the video is at is saved as it is at
// that moment, not as it was at the last look ten seconds earlier.
func TestStoppingTheServerSavesWhereTheVideoIs(t *testing.T) {
	r := newRig(t)
	r.play(PlayRequest{Kind: KindVideo, Paths: []string{"/Videos/film.mkv"}, Position: 40})
	r.until("the video to start", func(st Status) bool { return st.Path == "/Videos/film.mkv" && !st.Loading })
	// mpv plays on. Nobody is told: the position is asked for, not sent.
	r.mpv.mu.Lock()
	r.mpv.props["time-pos"] = 500.0
	r.mpv.mu.Unlock()
	r.quit()
	saved := r.progress()
	if len(saved) == 0 || saved[len(saved)-1].Seconds != 500 {
		t.Fatalf("saved at shutdown = %+v, want 500 seconds", saved)
	}
}
