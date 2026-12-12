package videos

import (
	"bytes"
	"context"
	"image"
	"image/color"
	"image/jpeg"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"sort"
	"strconv"
	"strings"
	"testing"
	"time"
)

func TestPlanFor(t *testing.T) {
	h264 := &stream{Codec: "h264", PixFmt: "yuv420p"}
	mp4 := "mov,mp4,m4a,3gp,3g2,mj2"
	cases := []struct {
		name    string
		p       probe
		ready   bool
		changes []string
	}{
		{"mp4 h264 aac", probe{Format: mp4, Video: h264, Audios: []stream{{Codec: "aac"}}}, true, nil},
		{"mp4 h264 mp3", probe{Format: mp4, Video: h264, Audios: []stream{{Codec: "mp3"}}}, true, nil},
		{"mp4 h264 silent", probe{Format: mp4, Video: h264}, true, nil},
		{"mp4 h264 aac then ac3", probe{Format: mp4, Video: h264, Audios: []stream{{Codec: "aac"}, {Codec: "ac3"}}}, true, nil},
		{"english behind aac", probe{Format: mp4, Video: h264, Audios: []stream{{Index: 1, Codec: "aac", Language: "jpn"}, {Index: 2, Codec: "aac", Language: "eng"}}}, false,
			[]string{"English audio"}},
		{"english behind ac3", probe{Format: mp4, Video: h264, Audios: []stream{{Index: 1, Codec: "aac", Language: "jpn"}, {Index: 2, Codec: "ac3", Language: "eng"}}}, false,
			[]string{"AC-3 audio to AAC"}},
		{"mp4 h264 ac3", probe{Container: "MP4", Format: mp4, Video: h264, Audios: []stream{{Codec: "ac3"}}}, false,
			[]string{"AC-3 audio to AAC"}},
		{"mkv hevc eac3", probe{Container: "MKV", Format: "matroska,webm", Video: &stream{Codec: "hevc", PixFmt: "yuv420p"}, Audios: []stream{{Codec: "eac3"}}}, false,
			[]string{"E-AC-3 audio to AAC", "MKV to MP4"}},
		{"mkv vp9 opus", probe{Container: "MKV", Format: "matroska,webm", Video: &stream{Codec: "vp9", PixFmt: "yuv420p"}, Audios: []stream{{Codec: "opus"}}}, false,
			[]string{"VP9 video to H.264", "Opus audio to AAC", "MKV to MP4"}},
		{"mkv h264 aac", probe{Container: "MKV", Format: "matroska,webm", Video: h264, Audios: []stream{{Codec: "aac"}}}, false,
			[]string{"MKV to MP4"}},
		{"10-bit h264", probe{Container: "MP4", Format: mp4, Video: &stream{Codec: "h264", PixFmt: "yuv420p10le"}, Audios: []stream{{Codec: "aac"}}}, false,
			[]string{"10-bit H.264 video to H.264"}},
		{"blu-ray subtitles", probe{Container: "MKV", Format: "matroska,webm", Video: h264, Audios: []stream{{Codec: "aac"}},
			Subs: []stream{{Codec: "subrip"}, {Codec: "hdmv_pgs_subtitle"}}}, false,
			[]string{"MKV to MP4", "text subtitles to mov_text", "drops 1 picture-based subtitle track(s)"}},
	}
	for _, c := range cases {
		pl := planFor(c.p)
		if pl.ready != c.ready || !reflect.DeepEqual(pl.changes, c.changes) {
			t.Errorf("%s: ready=%v changes=%q, want ready=%v changes=%q", c.name, pl.ready, pl.changes, c.ready, c.changes)
		}
	}
}

func TestWaitsUntilACopyFinishes(t *testing.T) {
	root := t.TempDir()
	ctx := context.Background()
	old := time.Now().Add(-2 * time.Hour)

	settled := filepath.Join(root, "old.mkv")
	growing := filepath.Join(root, "new.mkv")
	safari := filepath.Join(root, "movie.mkv.download", "movie.mkv")
	if err := os.MkdirAll(filepath.Dir(safari), 0o755); err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{settled, growing, safari} {
		if err := os.WriteFile(path, []byte("part"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.Chtimes(settled, old, old); err != nil {
		t.Fatal(err)
	}

	lib := New(root, "/Videos", t.TempDir())
	lib.Settle = 200 * time.Millisecond

	// At startup a file with an old mtime is trusted. A new one waits, and a
	// browser's .download folder is never listed.
	lib.scan(ctx)
	got := statuses(lib)
	if got["/Videos/old.mkv"] == Copying || got["/Videos/new.mkv"] != Copying || len(got) != 2 {
		t.Fatalf("first scan = %v", got)
	}

	// More data arrives with the mtime set back, as Finder does when it
	// finishes a copy. The new size alone restarts the wait.
	time.Sleep(300 * time.Millisecond)
	if err := os.WriteFile(growing, []byte("partial data"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Chtimes(growing, old, old); err != nil {
		t.Fatal(err)
	}
	lib.scan(ctx)
	if got := statuses(lib); got["/Videos/new.mkv"] != Copying {
		t.Fatalf("after growing = %v", got)
	}

	time.Sleep(300 * time.Millisecond)
	lib.scan(ctx)
	if got := statuses(lib); got["/Videos/new.mkv"] == Copying {
		t.Fatalf("after settling = %v", got)
	}
}

func TestPausedDownloadStaysOutOfTheConverter(t *testing.T) {
	root := t.TempDir()
	paused := filepath.Join(root, "paused.mkv")
	done := filepath.Join(root, "done.mkv")
	old := time.Now().Add(-2 * time.Hour)
	for _, path := range []string{paused, done} {
		if err := os.WriteFile(path, []byte("partial"), 0o644); err != nil {
			t.Fatal(err)
		}
		if err := os.Chtimes(path, old, old); err != nil {
			t.Fatal(err)
		}
	}
	lib := New(root, "/Videos", t.TempDir())
	lib.Settle = 0
	lib.Unfinished = func(context.Context) ([]string, error) {
		return []string{paused}, nil
	}
	lib.scan(context.Background())
	got := statuses(lib)
	if got["/Videos/paused.mkv"] != Copying {
		t.Fatalf("paused download = %v", got)
	}
	if got["/Videos/done.mkv"] == Copying {
		t.Fatalf("finished file was held: %v", got)
	}
	for {
		next := lib.next()
		if next == nil {
			break
		}
		if next.full == paused {
			t.Fatal("converter started on the paused download")
		}
		next.Status = Ready
	}
	if statuses(lib)["/Videos/paused.mkv"] != Copying {
		t.Fatalf("paused status = %v", statuses(lib))
	}
}

func TestAFinishedDownloadIsTakenWithoutWaiting(t *testing.T) {
	root := t.TempDir()
	episode := filepath.Join(root, "episode.mkv")
	copied := filepath.Join(root, "copied.mkv")
	for _, path := range []string{episode, copied} {
		if err := os.WriteFile(path, []byte("video"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	lib := New(root, "/Videos", t.TempDir())
	// Long enough that a file written a moment ago is still being watched.
	lib.Settle = time.Hour
	downloading := true
	lib.Unfinished = func(context.Context) ([]string, error) {
		if downloading {
			return []string{episode}, nil
		}
		return nil, nil
	}
	ctx := context.Background()
	lib.scan(ctx)
	if got := statuses(lib); got["/Videos/episode.mkv"] != Copying || got["/Videos/copied.mkv"] != Copying {
		t.Fatalf("while downloading = %v", got)
	}

	// The download client lets go of the episode. That is word enough that
	// it is whole. A file copied in by hand is still watched.
	downloading = false
	lib.scan(ctx)
	got := statuses(lib)
	if got["/Videos/episode.mkv"] == Copying {
		t.Fatalf("the finished download is still being watched: %v", got)
	}
	if got["/Videos/copied.mkv"] != Copying {
		t.Fatalf("a file nobody vouched for was taken at once: %v", got)
	}
}

func TestPathHeldMatchesATorrentFolder(t *testing.T) {
	held := map[string]struct{}{"/Videos/Show": {}}
	if !pathHeld("/Videos/Show/episode.mkv", held) {
		t.Fatal("episode was not held")
	}
	if pathHeld("/Videos/ShowExtra/episode.mkv", held) {
		t.Fatal("a different folder was held")
	}
	if pathHeld("/Videos/done.mkv", held) {
		t.Fatal("a finished file was held")
	}
}

func TestDeletesTheTorrentFolderAfterSaving(t *testing.T) {
	needFFmpeg(t)
	root := t.TempDir()
	shelf := t.TempDir()
	dir := filepath.Join(root, "Courage.the.Cowardly.Dog.1999.1080p.WEB-DL")
	src := filepath.Join(dir, "Courage.the.Cowardly.Dog.1999.1080p.WEB-DL.mkv")
	makeSample(t, src, false)
	if err := os.WriteFile(filepath.Join(dir, "RARBG.txt"), []byte("tracker"), 0o644); err != nil {
		t.Fatal(err)
	}
	saved := []Record{}
	lib := New(root, "/Videos", t.TempDir())
	lib.Shelf = shelf
	lib.Settle = 0
	lib.Catalog = recordList{save: func(rec Record) { saved = append(saved, rec) }}
	lib.Find = func(context.Context, string, int, int, int) (MovieInfo, bool) {
		return MovieInfo{Title: "Courage the Cowardly Dog", Year: 1999, IMDbID: "tt123", Poster: ""}, true
	}
	ctx := context.Background()
	lib.scan(ctx)
	lib.convert(ctx, lib.next())

	want := "/Videos/Courage the Cowardly Dog (1999)/Courage the Cowardly Dog (1999).mp4"
	if got := statuses(lib); got[want] != Ready {
		t.Fatalf("items = %+v", lib.Items())
	}
	if _, err := os.Stat(dir); !os.IsNotExist(err) {
		t.Fatalf("torrent folder still there: %v", err)
	}
	if _, err := os.Stat(filepath.Join(shelf, "Courage the Cowardly Dog (1999)", "Courage the Cowardly Dog (1999).mp4")); err != nil {
		t.Fatal(err)
	}
	if len(saved) != 1 || saved[0].Title != "Courage the Cowardly Dog" || saved[0].IMDbID != "tt123" {
		t.Fatalf("catalog = %+v", saved)
	}
}

func TestAVideoStaysInTheFolderItWasDownloadedTo(t *testing.T) {
	needFFmpeg(t)
	root := t.TempDir()
	shelf := t.TempDir()
	dir := filepath.Join(root, "Courage.the.Cowardly.Dog.1999.1080p.WEB-DL")
	src := filepath.Join(dir, "Courage.the.Cowardly.Dog.1999.1080p.WEB-DL.mkv")
	makeSample(t, src, false)
	notes := filepath.Join(dir, "RARBG.txt")
	if err := os.WriteFile(notes, []byte("tracker"), 0o644); err != nil {
		t.Fatal(err)
	}
	lib := New(root, "/Videos", t.TempDir())
	lib.Shelf = shelf
	lib.InPlace = true
	lib.OnDemand = true
	lib.Settle = 0
	ctx := context.Background()
	lib.scan(ctx)

	// It is in the library as it arrived, with nothing to move.
	arrived := "/Videos/Courage.the.Cowardly.Dog.1999.1080p.WEB-DL/Courage.the.Cowardly.Dog.1999.1080p.WEB-DL.mkv"
	if got := statuses(lib); got[arrived] != Ready {
		t.Fatalf("statuses = %v", got)
	}
	if next := lib.next(); next != nil {
		t.Fatalf("something was queued for a video that stays where it is: %+v", next.Item)
	}
	if _, err := os.Stat(src); err != nil {
		t.Fatalf("the video left its folder: %v", err)
	}
	if found, _ := filepath.Glob(filepath.Join(shelf, "*", "*")); len(found) != 0 {
		t.Fatalf("the shelf was given %v", found)
	}

	// A restart finds it there again.
	again := New(root, "/Videos", t.TempDir())
	again.Shelf, again.InPlace, again.OnDemand, again.Settle = shelf, true, true, 0
	again.scan(ctx)
	if got := statuses(again); got[arrived] != Ready {
		t.Fatalf("after a restart = %v", got)
	}
}

func TestAVideoIsConvertedInTheFolderItWasDownloadedTo(t *testing.T) {
	needFFmpeg(t)
	root := t.TempDir()
	dir := filepath.Join(root, "Courage.the.Cowardly.Dog.1999.1080p.WEB-DL")
	src := filepath.Join(dir, "Courage.the.Cowardly.Dog.1999.1080p.WEB-DL.mkv")
	makeSample(t, src, false)
	notes := filepath.Join(dir, "RARBG.txt")
	if err := os.WriteFile(notes, []byte("tracker"), 0o644); err != nil {
		t.Fatal(err)
	}
	lib := New(root, "/Videos", t.TempDir())
	lib.Shelf = t.TempDir()
	lib.InPlace = true
	lib.Settle = 0
	ctx := context.Background()
	lib.scan(ctx)
	lib.convert(ctx, lib.next())

	// The MP4 is beside where the original was, under the same name.
	converted := "/Videos/Courage.the.Cowardly.Dog.1999.1080p.WEB-DL/Courage.the.Cowardly.Dog.1999.1080p.WEB-DL.mp4"
	if got := statuses(lib); got[converted] != Ready {
		t.Fatalf("items = %+v", lib.Items())
	}
	if _, err := os.Stat(filepath.Join(dir, "Courage.the.Cowardly.Dog.1999.1080p.WEB-DL.mp4")); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(notes); err != nil {
		t.Fatalf("the rest of the download folder was cleared away: %v", err)
	}
}

type recordList struct {
	save  func(Record)
	del   func(string)
	rows  map[string]Record
	watch map[string]int
	// seen is the videos recorded as watched.
	seen map[string]time.Time
}

func (r recordList) Save(_ context.Context, rec Record) error {
	if r.save != nil {
		r.save(rec)
	}
	return nil
}

func (r recordList) Load(context.Context) (map[string]Record, error) {
	return r.rows, nil
}

func (r recordList) Delete(_ context.Context, path string) error {
	if r.del != nil {
		r.del(path)
	}
	if r.watch != nil {
		delete(r.watch, path)
	}
	return nil
}

func (r recordList) Remember(_ context.Context, path string, seconds int) error {
	if r.watch != nil {
		r.watch[path] = seconds
	}
	return nil
}

func (r recordList) Forget(_ context.Context, path string) error {
	if r.watch != nil {
		delete(r.watch, path)
	}
	return nil
}

func (r recordList) Position(_ context.Context, path string) (int, error) {
	if r.watch == nil {
		return 0, nil
	}
	return r.watch[path], nil
}

func (r recordList) Positions(context.Context) (map[string]WatchMark, error) {
	if r.watch == nil {
		return map[string]WatchMark{}, nil
	}
	out := make(map[string]WatchMark, len(r.watch))
	for path, seconds := range r.watch {
		out[path] = WatchMark{Seconds: seconds}
	}
	return out, nil
}

func (r recordList) MarkWatched(_ context.Context, path string) error {
	if r.seen != nil {
		r.seen[path] = time.Now()
	}
	if r.watch != nil {
		delete(r.watch, path)
	}
	return nil
}

func (r recordList) Watched(context.Context) (map[string]time.Time, error) {
	if r.seen == nil {
		return map[string]time.Time{}, nil
	}
	return r.seen, nil
}

func (r recordList) Relocate(_ context.Context, from, to string) error {
	if r.watch == nil || from == to {
		return nil
	}
	seconds, ok := r.watch[from]
	if !ok {
		return nil
	}
	delete(r.watch, from)
	r.watch[to] = seconds
	return nil
}

func TestItemsListInTheSameOrder(t *testing.T) {
	lib := New(t.TempDir(), "/Videos", t.TempDir())
	want := []string{"/Videos/Alpha.mp4", "/Videos/bravo.mp4", "/Videos/Charlie/1.mp4", "/Videos/charlie/2.mp4", "/Videos/Delta.mp4"}
	for _, path := range want {
		lib.entries[path] = &entry{Item: Item{Path: path, Status: Ready}}
	}
	for round := 0; round < 20; round++ {
		items := lib.Items()
		if len(items) != len(want) {
			t.Fatalf("items = %+v", items)
		}
		for i, item := range items {
			if item.Path != want[i] {
				t.Fatalf("round %d position %d = %s, want %s", round, i, item.Path, want[i])
			}
		}
	}
}

func TestWatchPositionIsShared(t *testing.T) {
	lib := New(t.TempDir(), "/Videos", t.TempDir())
	lib.Catalog = recordList{watch: map[string]int{}}
	ctx := context.Background()
	if err := lib.RememberWatch(ctx, "/Videos/Ponyo.mp4", 640); err != nil {
		t.Fatal(err)
	}
	got, err := lib.Watch(ctx, "/Videos/Ponyo.mp4")
	if err != nil || got != 640 {
		t.Fatalf("position = %d %v", got, err)
	}
	if err := lib.RememberWatch(ctx, "/Videos/Ponyo.mp4", 0); err != nil {
		t.Fatal(err)
	}
	got, err = lib.Watch(ctx, "/Videos/Ponyo.mp4")
	if err != nil || got != 0 {
		t.Fatalf("cleared = %d %v", got, err)
	}
}

func TestDeleteRemovesTheVideoAndCatalogRow(t *testing.T) {
	root := t.TempDir()
	shelf := t.TempDir()
	dir := filepath.Join(shelf, "Film")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	video := filepath.Join(dir, "Film.mp4")
	if err := os.WriteFile(video, []byte("video"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "poster.jpg"), []byte("poster"), 0o644); err != nil {
		t.Fatal(err)
	}
	lib := New(root, "/Videos", t.TempDir())
	lib.Shelf = shelf
	virtual := lib.virtualOf(video)
	lib.entries[virtual] = &entry{Item: Item{Path: virtual, Status: Ready}, full: video}
	var deleted string
	lib.Catalog = recordList{del: func(path string) { deleted = path }}
	if err := lib.Delete(context.Background(), virtual); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(video); !os.IsNotExist(err) {
		t.Fatal("video file still exists")
	}
	if _, err := os.Stat(dir); !os.IsNotExist(err) {
		t.Fatal("video folder still exists")
	}
	if deleted != virtual {
		t.Fatalf("catalog delete = %q", deleted)
	}
	if _, ok := lib.entries[virtual]; ok {
		t.Fatal("video still listed")
	}
}

func TestReplacesTheOriginalAndKeepsItsTracks(t *testing.T) {
	needFFmpeg(t)
	root := t.TempDir()
	src := filepath.Join(root, "Films", "Ponyo", "Ponyo.mkv")
	makeSample(t, src, true)

	lib := New(root, "/Videos", t.TempDir())
	lib.Settle = 0
	ctx, cancel := context.WithCancel(context.Background())
	stopped := make(chan struct{})
	go func() {
		defer close(stopped)
		lib.Run(ctx)
	}()
	// The library is done with the folder before it is cleaned up.
	defer func() {
		cancel()
		<-stopped
	}()

	want := "/Videos/Films/Ponyo/Ponyo.mp4"
	deadline := time.Now().Add(60 * time.Second)
	for time.Now().Before(deadline) && statuses(lib)[want] != Ready {
		time.Sleep(100 * time.Millisecond)
	}
	if got := statuses(lib); got[want] != Ready || len(got) != 1 {
		t.Fatalf("items = %+v", lib.Items())
	}
	if _, err := os.Stat(src); !os.IsNotExist(err) {
		t.Fatalf("original still there: %v", err)
	}
	names, _ := os.ReadDir(filepath.Dir(src))
	if len(names) != 1 || names[0].Name() != "Ponyo.mp4" {
		t.Fatalf("folder has %v, want only Ponyo.mp4", names)
	}

	out, err := lib.Source(want)
	if err != nil {
		t.Fatal(err)
	}
	p, err := probeFile(context.Background(), out)
	if err != nil {
		t.Fatal(err)
	}
	if !planFor(p).ready || len(p.Audios) != 1 || len(p.Subs) != 1 || len(p.Pics) != 1 {
		t.Fatalf("converted file: ready=%v audio=%d subs=%d pics=%d", planFor(p).ready, len(p.Audios), len(p.Subs), len(p.Pics))
	}
}

func TestDoesNotConvertAFileThatChanged(t *testing.T) {
	needFFmpeg(t)
	root := t.TempDir()
	src := filepath.Join(root, "clip.mkv")
	makeSample(t, src, false)

	lib := New(root, "/Videos", t.TempDir())
	lib.Settle = 0
	ctx := context.Background()
	lib.scan(ctx)
	if items := lib.Items(); len(items) != 1 || items[0].Status != Queued {
		t.Fatalf("items = %+v", items)
	}

	f, err := os.OpenFile(src, os.O_APPEND|os.O_WRONLY, 0)
	if err != nil {
		t.Fatal(err)
	}
	_, _ = f.Write(make([]byte, 1024))
	f.Close()

	lib.convert(ctx, lib.next())
	if items := lib.Items(); items[0].Status != Copying {
		t.Fatalf("status = %s, want %s", items[0].Status, Copying)
	}
	names, _ := os.ReadDir(root)
	if len(names) != 1 || names[0].Name() != "clip.mkv" {
		t.Fatalf("folder has %v, want only clip.mkv", names)
	}
}

func TestReusesAnEarlierConversion(t *testing.T) {
	needFFmpeg(t)
	root := t.TempDir()
	cache := t.TempDir()
	src := filepath.Join(root, "clip.mkv")
	makeSample(t, src, false)
	info, err := os.Stat(src)
	if err != nil {
		t.Fatal(err)
	}
	legacy := filepath.Join(cache, cacheName("/Videos/clip.mkv", stampOf(info)))
	run(t, "ffmpeg", "-v", "error", "-i", src, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-f", "mp4", legacy)

	lib := New(root, "/Videos", cache)
	lib.Settle = 0
	ctx := context.Background()
	lib.scan(ctx)
	lib.convert(ctx, lib.next())

	if got := statuses(lib); got["/Videos/clip.mp4"] != Ready {
		t.Fatalf("items = %+v", lib.Items())
	}
	if _, err := os.Stat(legacy); !os.IsNotExist(err) {
		t.Fatalf("old conversion was not moved: %v", err)
	}
	lib.scan(ctx)
	if _, err := os.Stat(cache); !os.IsNotExist(err) {
		t.Fatalf("old conversion folder still there: %v", err)
	}
}

func TestReusesAnEarlierConversionIntoANewFolder(t *testing.T) {
	needFFmpeg(t)
	root := t.TempDir()
	shelf := t.TempDir()
	cache := t.TempDir()
	name := "Courage the Cowardly Dog - S01 E01-E02 - A Night at the Katz Motel and Cajun Granny Stew (1080p - AMZN Web-DL).mp4"
	src := filepath.Join(root, "Courage the Cowardly Dog", name)
	makeSample(t, src, false)
	info, err := os.Stat(src)
	if err != nil {
		t.Fatal(err)
	}
	virtual := "/Videos/Courage the Cowardly Dog/" + name
	legacy := filepath.Join(cache, cacheName(virtual, stampOf(info)))
	run(t, "ffmpeg", "-v", "error", "-i", src, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-f", "mp4", legacy)

	lib := New(root, "/Videos", cache)
	lib.Shelf = shelf
	lib.Settle = 0
	ctx := context.Background()
	lib.scan(ctx)
	lib.convert(ctx, lib.next())

	wantName := "Courage the Cowardly Dog - A Night at the Katz Motel and Cajun Granny Stew.mp4"
	want := "/Videos/Courage the Cowardly Dog/" + wantName
	if got := statuses(lib); got[want] != Ready {
		t.Fatalf("items = %+v", lib.Items())
	}
	if _, err := os.Stat(filepath.Join(shelf, "Courage the Cowardly Dog", wantName)); err != nil {
		t.Fatal(err)
	}
	var saved Record
	for _, item := range lib.Items() {
		if item.Path != want {
			continue
		}
		if item.Season != 1 || item.Episode != 1 || item.EpisodeTo != 2 || item.EpisodeTitle == "" {
			t.Fatalf("season data = %+v", item)
		}
		saved = Record{Path: item.Path, Title: item.Title, Season: item.Season, Episode: item.Episode, EpisodeTo: item.EpisodeTo, EpisodeTitle: item.EpisodeTitle}
	}
	again := New(t.TempDir(), "/Videos", t.TempDir())
	again.Shelf = shelf
	again.Catalog = recordList{rows: map[string]Record{want: saved}}
	again.scan(context.Background())
	got := statuses(again)
	if got[want] != Ready {
		t.Fatalf("reloaded = %+v", again.Items())
	}
	for _, item := range again.Items() {
		if item.Path == want && (item.Season != 1 || item.Episode != 1 || item.EpisodeTo != 2 || item.EpisodeTitle == "") {
			t.Fatalf("reloaded season data = %+v", item)
		}
	}
}

func TestCatalogsAReadyVideo(t *testing.T) {
	root := t.TempDir()
	shelf := t.TempDir()
	name := "Courage the Cowardly Dog - S01E01 - A Night at the Katz Motel.mp4"
	path := filepath.Join(shelf, "Courage the Cowardly Dog", name)
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte("video"), 0o644); err != nil {
		t.Fatal(err)
	}
	saved := []Record{}
	lib := New(root, "/Videos", t.TempDir())
	lib.Shelf = shelf
	lib.Catalog = recordList{save: func(rec Record) { saved = append(saved, rec) }}
	lib.Find = func(_ context.Context, title string, _, season, episode int) (MovieInfo, bool) {
		if title != "Courage the Cowardly Dog" || season != 1 || episode != 1 {
			t.Fatalf("lookup %q season %d episode %d", title, season, episode)
		}
		return MovieInfo{
			Title: "Courage the Cowardly Dog", Year: 1999, EpisodeTitle: "A Night at the Katz Motel",
			IMDbID: "tt0757091", Plot: "Katz runs a motel.", Genre: "Animation", Runtime: "11 min",
		}, true
	}
	ctx := context.Background()
	lib.scan(ctx)
	lib.catalogOne(ctx)

	if len(saved) != 1 || saved[0].IMDbID != "tt0757091" || saved[0].Season != 1 || saved[0].Episode != 1 {
		t.Fatalf("catalog = %+v", saved)
	}
	if saved[0].Plot != "Katz runs a motel." || saved[0].EpisodeTitle != "A Night at the Katz Motel" {
		t.Fatalf("fields = %+v", saved[0])
	}
	for _, item := range lib.Items() {
		if item.Status == Ready && (item.IMDbID != "tt0757091" || item.Plot == "" || strings.HasSuffix(item.Title, ".mp4")) {
			t.Fatalf("item = %+v", item)
		}
	}
}

func TestRepairsAnEpisodeStoredAsAMovie(t *testing.T) {
	shelf := t.TempDir()
	dir := filepath.Join(shelf, "Death Note")
	src := filepath.Join(dir, "Death Note 01x02 Confrontation.mp4")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(src, []byte("video"), 0o644); err != nil {
		t.Fatal(err)
	}
	virtual := "/Videos/Death Note/Death Note 01x02 Confrontation.mp4"
	var saved []Record
	var deleted []string
	lib := New(t.TempDir(), "/Videos", t.TempDir())
	lib.Shelf = shelf
	lib.Catalog = recordList{
		rows: map[string]Record{
			virtual: {Path: virtual, Title: "Death Note 01x02 Confrontation"},
		},
		save: func(rec Record) { saved = append(saved, rec) },
		del:  func(path string) { deleted = append(deleted, path) },
	}
	lib.Find = func(_ context.Context, title string, _, season, episode int) (MovieInfo, bool) {
		if title != "Death Note" || season != 1 || episode != 2 {
			t.Fatalf("lookup %q season %d episode %d", title, season, episode)
		}
		return MovieInfo{Title: "Death Note", Year: 2006, EpisodeTitle: "Confrontation", IMDbID: "tt0877057"}, true
	}
	ctx := context.Background()
	lib.scan(ctx)
	for _, item := range lib.Items() {
		if item.Path == virtual && (item.Title != "Death Note" || item.Season != 1 || item.Episode != 2) {
			t.Fatalf("before repair = %+v", item)
		}
	}
	lib.catalogOne(ctx)

	// The row is put right. The file keeps the name it came with.
	if _, err := os.Stat(src); err != nil {
		t.Fatalf("the file was renamed or is gone: %v", err)
	}
	if names, _ := os.ReadDir(dir); len(names) != 1 {
		t.Fatalf("the folder holds %v", names)
	}
	if len(saved) != 1 || saved[0].Path != virtual || saved[0].Title != "Death Note" || saved[0].Season != 1 || saved[0].Episode != 2 || saved[0].EpisodeTitle != "Confrontation" {
		t.Fatalf("catalog = %+v", saved)
	}
	if len(deleted) != 0 {
		t.Fatalf("deleted = %+v", deleted)
	}
}

func TestShowAndSeasonActions(t *testing.T) {
	shelf := t.TempDir()
	dir := filepath.Join(shelf, "Death Note")
	write := func(name string) string {
		t.Helper()
		path := filepath.Join(dir, name)
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte("video"), 0o644); err != nil {
			t.Fatal(err)
		}
		return path
	}
	first := write("Death Note - S01E01 - Rebirth.mp4")
	second := write("Death Note - S01E02 - Confrontation.mp4")
	later := write("Death Note - S02E01 - New World.mp4")
	if err := os.MkdirAll(filepath.Join(shelf, ".covers"), 0o755); err != nil {
		t.Fatal(err)
	}
	showCover := filepath.Join(shelf, ".covers", "Death Note.jpg")
	seasonCover := filepath.Join(shelf, ".covers", "Death Note S01.jpg")
	if err := os.WriteFile(showCover, []byte("show"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(seasonCover, []byte("season"), 0o644); err != nil {
		t.Fatal(err)
	}
	var saved []Record
	var deleted []string
	lib := New(t.TempDir(), "/Videos", t.TempDir())
	lib.Shelf = shelf
	lib.Catalog = recordList{
		rows: map[string]Record{
			"/Videos/Death Note/Death Note - S01E01 - Rebirth.mp4":       {Path: "/Videos/Death Note/Death Note - S01E01 - Rebirth.mp4", Title: "Death Note", Season: 1, Episode: 1},
			"/Videos/Death Note/Death Note - S01E02 - Confrontation.mp4": {Path: "/Videos/Death Note/Death Note - S01E02 - Confrontation.mp4", Title: "Death Note", Season: 1, Episode: 2},
			"/Videos/Death Note/Death Note - S02E01 - New World.mp4":     {Path: "/Videos/Death Note/Death Note - S02E01 - New World.mp4", Title: "Death Note", Season: 2, Episode: 1},
		},
		save: func(rec Record) { saved = append(saved, rec) },
		del:  func(path string) { deleted = append(deleted, path) },
	}
	ctx := context.Background()
	lib.scan(ctx)
	if err := lib.RenameGroup(ctx, "Death Note", "Note", 2006, 1); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(dir, "Note (2006) - Rebirth.mp4")); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(dir, "Note (2006) - Confrontation.mp4")); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(later); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(first); !os.IsNotExist(err) {
		t.Fatal("season 1 kept its old name")
	}
	if _, err := os.Stat(second); !os.IsNotExist(err) {
		t.Fatal("season 1 kept its old name")
	}
	if _, err := os.Stat(filepath.Join(shelf, ".covers", "Note S01.jpg")); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(showCover); err != nil {
		t.Fatal(err)
	}

	if err := lib.DeleteGroup(ctx, "Note", 1); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(dir, "Note (2006) - Rebirth.mp4")); !os.IsNotExist(err) {
		t.Fatal("season 1 video still present")
	}
	if _, err := os.Stat(later); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(shelf, ".covers", "Note S01.jpg")); !os.IsNotExist(err) {
		t.Fatal("season poster still present")
	}
	if _, err := os.Stat(showCover); err != nil {
		t.Fatal(err)
	}
	if err := lib.DeleteGroup(ctx, "Death Note", 0); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(later); !os.IsNotExist(err) {
		t.Fatal("remaining season still present")
	}
	if _, err := os.Stat(showCover); !os.IsNotExist(err) {
		t.Fatal("show poster still present")
	}
	if len(saved) < 2 || saved[0].Title != "Note" || saved[0].Season != 1 {
		t.Fatalf("renamed catalog = %+v", saved)
	}
	if len(deleted) < 3 {
		t.Fatalf("deleted = %+v", deleted)
	}
}

func TestSavesAShowPosterForASeries(t *testing.T) {
	shelf := t.TempDir()
	dir := filepath.Join(shelf, "Death Note")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "Death Note - S01E01 - Rebirth.mp4"), []byte("video"), 0o644); err != nil {
		t.Fatal(err)
	}
	poster := filepath.Join(t.TempDir(), "show.jpg")
	writeSolidJPEG(t, poster, color.RGBA{20, 40, 80, 255}, 80)
	body, err := os.ReadFile(poster)
	if err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "image/jpeg")
		_, _ = w.Write(body)
	}))
	defer srv.Close()
	lib := New(t.TempDir(), "/Videos", t.TempDir())
	lib.Shelf = shelf
	lib.Find = func(_ context.Context, title string, _, season, episode int) (MovieInfo, bool) {
		if title != "Death Note" || season != 1 || episode != 0 {
			t.Fatalf("lookup %q season %d episode %d", title, season, episode)
		}
		return MovieInfo{Title: "Death Note", Year: 2006, ShowPoster: srv.URL + "/show.jpg", Poster: srv.URL + "/show.jpg"}, true
	}
	ctx := context.Background()
	lib.scan(ctx)
	lib.saveNextPoster(ctx)
	if _, err := os.Stat(filepath.Join(shelf, ".covers", "Death Note.jpg")); err != nil {
		t.Fatal(err)
	}
	for _, item := range lib.Items() {
		if item.Season == 1 && item.ShowPoster == "" {
			t.Fatalf("item = %+v", item)
		}
	}
}

func TestRenameAndRefreshReplaceTheReleaseGroup(t *testing.T) {
	shelf := t.TempDir()
	dir := filepath.Join(shelf, "Ponyo (2008)")
	src := filepath.Join(dir, "Ponyo Garshasp (2008).mp4")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(src, []byte("video"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(strings.TrimSuffix(src, ".mp4")+".jpg", []byte("jpg"), 0o644); err != nil {
		t.Fatal(err)
	}
	var saved []Record
	var deleted []string
	lib := New(t.TempDir(), "/Videos", t.TempDir())
	lib.Shelf = shelf
	lib.Catalog = recordList{
		save: func(rec Record) { saved = append(saved, rec) },
		del:  func(path string) { deleted = append(deleted, path) },
	}
	lib.Find = func(_ context.Context, title string, year, season, episode int) (MovieInfo, bool) {
		if title != "Ponyo" || year != 2008 || season != 0 || episode != 0 {
			t.Fatalf("lookup %q %d %d %d", title, year, season, episode)
		}
		return MovieInfo{
			Title: "Ponyo", Year: 2008, IMDbID: "tt0876563", Rating: "7.6",
			Plot: "A goldfish wants to be a girl.", Genre: "Animation", Runtime: "101 min",
		}, true
	}
	ctx := context.Background()
	lib.scan(ctx)
	virtual := ""
	for _, item := range lib.Items() {
		if item.Status == Ready {
			virtual = item.Path
		}
	}
	if virtual == "" {
		t.Fatal("ponyo was not listed")
	}
	next, err := lib.Rename(ctx, virtual, "Ponyo (2008)", 0)
	if err != nil {
		t.Fatal(err)
	}
	renamed := filepath.Join(dir, "Ponyo (2008).mp4")
	if _, err := os.Stat(renamed); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(src); !os.IsNotExist(err) {
		t.Fatal("old file still exists")
	}
	if _, err := os.Stat(filepath.Join(dir, "Ponyo (2008).jpg")); err != nil {
		t.Fatal(err)
	}
	refreshed, err := lib.Refresh(ctx, next, "Ponyo", 2008)
	if err != nil {
		t.Fatal(err)
	}
	if refreshed != next {
		t.Fatalf("path = %s", refreshed)
	}
	if len(saved) == 0 || saved[len(saved)-1].Title != "Ponyo" || saved[len(saved)-1].IMDbID != "tt0876563" || saved[len(saved)-1].Plot == "" {
		t.Fatalf("catalog = %+v", saved)
	}
	for _, item := range lib.Items() {
		if item.Path == next && (item.Title != "Ponyo" || item.IMDbID != "tt0876563") {
			t.Fatalf("item = %+v", item)
		}
	}
	if len(deleted) != 1 || deleted[0] == next {
		t.Fatalf("deleted = %v", deleted)
	}
}

func TestMovieKeepsTheMainPosterPlotAndLink(t *testing.T) {
	shelf := t.TempDir()
	name := "Enter the Void (2009).mp4"
	path := filepath.Join(shelf, "Enter the Void (2009)", name)
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte("video"), 0o644); err != nil {
		t.Fatal(err)
	}
	poster := filepath.Join(t.TempDir(), "main.jpg")
	writeSolidJPEG(t, poster, color.RGBA{180, 20, 40, 255}, 80)
	body, err := os.ReadFile(poster)
	if err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "image/jpeg")
		_, _ = w.Write(body)
	}))
	defer srv.Close()

	var saved []Record
	lib := New(t.TempDir(), "/Videos", t.TempDir())
	lib.Shelf = shelf
	lib.Catalog = recordList{save: func(rec Record) { saved = append(saved, rec) }}
	lib.Find = func(_ context.Context, title string, year, season, episode int) (MovieInfo, bool) {
		if title != "Enter the Void" || year != 2009 || season != 0 || episode != 0 {
			t.Fatalf("lookup %q %d %d %d", title, year, season, episode)
		}
		return MovieInfo{
			Title: "Enter the Void", Year: 2009, IMDbID: "tt1191111", Rating: "7.2",
			Plot: "A drug dealer floats through Tokyo.", Poster: srv.URL + "/poster.jpg",
			ShowPoster: srv.URL + "/poster.jpg",
		}, true
	}
	ctx := context.Background()
	lib.scan(ctx)
	lib.catalogOne(ctx)

	if len(saved) != 1 || saved[0].Plot != "A drug dealer floats through Tokyo." || saved[0].IMDbID != "tt1191111" {
		t.Fatalf("catalog = %+v", saved)
	}
	art := strings.TrimSuffix(path, ".mp4") + ".jpg"
	if _, err := os.Stat(art); err != nil {
		t.Fatal(err)
	}
	for _, item := range lib.Items() {
		if item.Path != "/Videos/Enter the Void (2009)/"+name {
			continue
		}
		if item.Poster == "" || item.Plot == "" || item.IMDbID != "tt1191111" || item.Season != 0 {
			t.Fatalf("item = %+v", item)
		}
		return
	}
	t.Fatal("movie was not listed")
}

func TestReadyMovieIsFoundByACleanedReleaseName(t *testing.T) {
	shelf := t.TempDir()
	name := "KPop Demon Hunters AAC5 1 YTS MX (2025).mp4"
	dir := filepath.Join(shelf, "KPop Demon Hunters 5 1 YTS (2025)")
	path := filepath.Join(dir, name)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte("video"), 0o644); err != nil {
		t.Fatal(err)
	}
	virtual := "/Videos/KPop Demon Hunters 5 1 YTS (2025)/" + name
	var saved []Record
	lib := New(t.TempDir(), "/Videos", t.TempDir())
	lib.Shelf = shelf
	lib.Catalog = recordList{
		rows: map[string]Record{
			virtual: {Path: virtual, Title: "KPop Demon Hunters AAC5 1 YTS MX", Year: 2025},
		},
		save: func(rec Record) { saved = append(saved, rec) },
	}
	lib.Find = func(_ context.Context, title string, year, season, episode int) (MovieInfo, bool) {
		if title != "KPop Demon Hunters" || year != 2025 || season != 0 || episode != 0 {
			t.Fatalf("lookup %q %d %d %d", title, year, season, episode)
		}
		return MovieInfo{
			Title: "KPop Demon Hunters", Year: 2025, IMDbID: "tt31189883", Rating: "7.7",
			Plot: "A trio of singers hunts demons.", Genre: "Animation", Runtime: "100 min",
		}, true
	}
	ctx := context.Background()
	lib.scan(ctx)
	lib.catalogOne(ctx)

	if len(saved) != 1 || saved[0].Title != "KPop Demon Hunters" || saved[0].IMDbID != "tt31189883" || saved[0].Plot == "" {
		t.Fatalf("catalog = %+v", saved)
	}
	if _, err := os.Stat(path); err != nil {
		t.Fatal(err)
	}
	for _, item := range lib.Items() {
		if item.Path != virtual {
			continue
		}
		if item.Title != "KPop Demon Hunters" || item.IMDbID != "tt31189883" || item.Plot == "" {
			t.Fatalf("item = %+v", item)
		}
		return
	}
	t.Fatal("movie was not listed")
}

func TestSeasonThumbnailFallsBackToTheShow(t *testing.T) {
	shelf := t.TempDir()
	write := func(name string) {
		t.Helper()
		path := filepath.Join(shelf, "Courage the Cowardly Dog", name)
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte("video"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	write("Courage the Cowardly Dog - S01E01 - Pilot.mp4")
	write("Courage the Cowardly Dog - S02E01 - Pilot.mp4")
	poster := filepath.Join(t.TempDir(), "season.jpg")
	writeSolidJPEG(t, poster, color.RGBA{20, 80, 180, 255}, 80)
	body, err := os.ReadFile(poster)
	if err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write(body)
	}))
	defer srv.Close()

	lib := New(t.TempDir(), "/Videos", t.TempDir())
	lib.Seasons = func(context.Context, string, int) (map[int]string, bool) {
		return map[int]string{1: srv.URL + "/s1.jpg"}, true
	}
	lib.Shelf = shelf
	if err := os.MkdirAll(filepath.Join(shelf, ".covers"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(shelf, ".covers", "Courage the Cowardly Dog.jpg"), body, 0o644); err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	lib.scan(ctx)
	lib.saveOneSeasonArt(ctx)

	var season1, season2 Item
	for _, item := range lib.Items() {
		switch item.Season {
		case 1:
			season1 = item
		case 2:
			season2 = item
		}
	}
	if season1.SeasonPoster == "" || !strings.Contains(season1.SeasonPoster, "S01") {
		t.Fatalf("season 1 poster = %q", season1.SeasonPoster)
	}
	if season2.SeasonPoster != "" {
		t.Fatalf("season 2 should use the show poster, got %q", season2.SeasonPoster)
	}
	if season2.ShowPoster == "" {
		t.Fatal("show poster missing")
	}
}

func TestLeavesAFileWhoseNewNameIsTaken(t *testing.T) {
	needFFmpeg(t)
	root := t.TempDir()
	makeSample(t, filepath.Join(root, "clip.mkv"), false)
	if err := os.WriteFile(filepath.Join(root, "clip.mp4"), []byte("someone else's file"), 0o644); err != nil {
		t.Fatal(err)
	}

	lib := New(root, "/Videos", "")
	lib.Settle = 0
	lib.scan(context.Background())
	for _, item := range lib.Items() {
		if item.Path == "/Videos/clip.mkv" {
			if item.Status != Failed || !strings.Contains(item.Error, "clip.mp4 already exists") {
				t.Fatalf("item = %+v", item)
			}
			return
		}
	}
	t.Fatalf("clip.mkv not listed: %+v", lib.Items())
}

func TestPauseAndResumeHoldTheEncoder(t *testing.T) {
	cmd := exec.Command("sleep", "30")
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = cmd.Process.Kill()
		_, _ = cmd.Process.Wait()
	})
	lib := New(t.TempDir(), "/Videos", t.TempDir())
	const path = "/Videos/show.mkv"
	lib.entries[path] = &entry{
		Item:    Item{Path: path, Status: Converting, Progress: 0.4},
		proc:    cmd.Process,
		waiting: true,
		yield:   make(chan struct{}, 1),
	}
	if lib.Pause("/Videos/missing.mkv") || !lib.Pause(path) || lib.Pause(path) {
		t.Fatal("pause did not freeze the running encode once")
	}
	if got := statuses(lib)[path]; got != Paused {
		t.Fatalf("status = %s", got)
	}
	if got := lib.entries[path].Progress; got != 0.4 {
		t.Fatalf("progress after pause = %v", got)
	}
	state, err := exec.Command("ps", "-o", "state=", "-p", strconv.Itoa(cmd.Process.Pid)).Output()
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(state), "T") {
		t.Fatalf("process state = %q", state)
	}
	if !lib.Resume(path) || lib.Resume(path) {
		t.Fatal("resume did not continue the paused encode once")
	}
	if got := statuses(lib)[path]; got != Converting {
		t.Fatalf("status = %s", got)
	}
	if got := lib.entries[path].Progress; got != 0.4 {
		t.Fatalf("progress after resume = %v", got)
	}
}

func TestPausedEncodeStillQueuesANestedDownload(t *testing.T) {
	needFFmpeg(t)
	root := t.TempDir()
	current := filepath.Join(root, "current.mkv")
	makeSample(t, current, false)
	info, err := os.Stat(current)
	if err != nil {
		t.Fatal(err)
	}
	cmd := exec.Command("sleep", "30")
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = cmd.Process.Kill()
		_, _ = cmd.Process.Wait()
	})
	done := make(chan error, 1)
	go func() { done <- cmd.Wait() }()

	lib := New(root, "/Videos", t.TempDir())
	lib.Settle = 0
	lib.Rescan = 20 * time.Millisecond
	lib.Shelf = filepath.Join(t.TempDir(), "shelf")
	if err := os.MkdirAll(lib.Shelf, 0o755); err != nil {
		t.Fatal(err)
	}
	part := filepath.Join(lib.Shelf, ".current.mp4.part")
	if err := os.WriteFile(part, []byte("partial"), 0o644); err != nil {
		t.Fatal(err)
	}
	virtual := lib.virtualOf(current)
	lib.entries[virtual] = &entry{
		Item:    Item{Path: virtual, Status: Paused, Progress: 0.2},
		full:    current,
		stamp:   stampOf(info),
		proc:    cmd.Process,
		held:    true,
		part:    part,
		done:    done,
		yield:   make(chan struct{}, 1),
		waiting: true,
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	errc := make(chan error, 1)
	go func() { errc <- lib.waitEncode(ctx, lib.entries[virtual], false) }()

	nested := filepath.Join(root, "Show", "Season 1", "Episode.mkv")
	makeSample(t, nested, false)
	want := lib.virtualOf(nested)
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) && statuses(lib)[want] == "" {
		time.Sleep(20 * time.Millisecond)
	}
	if got := statuses(lib)[want]; got != Queued {
		t.Fatalf("nested download = %q, items = %+v", got, lib.Items())
	}
	if got := statuses(lib)[virtual]; got != Paused {
		t.Fatalf("paused encode became %s", got)
	}
	if _, err := os.Stat(part); err != nil {
		t.Fatalf("partial file removed: %v", err)
	}
	cancel()
	<-errc
}

func TestPriorityPausesTheRunningEncode(t *testing.T) {
	cmd := exec.Command("sleep", "30")
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = cmd.Process.Kill()
		_, _ = cmd.Process.Wait()
	})
	lib := New(t.TempDir(), "/Videos", t.TempDir())
	yield := make(chan struct{}, 1)
	const running = "/Videos/now.mkv"
	const waiting = "/Videos/later.mkv"
	lib.entries = map[string]*entry{
		running: {
			Item:    Item{Path: running, Status: Converting, Progress: 0.35, Order: 1},
			proc:    cmd.Process,
			waiting: true,
			part:    filepath.Join(t.TempDir(), "partial.mp4.part"),
			yield:   yield,
		},
		waiting: {Item: Item{Path: waiting, Status: Queued, Order: 2}},
	}
	if !lib.Prioritize(waiting, "up") {
		t.Fatal("up did not move the queued video ahead")
	}
	select {
	case <-yield:
	default:
		t.Fatal("the running encode was not asked to pause")
	}
	if lib.entries[waiting].Order >= lib.entries[running].Order {
		t.Fatalf("orders running=%d waiting=%d", lib.entries[running].Order, lib.entries[waiting].Order)
	}
	lib.entries[running].Status = Paused
	lib.entries[running].waiting = false
	next := lib.next()
	if next == nil || next.Path != waiting {
		t.Fatalf("next = %+v", next)
	}
	lib.entries[waiting].Status = Ready
	lib.entries[running].Status = Paused
	resumed := lib.next()
	if resumed == nil || resumed.Path != running {
		t.Fatalf("resumed = %+v", resumed)
	}
	if resumed.Progress != 0.35 {
		t.Fatalf("progress = %v", resumed.Progress)
	}
}

func TestScanRemovesAShelfPartLeftByAReboot(t *testing.T) {
	root := t.TempDir()
	shelf := t.TempDir()
	part := filepath.Join(shelf, "Movie (2009)", ".Movie (2009).mp4.part")
	if err := os.MkdirAll(filepath.Dir(part), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(part, []byte("partial"), 0o644); err != nil {
		t.Fatal(err)
	}
	src := filepath.Join(root, "old.mkv")
	if err := os.WriteFile(src, []byte("video"), 0o644); err != nil {
		t.Fatal(err)
	}
	old := time.Now().Add(-2 * time.Hour)
	if err := os.Chtimes(src, old, old); err != nil {
		t.Fatal(err)
	}
	lib := New(root, "/Videos", t.TempDir())
	lib.Shelf = shelf
	lib.Settle = 0
	lib.scan(context.Background())
	if _, err := os.Stat(part); !os.IsNotExist(err) {
		t.Fatalf("unfinished part still on the shelf: %v", err)
	}
}

func TestConversionOrderPicksTheEarlierFile(t *testing.T) {
	lib := New(t.TempDir(), "/Videos", t.TempDir())
	lib.entries = map[string]*entry{
		"/Videos/b.mkv": {Item: Item{Path: "/Videos/b.mkv", Status: Queued, Order: 1}},
		"/Videos/a.mkv": {Item: Item{Path: "/Videos/a.mkv", Status: Queued, Order: 2}},
		"/Videos/c.mkv": {Item: Item{Path: "/Videos/c.mkv", Status: Converting}},
	}
	if !lib.Prioritize("/Videos/a.mkv", "up") {
		t.Fatal("up did not move the later file")
	}
	if got, want := lib.entries["/Videos/a.mkv"].Order, 1; got != want {
		t.Fatalf("a order = %d, want %d", got, want)
	}
	if got, want := lib.entries["/Videos/b.mkv"].Order, 2; got != want {
		t.Fatalf("b order = %d, want %d", got, want)
	}
	if !lib.Prioritize("/Videos/a.mkv", "down") {
		t.Fatal("down did not move the file later")
	}
	if got := lib.entries["/Videos/a.mkv"].Order; got != 2 {
		t.Fatalf("a order after down = %d", got)
	}
	// a is back at the end, so b still runs first.
	next := lib.next()
	if next == nil || next.Path != "/Videos/b.mkv" {
		t.Fatalf("next = %+v", next)
	}
}

func TestMoveToTopPutsTheConversionFirst(t *testing.T) {
	yield := make(chan struct{}, 1)
	lib := New(t.TempDir(), "/Videos", t.TempDir())
	lib.entries = map[string]*entry{
		"/Videos/now.mkv":  {Item: Item{Path: "/Videos/now.mkv", Status: Converting, Order: 1}, waiting: true, proc: &os.Process{}, yield: yield},
		"/Videos/mid.mkv":  {Item: Item{Path: "/Videos/mid.mkv", Status: Queued, Order: 2}},
		"/Videos/last.mkv": {Item: Item{Path: "/Videos/last.mkv", Status: Queued, Order: 3}},
	}
	if !lib.Prioritize("/Videos/last.mkv", "top") {
		t.Fatal("top did not move the last file")
	}
	if got := lib.entries["/Videos/last.mkv"].Order; got >= lib.entries["/Videos/now.mkv"].Order || got >= lib.entries["/Videos/mid.mkv"].Order {
		t.Fatalf("orders last=%d now=%d mid=%d", got, lib.entries["/Videos/now.mkv"].Order, lib.entries["/Videos/mid.mkv"].Order)
	}
	select {
	case <-yield:
	default:
		t.Fatal("the running encode was not asked to pause")
	}
}

func TestPriorityMovesAQueuedFileThatHasNoOrder(t *testing.T) {
	lib := New(t.TempDir(), "/Videos", t.TempDir())
	const running = "/Videos/now.mkv"
	const waiting = "/Videos/later.mkv"
	lib.entries = map[string]*entry{
		running: {Item: Item{Path: running, Status: Converting, Order: 1}},
		waiting: {Item: Item{Path: waiting, Status: Queued}},
	}
	if !lib.Prioritize(waiting, "up") {
		t.Fatal("up did not move the queued video")
	}
	if lib.entries[waiting].Order >= lib.entries[running].Order {
		t.Fatalf("orders running=%d waiting=%d", lib.entries[running].Order, lib.entries[waiting].Order)
	}
}

func TestPriorityOrdersAFileStillCopying(t *testing.T) {
	cmd := exec.Command("sleep", "30")
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = cmd.Process.Kill()
		_, _ = cmd.Process.Wait()
	})
	lib := New(t.TempDir(), "/Videos", t.TempDir())
	yield := make(chan struct{}, 1)
	const running = "/Videos/now.mkv"
	const copying = "/Videos/partial.mkv"
	lib.entries = map[string]*entry{
		running: {
			Item:    Item{Path: running, Status: Converting, Order: 1},
			proc:    cmd.Process,
			waiting: true,
			yield:   yield,
		},
		copying: {Item: Item{Path: copying, Status: Copying, Order: 2}},
	}
	if !lib.Prioritize(copying, "up") {
		t.Fatal("up did not move the copying video")
	}
	if lib.entries[copying].Order >= lib.entries[running].Order {
		t.Fatalf("orders running=%d copying=%d", lib.entries[running].Order, lib.entries[copying].Order)
	}
	select {
	case <-yield:
		t.Fatal("a file that is still copying paused the encode")
	default:
	}
	if next := lib.next(); next != nil {
		t.Fatalf("next = %+v, want the encode already running", next)
	}
}

func statuses(lib *Library) map[string]string {
	got := map[string]string{}
	for _, item := range lib.Items() {
		got[item.Path] = item.Status
	}
	return got
}

func needFFmpeg(t *testing.T) {
	if !HasFFmpeg() {
		t.Skip("ffmpeg is not installed")
	}
}

func TestShelfVideosStayListedAcrossScans(t *testing.T) {
	root := t.TempDir()
	shelf := t.TempDir()
	shared := filepath.Join(shelf, "Show")
	alone := filepath.Join(shelf, "Film")
	if err := os.MkdirAll(shared, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(alone, 0o755); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"One.mp4", "Two.mp4"} {
		if err := os.WriteFile(filepath.Join(shared, name), []byte("video"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(shared, "poster.jpg"), []byte("shared"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(alone, "Film.mp4"), []byte("video"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(alone, "poster.jpg"), []byte("film"), 0o644); err != nil {
		t.Fatal(err)
	}
	lib := New(root, "/Videos", t.TempDir())
	lib.Shelf = shelf
	ctx := context.Background()
	lib.scan(ctx)
	lib.scan(ctx)
	got := map[string]string{}
	for _, item := range lib.Items() {
		got[item.Path] = item.Poster
	}
	if len(got) != 3 {
		t.Fatalf("items = %+v", lib.Items())
	}
	if got["/Videos/Show/One.mp4"] != "" || got["/Videos/Show/Two.mp4"] != "" {
		t.Fatalf("shared folder poster was given to both videos: %+v", got)
	}
	if got["/Videos/Film/Film.mp4"] != "/Videos/Film/poster.jpg" {
		t.Fatalf("single video poster = %q", got["/Videos/Film/Film.mp4"])
	}
}

// makeSample writes an MKV a browser cannot play: MPEG-4 video and AC-3 audio.
// The full sample adds a second audio track, subtitles, and cover art.
func makeSample(t *testing.T, path string, full bool) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	args := []string{"-v", "error",
		"-f", "lavfi", "-i", "testsrc=duration=2:size=320x240:rate=24",
		"-f", "lavfi", "-i", "sine=duration=2",
	}
	if !full {
		run(t, "ffmpeg", append(args, "-c:v", "mpeg4", "-c:a", "ac3", path)...)
		return
	}
	dir := t.TempDir()
	subs := filepath.Join(dir, "subs.srt")
	cover := filepath.Join(dir, "cover.png")
	if err := os.WriteFile(subs, []byte("1\n00:00:00,000 --> 00:00:01,500\nHello\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	run(t, "ffmpeg", "-v", "error", "-f", "lavfi", "-i", "color=red:s=64x64", "-frames:v", "1", cover)
	run(t, "ffmpeg", append(args,
		"-f", "lavfi", "-i", "sine=frequency=880:duration=2",
		"-i", subs,
		"-map", "0", "-map", "1", "-map", "2", "-map", "3",
		"-c:v", "mpeg4", "-c:a", "ac3", "-c:s", "srt",
		"-attach", cover, "-metadata:s:t", "mimetype=image/png", "-metadata:s:t", "filename=cover.png",
		path)...)
}

func TestSamePictureMatchesARecompressedPoster(t *testing.T) {
	dir := t.TempDir()
	poster := filepath.Join(dir, "show.jpg")
	copy := filepath.Join(dir, "episode.jpg")
	scene := filepath.Join(dir, "scene.jpg")
	writeSolidJPEG(t, poster, color.RGBA{40, 180, 70, 255}, 70)
	writeSolidJPEG(t, copy, color.RGBA{40, 180, 70, 255}, 40)
	writeSolidJPEG(t, scene, color.RGBA{20, 30, 140, 255}, 70)
	if !samePicture(copy, poster) {
		t.Fatal("a recompressed copy of the show poster should match")
	}
	if samePicture(scene, poster) {
		t.Fatal("an episode frame should not match the show poster")
	}
}

func TestFinishedDownloadDropsTheIncompleteSuffix(t *testing.T) {
	root := t.TempDir()
	dir := filepath.Join(root, "Show")
	if err := os.Mkdir(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	done := filepath.Join(dir, "Episode.mkv.!qB")
	empty := filepath.Join(dir, "Missing.mkv.!qB")
	partial := filepath.Join(dir, "Partial.mkv.!qB")
	old := time.Now().Add(-2 * time.Hour)
	if err := os.WriteFile(done, append([]byte{0x1a, 0x45, 0xdf, 0xa3}, bytes.Repeat([]byte{1}, 32)...), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(empty, bytes.Repeat([]byte{0}, 64), 0o644); err != nil {
		t.Fatal(err)
	}
	padded := append([]byte{0x1a, 0x45, 0xdf, 0xa3}, bytes.Repeat([]byte{0}, 80*1024)...)
	if err := os.WriteFile(partial, padded, 0o644); err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{done, empty, partial} {
		if err := os.Chtimes(path, old, old); err != nil {
			t.Fatal(err)
		}
	}
	lib := New(root, "/Videos", t.TempDir())
	lib.Settle = 0
	lib.Unfinished = func(context.Context) ([]string, error) { return nil, nil }
	lib.scan(context.Background())
	if _, err := os.Stat(filepath.Join(dir, "Episode.mkv")); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(empty); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(partial); err != nil {
		t.Fatal(err)
	}
	if _, ok := statuses(lib)["/Videos/Show/Episode.mkv"]; !ok {
		t.Fatalf("finished download was not queued: %v", statuses(lib))
	}
	if _, ok := statuses(lib)["/Videos/Show/Missing.mkv"]; ok {
		t.Fatal("an empty download was queued")
	}
}

func TestActiveDownloadKeepsTheIncompleteSuffix(t *testing.T) {
	root := t.TempDir()
	full := filepath.Join(root, "paused.mkv.!qB")
	if err := os.WriteFile(full, []byte{0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0}, 0o644); err != nil {
		t.Fatal(err)
	}
	lib := New(root, "/Videos", t.TempDir())
	lib.Settle = 0
	lib.Unfinished = func(context.Context) ([]string, error) {
		return []string{strings.TrimSuffix(full, ".!qB")}, nil
	}
	lib.scan(context.Background())
	if _, err := os.Stat(full); err != nil {
		t.Fatal(err)
	}
	if len(statuses(lib)) != 0 {
		t.Fatalf("active download was adopted: %v", statuses(lib))
	}
}

func writeSolidJPEG(t *testing.T, path string, c color.Color, quality int) {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, 48, 64))
	for y := 0; y < 64; y++ {
		for x := 0; x < 48; x++ {
			img.Set(x, y, c)
		}
	}
	f, err := os.Create(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	if err := jpeg.Encode(f, img, &jpeg.Options{Quality: quality}); err != nil {
		t.Fatal(err)
	}
}

func run(t *testing.T, name string, args ...string) {
	t.Helper()
	if out, err := exec.Command(name, args...).CombinedOutput(); err != nil {
		t.Fatalf("%s %v: %v\n%s", name, args, err, out)
	}
}

func TestFinishedIsPastNinetySixPercentOrInTheLastSeconds(t *testing.T) {
	cases := []struct {
		seconds, duration float64
		want              bool
	}{
		{0, 6000, false},
		{5700, 6000, false}, // 95%
		{5760, 6000, false}, // exactly 96% is not past it
		{5761, 6000, true},  // just past
		{5990, 6000, true},  // the last seconds
		{6000, 6000, true},  // the end
		{45, 60, false},     // a short clip, three quarters in
		{50, 60, true},      // a short clip, its last ten seconds
		{3000, 0, false},    // a video whose length is not known
	}
	for _, c := range cases {
		if got := Finished(c.seconds, c.duration); got != c.want {
			t.Errorf("Finished(%v of %v) = %v, want %v", c.seconds, c.duration, got, c.want)
		}
	}
}

func TestMarkWatchedClearsTheResumePoint(t *testing.T) {
	catalog := recordList{watch: map[string]int{}, seen: map[string]time.Time{}}
	lib := New(t.TempDir(), "/Videos", t.TempDir())
	lib.Catalog = catalog
	ctx := context.Background()
	if err := lib.RememberWatch(ctx, "/Videos/Film.mp4", 1200); err != nil {
		t.Fatal(err)
	}
	if err := lib.MarkWatched(ctx, "/Videos/Film.mp4"); err != nil {
		t.Fatal(err)
	}
	if at, _ := lib.Watch(ctx, "/Videos/Film.mp4"); at != 0 {
		t.Fatalf("a watched video still has a resume point at %d", at)
	}
	seen, err := lib.WatchedAll(ctx)
	if err != nil || seen["/Videos/Film.mp4"].IsZero() {
		t.Fatalf("watched = %v, %v", seen, err)
	}
	// Started again, it is something to continue, and still watched.
	if err := lib.RememberWatch(ctx, "/Videos/Film.mp4", 30); err != nil {
		t.Fatal(err)
	}
	if seen, _ := lib.WatchedAll(ctx); seen["/Videos/Film.mp4"].IsZero() {
		t.Fatal("starting a watched video again forgot that it was watched")
	}
}

func TestMoveBeforePutsAVideoWhereItWasDropped(t *testing.T) {
	lib := New(t.TempDir(), "/Videos", t.TempDir())
	paths := []string{"/Videos/a.mkv", "/Videos/b.mkv", "/Videos/c.mkv", "/Videos/d.mkv"}
	lib.entries = map[string]*entry{}
	for i, path := range paths {
		lib.entries[path] = &entry{Item: Item{Path: path, Status: Queued, Order: i + 1}}
	}
	order := func() string {
		line := lib.priorityLineLocked()
		sort.Slice(line, func(i, j int) bool { return line[i].Order < line[j].Order })
		var names []string
		for _, e := range line {
			names = append(names, strings.TrimSuffix(strings.TrimPrefix(e.Path, "/Videos/"), ".mkv"))
		}
		return strings.Join(names, "")
	}
	for _, move := range []struct{ path, before, want string }{
		{paths[3], paths[1], "adbc"}, // up, ahead of b
		{paths[0], paths[2], "dbac"}, // down, ahead of c
		{paths[3], "", "bacd"},       // to the end
		{paths[2], paths[1], "cbad"}, // to the top
	} {
		if !lib.MoveBefore(move.path, move.before) {
			t.Fatalf("MoveBefore(%s, %s) was refused", move.path, move.before)
		}
		if got := order(); got != move.want {
			t.Fatalf("after moving %s before %q: %s, want %s", move.path, move.before, got, move.want)
		}
	}
	if lib.MoveBefore("/Videos/nope.mkv", paths[0]) || lib.MoveBefore(paths[0], "/Videos/nope.mkv") || lib.MoveBefore(paths[0], paths[0]) {
		t.Fatal("a move that names a video not in the queue was accepted")
	}
}

func TestAVideoOnlyBeingFiledIsNotAConversion(t *testing.T) {
	lib := New(t.TempDir(), "/Videos", t.TempDir())
	lib.OnDemand = true
	lib.entries = map[string]*entry{
		"/Videos/filed.mkv":     {Item: Item{Path: "/Videos/filed.mkv", Status: Queued}, moveOnly: true},
		"/Videos/stuck.mkv":     {Item: Item{Path: "/Videos/stuck.mkv", Status: Failed}, moveOnly: true},
		"/Videos/unread.mkv":    {Item: Item{Path: "/Videos/unread.mkv", Status: Failed}},
		"/Videos/converted.mkv": {Item: Item{Path: "/Videos/converted.mkv", Status: Queued}},
	}
	for _, item := range lib.Items() {
		if want := item.Path != "/Videos/converted.mkv"; item.Filing != want {
			t.Errorf("%s: filing = %v, want %v", item.Path, item.Filing, want)
		}
	}
}

func TestEverySeasonOfAShowGetsItsPoster(t *testing.T) {
	shelf := t.TempDir()
	for _, name := range []string{"Abbott Elementary - S01E01.mp4", "Abbott Elementary - S02E01.mp4", "Abbott Elementary - S03E01.mp4"} {
		if err := os.MkdirAll(filepath.Join(shelf, "Abbott Elementary"), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(shelf, "Abbott Elementary", name), []byte("video"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte("poster"))
	}))
	defer srv.Close()
	asked := 0
	lib := New(t.TempDir(), "/Videos", t.TempDir())
	lib.Shelf = shelf
	lib.Seasons = func(context.Context, string, int) (map[int]string, bool) {
		asked++
		return map[int]string{1: srv.URL + "/1.jpg", 2: srv.URL + "/2.jpg", 3: srv.URL + "/3.jpg", 4: srv.URL + "/4.jpg"}, true
	}
	ctx := context.Background()
	lib.scan(ctx)
	has := func(season int) bool {
		_, err := os.Stat(lib.seasonCoverPath("Abbott Elementary", season))
		return err == nil
	}

	// Looking up the first episode brings the posters of every season there is.
	lib.ensureSeasonArt(ctx, "Abbott Elementary", 0, []int{1})
	if asked != 1 || !has(1) || !has(2) || !has(3) || has(4) {
		t.Fatalf("asked %d times; seasons 1-4: %v %v %v %v", asked, has(1), has(2), has(3), has(4))
	}
	// Nothing is missing, so nothing is asked.
	lib.saveOneSeasonArt(ctx)
	if asked != 1 {
		t.Fatalf("asked again with every poster there: %d", asked)
	}

	// A season that turns up later is asked for now, not hours later.
	if err := os.WriteFile(filepath.Join(shelf, "Abbott Elementary", "Abbott Elementary - S04E01.mp4"), []byte("video"), 0o644); err != nil {
		t.Fatal(err)
	}
	lib.scan(ctx)
	lib.saveOneSeasonArt(ctx)
	if asked != 2 || !has(4) {
		t.Fatalf("a new season: asked %d times, poster %v", asked, has(4))
	}
}
