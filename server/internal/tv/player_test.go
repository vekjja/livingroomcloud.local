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
	}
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
