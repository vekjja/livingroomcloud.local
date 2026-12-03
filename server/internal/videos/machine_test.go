package videos

import (
	"bytes"
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// onMachine pretends to be a board with this much memory and with or
// without a working encoder chip, for the length of one test.
func onMachine(t *testing.T, memory int64, chip bool) {
	t.Helper()
	realMemory, realHardware := memoryFn, hardwareFn
	memoryFn = func() int64 { return memory }
	hardwareFn = func(context.Context) bool { return chip && hardware.strikes.Load() < hardwareStrikes }
	hardware.strikes.Store(0)
	t.Cleanup(func() {
		memoryFn, hardwareFn = realMemory, realHardware
		hardware.strikes.Store(0)
	})
}

func TestReadsTheMachinesMemory(t *testing.T) {
	zero := "MemTotal:         426948 kB\nMemFree:           51344 kB\n"
	if got := memTotal(zero); got != 426948<<10 {
		t.Fatalf("memory = %d", got)
	}
	if got := memTotal("nothing useful"); got != 0 {
		t.Fatalf("memory = %d, want 0 when the line is missing", got)
	}
	// What each board reports, a little under its nominal size.
	boards := []struct {
		name  string
		kb    int64
		small bool
	}{
		{"Zero 2 W", 426948, true},
		{"Pi 4 1GB", 925000, true},
		{"Pi 4 2GB", 1900000, false},
		{"Pi 5 8GB", 8100000, false},
		{"unknown", 0, false},
	}
	for _, b := range boards {
		onMachine(t, b.kb<<10, false)
		if got := smallMachine(); got != b.small {
			t.Errorf("%s: small = %v, want %v", b.name, got, b.small)
		}
	}
}

func TestFitsThePictureToTheEncoderChip(t *testing.T) {
	cases := []struct {
		w, h, maxW, maxH int
		wantW, wantH     int
	}{
		{3840, 2160, 1920, 1080, 1920, 1080},
		// A wide film is held by its width, not its height.
		{3840, 1608, 1920, 1080, 1920, 804},
		{1280, 720, 1920, 1080, 1280, 720},
		{1919, 1079, 1920, 1080, 1918, 1078},
		{720, 576, 1920, 1080, 720, 576},
		{1920, 1080, 1280, 720, 1280, 720},
	}
	for _, c := range cases {
		if w, h := fitWithin(c.w, c.h, c.maxW, c.maxH); w != c.wantW || h != c.wantH {
			t.Errorf("%dx%d in %dx%d = %dx%d, want %dx%d", c.w, c.h, c.maxW, c.maxH, w, h, c.wantW, c.wantH)
		}
	}
	rates := []struct {
		w, h int
		fps  float64
		want int
	}{
		{1920, 1080, 23.976, 6000000},
		{1920, 1080, 30, 7500000},
		{1280, 720, 24, 2700000},
		{1280, 720, 60, 6600000},
		{640, 360, 24, 1000000},
		{1920, 1080, 0, 6000000},
	}
	for _, r := range rates {
		if got := hardwareBitrate(r.w, r.h, r.fps); got != r.want {
			t.Errorf("%dx%d@%v = %d, want %d", r.w, r.h, r.fps, got, r.want)
		}
	}
}

func TestEncoderFollowsTheMachine(t *testing.T) {
	film := func(w, h int, fps float64) probe {
		// VP9 is a picture no rule keeps, so it is always re-encoded.
		return probe{Video: &stream{Index: 0, Codec: "vp9", PixFmt: "yuv420p10le", Width: w, Height: h, FPS: fps}}
	}
	argsFor := func(p probe, enc encoder) string {
		return strings.Join(ffmpegArgsFor("in.mkv", "out.mp4", p, planFor(p), enc), " ")
	}
	has := func(t *testing.T, args string, want ...string) {
		t.Helper()
		for _, piece := range want {
			if !strings.Contains(args, piece) {
				t.Errorf("missing %q in %s", piece, args)
			}
		}
	}
	lacks := func(t *testing.T, args string, not ...string) {
		t.Helper()
		for _, piece := range not {
			if strings.Contains(args, piece) {
				t.Errorf("unexpected %q in %s", piece, args)
			}
		}
	}
	chip := encoder{hardware: true}

	t.Run("pi 4: the chip takes a 4K film at 1080p", func(t *testing.T) {
		args := argsFor(film(3840, 2160, 23.976), chip)
		has(t, args, "-c:v:0 h264_v4l2m2m", "-b:v:0 6000k", "-pix_fmt:v:0 yuv420p", "-g:v:0 48", "scale=1920:1080")
		lacks(t, args, "libx264", "-crf", "-preset", "-threads")
	})
	t.Run("the chip takes 60 frames a second only at 720p", func(t *testing.T) {
		has(t, argsFor(film(1920, 1080, 59.94), chip), "-c:v:0 h264_v4l2m2m", "scale=1280:720", "-g:v:0 120")
	})
	t.Run("a picture that already fits is not scaled", func(t *testing.T) {
		args := argsFor(film(1280, 720, 25), chip)
		has(t, args, "-c:v:0 h264_v4l2m2m")
		lacks(t, args, "scale=")
	})
	t.Run("what the chip cannot take goes to libx264", func(t *testing.T) {
		has(t, argsFor(film(1920, 1080, 120), chip), "-c:v:0 libx264")
		has(t, argsFor(film(0, 0, 24), chip), "-c:v:0 libx264")
	})
	t.Run("a picture that is copied is never re-encoded", func(t *testing.T) {
		p := probe{Container: "MKV", Format: "matroska,webm", Video: &stream{Index: 0, Codec: "h264", PixFmt: "yuv420p", Width: 1920, Height: 1080, FPS: 24}}
		args := argsFor(p, encoder{hardware: true, small: true})
		has(t, args, "-c:v:0 copy")
		lacks(t, args, "h264_v4l2m2m", "libx264", "-threads")
	})
	t.Run("zero 2 w: both the chip and a lean decoder", func(t *testing.T) {
		args := argsFor(film(1920, 1080, 24), encoder{hardware: true, small: true})
		has(t, args, "-threads 2 -i in.mkv", "-c:v:0 h264_v4l2m2m")
	})
	t.Run("a small machine without the chip encodes a smaller picture", func(t *testing.T) {
		args := argsFor(film(1920, 1080, 24), encoder{small: true})
		has(t, args, "-threads 2 -i in.mkv", "-preset:v:0 superfast", "-crf:v:0 23", "-maxrate:v:0 4M", "-bufsize:v:0 8M", "scale=-2:'min(720,ih)'")
	})
	t.Run("pi 5: libx264 exactly as before", func(t *testing.T) {
		p := film(3840, 2160, 24)
		args := argsFor(p, encoder{})
		has(t, args, "-preset:v:0 veryfast", "-crf:v:0 22", "-maxrate:v:0 8M", "scale=-2:'min(1080,ih)'")
		lacks(t, args, "-threads")
		if plain := strings.Join(ffmpegArgs("in.mkv", "out.mp4", p, planFor(p)), " "); plain != args {
			t.Errorf("ffmpegArgs differs from the default encoder:\n%s\n%s", plain, args)
		}
	})
}

func TestIndexCacheFitsASmallMachine(t *testing.T) {
	header := func(mb int) *playHeader { return &playHeader{prefix: make([]byte, mb<<20)} }
	fill := func(sizes ...int) *headerCache {
		c := &headerCache{items: map[string]*playHeader{}}
		for i, mb := range sizes {
			key := string(rune('a' + i))
			c.get(key, func() *playHeader { return header(mb) })
		}
		return c
	}
	onMachine(t, 426948<<10, false)
	// 24 MB to spend: the three newest 6 MB indexes fit with the 4 MB one.
	if c := fill(6, 6, 6, 6, 4, 6); len(c.order) != 4 || c.order[0] != "c" {
		t.Fatalf("small machine kept %v", c.order)
	}
	// One index bigger than the whole budget still has to be kept.
	if c := fill(6, 30); len(c.order) != 1 || c.order[0] != "b" {
		t.Fatalf("small machine kept %v, want only the newest", c.order)
	}
	onMachine(t, 8<<30, false)
	if c := fill(6, 6, 6, 6, 4, 6); len(c.order) != 6 {
		t.Fatalf("large machine kept %v", c.order)
	}
	// Files that need no moved index cost nothing, and are still capped.
	if c := fill(0, 0, 0, 0, 0, 0, 0, 0, 0, 0); len(c.order) != 8 {
		t.Fatalf("kept %d entries, want 8", len(c.order))
	}
}

// convertOne runs the library until the sample is ready and returns it.
func convertOne(t *testing.T) (*Library, *entry) {
	t.Helper()
	root := t.TempDir()
	makeSample(t, filepath.Join(root, "clip.mkv"), false)
	lib := New(root, "/Videos", t.TempDir())
	lib.Settle = 0
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	go lib.Run(ctx)
	deadline := time.Now().Add(60 * time.Second)
	for time.Now().Before(deadline) && statuses(lib)["/Videos/clip.mp4"] != Ready {
		time.Sleep(100 * time.Millisecond)
	}
	lib.mu.Lock()
	defer lib.mu.Unlock()
	e := lib.entries["/Videos/clip.mp4"]
	if e == nil || e.Status != Ready {
		t.Fatalf("the sample was not converted: %+v", lib.entries)
	}
	return lib, e
}

func TestAFailingEncoderChipFallsBackToSoftware(t *testing.T) {
	needFFmpeg(t)
	onMachine(t, 8<<30, true)
	real := hardwareCodec
	hardwareCodec = "no_such_encoder"
	t.Cleanup(func() { hardwareCodec = real })

	lib, e := convertOne(t)
	if e.hardware || !e.software {
		t.Fatalf("hardware=%v software=%v, want the chip given up for this video", e.hardware, e.software)
	}
	if got := hardware.strikes.Load(); got != 1 {
		t.Fatalf("strikes = %d, want 1", got)
	}
	p, err := probeFile(context.Background(), e.full)
	if err != nil || !planFor(p).ready {
		t.Fatalf("converted file: %+v, %v", p, err)
	}
	_ = lib
}

func TestTheChipIsLeftAloneAfterRepeatedFailures(t *testing.T) {
	onMachine(t, 8<<30, true)
	ctx := context.Background()
	for i := 0; i < hardwareStrikes; i++ {
		if !encoderFor(ctx).hardware {
			t.Fatalf("the chip was given up after %d failures", i)
		}
		noteHardware(false)
	}
	if encoderFor(ctx).hardware {
		t.Fatal("the chip is still used after it kept failing")
	}
	// A success in between starts the count again.
	hardware.strikes.Store(hardwareStrikes - 1)
	noteHardware(true)
	if !encoderFor(ctx).hardware || hardware.strikes.Load() != 0 {
		t.Fatal("a working encode should clear the earlier failures")
	}
}

// The Pi's encoder chip is not on the machine the tests run on. A Mac's
// hardware encoder is the closest thing: it too takes a bit rate instead of
// a quality setting. Running the real arguments through it checks that they
// make a file the library accepts.
func TestHardwareArgumentsMakeAPlayableFile(t *testing.T) {
	needFFmpeg(t)
	const standIn = "h264_videotoolbox"
	list, err := exec.Command("ffmpeg", "-hide_banner", "-encoders").Output()
	if err != nil || !bytes.Contains(list, []byte(" "+standIn+" ")) {
		t.Skip("no stand-in hardware encoder on this machine")
	}
	onMachine(t, 426948<<10, true)
	real := hardwareCodec
	hardwareCodec = standIn
	t.Cleanup(func() { hardwareCodec = real })

	if err := tryHardwareEncoder(context.Background()); err != nil {
		t.Fatalf("the encoder self-test failed: %v", err)
	}
	_, e := convertOne(t)
	if !e.hardware || e.software {
		t.Fatalf("hardware=%v software=%v, want the hardware encode kept", e.hardware, e.software)
	}
	if got := hardware.strikes.Load(); got != 0 {
		t.Fatalf("strikes = %d, want 0", got)
	}
	if _, err := os.Stat(e.full); err != nil {
		t.Fatal(err)
	}
}
