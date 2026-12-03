package videos

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestTrackLabelUsesTheLanguage(t *testing.T) {
	if got := trackLabel("audio", 0, stream{Language: "jpn"}); got != "Japanese" {
		t.Fatalf("label = %q", got)
	}
	if got := trackLabel("audio", 1, stream{Title: "Commentary", Language: "eng"}); got != "Commentary" {
		t.Fatalf("label = %q", got)
	}
	if got := trackLabel("subtitle", 0, stream{}); got != "Subtitle 1" {
		t.Fatalf("label = %q", got)
	}
}

func TestConversionKeepsTheEnglishAudio(t *testing.T) {
	p := probe{
		Video: &stream{Index: 0, Codec: "h264", PixFmt: "yuv420p"},
		Audios: []stream{
			{Index: 1, Codec: "aac", Language: "jpn"},
			{Index: 2, Codec: "eac3", Language: "eng", Title: "English"},
		},
		Subs: []stream{{Index: 3, Codec: "subrip", Language: "eng"}},
	}
	args := strings.Join(ffmpegArgs("in.mkv", "out.mp4", p, planFor(p)), " ")
	if !strings.Contains(args, "-map 0:0 -map 0:2 -map 0:3") || strings.Contains(args, "-map 0:1") {
		t.Fatalf("maps = %s", args)
	}
	if !strings.Contains(args, "language=eng") {
		t.Fatalf("audio = %s", args)
	}
}

func TestReencodeKeepsSeeksSmallAndTheRateSteady(t *testing.T) {
	p := probe{Video: &stream{Index: 0, Codec: "mpeg2video", PixFmt: "yuv420p"}}
	args := strings.Join(ffmpegArgs("in.mkv", "out.mp4", p, planFor(p)), " ")
	for _, piece := range []string{"-g:v:0 48", "-keyint_min:v:0 48", "-maxrate:v:0 8M", "-bufsize:v:0 16M"} {
		if !strings.Contains(args, piece) {
			t.Fatalf("missing %s in %s", piece, args)
		}
	}
}

func TestAudioSwitchPutsTheChosenTrackFirst(t *testing.T) {
	p := probe{
		Video:  &stream{Index: 0, Codec: "h264"},
		Audios: []stream{{Index: 1, Codec: "aac", Language: "jpn"}, {Index: 2, Codec: "eac3", Language: "eng", Title: "English"}},
		Subs:   []stream{{Index: 3, Codec: "subrip", Language: "eng"}},
	}
	args := strings.Join(audioSwitchArgs("in.mkv", "out.mp4", p, 1), " ")
	if !strings.Contains(args, "-map 0:0 -map 0:2 -map 0:3") {
		t.Fatalf("maps = %s", args)
	}
	if !strings.Contains(args, "-c:a aac") || !strings.Contains(args, "language=eng") || !strings.Contains(args, "title=English") {
		t.Fatalf("audio = %s", args)
	}
	if !strings.Contains(args, "-c:s mov_text") {
		t.Fatalf("subs = %s", args)
	}
	if !strings.Contains(args, "-f mp4 ") {
		t.Fatalf("format = %s", args)
	}
}

func TestBrowserAudioFileRejectsATextTrack(t *testing.T) {
	p := probe{
		Format: "mov,mp4,m4a,3gp,3g2,mj2",
		Video:  &stream{Codec: "h264", PixFmt: "yuv420p"},
		Audios: []stream{{Codec: "aac", Language: "jpn"}, {Codec: "aac", Language: "eng"}},
		Extra:  1,
	}
	if err := browserAudioFile(p); err == nil {
		t.Fatal("text track was accepted")
	}
	p.Extra = 0
	if err := browserAudioFile(p); err != nil {
		t.Fatal(err)
	}
}

func TestAudioOrderKeepsEveryTrackWithTheChoiceFirst(t *testing.T) {
	p := probe{
		Video: &stream{Index: 0, Codec: "h264"},
		Audios: []stream{
			{Index: 1, Codec: "aac", Language: "jpn"},
			{Index: 2, Codec: "eac3", Language: "eng", Title: "English"},
		},
		Subs: []stream{{Index: 3, Codec: "subrip", Language: "eng"}},
	}
	args := strings.Join(audioOrderArgs("in.mkv", "out.mp4", p, 1), " ")
	if !strings.Contains(args, "-map 0:0 -map 0:2 -map 0:1") || strings.Contains(args, "-map 0:3") {
		t.Fatalf("maps = %s", args)
	}
	if !strings.Contains(args, "-sn") || !strings.Contains(args, "-map_chapters -1") || strings.Contains(args, "faststart") {
		t.Fatalf("subtitles = %s", args)
	}
	if !strings.Contains(args, "-disposition:a:0 default") || !strings.Contains(args, "-disposition:a:1 0") {
		t.Fatalf("disposition = %s", args)
	}
	if !strings.Contains(args, "-c:a:0 aac") || !strings.Contains(args, "-c:a:1 copy") {
		t.Fatalf("codecs = %s", args)
	}
}

func TestKeyframesLandEveryTwoSecondsAtAnyFrameRate(t *testing.T) {
	cases := []struct {
		rates []string
		want  int
	}{
		{[]string{"24000/1001", "24000/1001"}, 48},
		{[]string{"25/1"}, 50},
		{[]string{"30000/1001"}, 60},
		{[]string{"60/1"}, 120},
		// No average stored: the second rate is used.
		{[]string{"0/0", "50/1"}, 100},
		// A timebase is not a frame rate.
		{[]string{"90000/1"}, 48},
		{nil, 48},
	}
	for _, c := range cases {
		if got := keyframeGap(frameRate(c.rates...)); got != c.want {
			t.Errorf("rates %v: gap = %d, want %d", c.rates, got, c.want)
		}
	}
	p := probe{Video: &stream{Index: 0, Codec: "vp9", PixFmt: "yuv420p10le", FPS: 59.94}}
	args := strings.Join(ffmpegArgs("in.mkv", "out.mp4", p, planFor(p)), " ")
	if !strings.Contains(args, "-g:v:0 120 -keyint_min:v:0 120") {
		t.Fatalf("60 fps video should get a keyframe every 120 frames: %s", args)
	}
}

// readyLibrary is a library holding one ready video that exists on disk.
func readyLibrary(t *testing.T) (*Library, string) {
	t.Helper()
	data := t.TempDir()
	full := filepath.Join(data, "videos", "Film.mp4")
	if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(full, []byte("not really a video"), 0o644); err != nil {
		t.Fatal(err)
	}
	info, err := os.Stat(full)
	if err != nil {
		t.Fatal(err)
	}
	lib := New(filepath.Join(data, "downloads"), "/Videos", filepath.Join(data, "converted"))
	lib.entries["/Videos/Film.mp4"] = &entry{
		Item:  Item{Path: "/Videos/Film.mp4", Name: "Film.mp4", Status: Ready},
		full:  full,
		stamp: stampOf(info),
	}
	return lib, full
}

// countProbes replaces ffprobe with a canned answer and counts the calls.
func countProbes(t *testing.T, answer probe) *int {
	t.Helper()
	calls := 0
	real := probeFn
	probeFn = func(context.Context, string) (probe, error) {
		calls++
		return answer, nil
	}
	t.Cleanup(func() { probeFn = real })
	return &calls
}

func TestTracksProbeAVideoOnce(t *testing.T) {
	lib, full := readyLibrary(t)
	calls := countProbes(t, probe{
		Video:  &stream{Index: 0, Codec: "h264"},
		Audios: []stream{{Index: 1, Codec: "aac", Language: "eng"}, {Index: 2, Codec: "aac", Language: "jpn"}},
		Subs:   []stream{{Index: 3, Codec: "mov_text", Language: "eng"}},
	})
	ctx := context.Background()
	for i := 0; i < 3; i++ {
		tracks, err := lib.Tracks(ctx, "/Videos/Film.mp4")
		if err != nil {
			t.Fatal(err)
		}
		if len(tracks.Audios) != 2 || len(tracks.Subs) != 1 || tracks.Audios[1].Label != "Japanese" {
			t.Fatalf("tracks = %+v", tracks)
		}
	}
	if *calls != 1 {
		t.Fatalf("ffprobe ran %d times for the same file, want 1", *calls)
	}
	// A replaced file is a different video and is read again.
	later := time.Now().Add(time.Hour)
	if err := os.Chtimes(full, later, later); err != nil {
		t.Fatal(err)
	}
	if _, err := lib.Tracks(ctx, "/Videos/Film.mp4"); err != nil {
		t.Fatal(err)
	}
	if *calls != 2 {
		t.Fatalf("ffprobe ran %d times after the file changed, want 2", *calls)
	}
}

func TestSeekingAnAudioCopyDoesNotProbeOrRebuild(t *testing.T) {
	lib, full := readyLibrary(t)
	calls := countProbes(t, probe{})
	info, err := os.Stat(full)
	if err != nil {
		t.Fatal(err)
	}
	dest := filepath.Join(lib.trackDir(), trackName(full, info, 1)+".mp4")
	if err := os.MkdirAll(filepath.Dir(dest), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(dest, []byte("the copy"), 0o644); err != nil {
		t.Fatal(err)
	}
	// Every seek is another request for the same file.
	for i := 0; i < 5; i++ {
		got, err := lib.Playable(context.Background(), "/Videos/Film.mp4", 1)
		if err != nil || got != dest {
			t.Fatalf("playable = %q, %v", got, err)
		}
	}
	if *calls != 0 {
		t.Fatalf("ffprobe ran %d times for a copy that already exists", *calls)
	}
	if got, err := lib.Playable(context.Background(), "/Videos/Film.mp4", 0); err != nil || got != full {
		t.Fatalf("first track = %q, %v", got, err)
	}
}

func TestATrackBuildOutlivesTheRequestThatStartedIt(t *testing.T) {
	needFFmpeg(t)
	lib, _ := readyLibrary(t)
	dest := filepath.Join(lib.trackDir(), "build.vtt")
	release := make(chan struct{})
	started := make(chan struct{})
	runs := 0
	// The argument builder runs once per build, so it stands in for the
	// slow part. It waits to be released, then has ffmpeg print its version.
	// That writes no file, so the build ends with an error.
	args := func(string) []string {
		runs++
		close(started)
		<-release
		return []string{"-version"}
	}
	first, cancel := context.WithCancel(context.Background())
	firstErr := make(chan error, 1)
	go func() { firstErr <- lib.buildTrack(first, dest, false, "test", args) }()
	<-started
	// The browser gives up. Its request ends; the build does not.
	cancel()
	if err := <-firstErr; err != context.Canceled {
		t.Fatalf("first request = %v, want canceled", err)
	}
	// The retry joins the same build instead of starting another.
	secondErr := make(chan error, 1)
	go func() { secondErr <- lib.buildTrack(context.Background(), dest, false, "test", args) }()
	time.Sleep(50 * time.Millisecond)
	close(release)
	if err := <-secondErr; err == nil {
		t.Fatal("the build wrote no file and should have failed")
	}
	if runs != 1 {
		t.Fatalf("the build ran %d times, want 1", runs)
	}
}

func TestBuildsASubtitleFileAndAnAudioCopy(t *testing.T) {
	needFFmpeg(t)
	data := t.TempDir()
	full := filepath.Join(data, "videos", "Film.mp4")
	if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
		t.Fatal(err)
	}
	subs := filepath.Join(data, "subs.srt")
	if err := os.WriteFile(subs, []byte("1\n00:00:00,000 --> 00:00:01,500\nHello\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	run(t, "ffmpeg", "-v", "error",
		"-f", "lavfi", "-i", "testsrc=duration=2:size=320x240:rate=24",
		"-f", "lavfi", "-i", "sine=duration=2",
		"-f", "lavfi", "-i", "sine=frequency=880:duration=2",
		"-i", subs,
		"-map", "0", "-map", "1", "-map", "2", "-map", "3",
		"-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-c:s", "mov_text",
		"-metadata:s:a:0", "language=eng", "-metadata:s:a:1", "language=jpn",
		full)
	info, err := os.Stat(full)
	if err != nil {
		t.Fatal(err)
	}
	lib := New(filepath.Join(data, "downloads"), "/Videos", filepath.Join(data, "converted"))
	lib.entries["/Videos/Film.mp4"] = &entry{
		Item: Item{Path: "/Videos/Film.mp4", Name: "Film.mp4", Status: Ready},
		full: full, stamp: stampOf(info),
	}
	ctx := context.Background()
	vtt, err := lib.SubtitleFile(ctx, "/Videos/Film.mp4", 0)
	if err != nil {
		t.Fatal(err)
	}
	text, err := os.ReadFile(vtt)
	if err != nil || !strings.Contains(string(text), "WEBVTT") || !strings.Contains(string(text), "Hello") {
		t.Fatalf("subtitles = %q, %v", text, err)
	}
	if _, err := lib.SubtitleFile(ctx, "/Videos/Film.mp4", 4); err == nil {
		t.Fatal("a subtitle track that is not in the file should not be found")
	}
	copyPath, err := lib.Playable(ctx, "/Videos/Film.mp4", 1)
	if err != nil {
		t.Fatal(err)
	}
	p, err := probeFile(ctx, copyPath)
	if err != nil {
		t.Fatal(err)
	}
	if len(p.Audios) != 1 || p.Audios[0].Language != "jpn" {
		t.Fatalf("audio copy tracks = %+v", p.Audios)
	}
	if p.Video == nil || p.Video.FPS != 24 {
		t.Fatalf("video = %+v", p.Video)
	}
	if _, err := os.Stat(copyPath + ".part"); err == nil {
		t.Fatal("the unfinished file was left behind")
	}
}

func TestPruneTracksDropsCopiesOfVideosThatChanged(t *testing.T) {
	lib, full := readyLibrary(t)
	info, err := os.Stat(full)
	if err != nil {
		t.Fatal(err)
	}
	dir := lib.trackDir()
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	write := func(name string, age time.Duration) string {
		path := filepath.Join(dir, name)
		if err := os.WriteFile(path, []byte("x"), 0o644); err != nil {
			t.Fatal(err)
		}
		when := time.Now().Add(-age)
		if err := os.Chtimes(path, when, when); err != nil {
			t.Fatal(err)
		}
		return path
	}
	current := trackStem(full, info.ModTime().Unix())
	gone := trackStem(filepath.Join(filepath.Dir(full), "Deleted.mp4"), info.ModTime().Unix())
	keepSubs := write(current+"-0.vtt", 90*24*time.Hour)
	keepAudio := write(current+"-1.mp4", time.Hour)
	oldAudio := write(current+"-2.mp4", 45*24*time.Hour)
	orphan := write(gone+"-1.mp4", time.Hour)
	leftover := write(current+"-3.mp4.part", 2*time.Hour)
	stranger := write("notes.txt", 400*24*time.Hour)

	lib.pruneTracks()
	for _, path := range []string{keepSubs, keepAudio, stranger} {
		if _, err := os.Stat(path); err != nil {
			t.Errorf("%s should have been kept", filepath.Base(path))
		}
	}
	for _, path := range []string{oldAudio, orphan, leftover} {
		if _, err := os.Stat(path); err == nil {
			t.Errorf("%s should have been removed", filepath.Base(path))
		}
	}
}

func TestPruneTracksKeepsEverythingWhenTheLibraryIsEmpty(t *testing.T) {
	lib, full := readyLibrary(t)
	info, _ := os.Stat(full)
	dir := lib.trackDir()
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(dir, trackName(full, info, 1)+".mp4")
	if err := os.WriteFile(path, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	// An unmounted disk looks like a library with nothing in it.
	lib.entries = map[string]*entry{}
	lib.pruneTracks()
	if _, err := os.Stat(path); err != nil {
		t.Fatal("an empty library must not throw away its track files")
	}
}
