package videos

import (
	"image/color"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// The poster pass used to read every picture again each time. What it read
// has to be forgotten the moment a picture changes.
func TestPictureFactsFollowTheFile(t *testing.T) {
	dir := t.TempDir()
	poster := filepath.Join(dir, "poster.jpg")
	writeSolidJPEG(t, poster, color.RGBA{200, 30, 30, 255}, 80)

	first := hashFile(poster)
	if first == "" || first != readHash(poster) {
		t.Fatalf("hash = %q, file says %q", first, readHash(poster))
	}
	if hashFile(poster) != first {
		t.Fatal("the same file gave another hash")
	}
	sample, err := samplePicture(poster)
	fresh, freshErr := readSample(poster)
	if err != nil || freshErr != nil || sample != fresh {
		t.Fatalf("sample differs from the file: %v %v", err, freshErr)
	}
	if wideImage(poster) != readWide(poster) {
		t.Fatal("wide differs from the file")
	}

	// Replaced by a picture of another colour. A later modified time is
	// what a new file has.
	writeSolidJPEG(t, poster, color.RGBA{30, 30, 200, 255}, 80)
	later := time.Now().Add(2 * time.Second)
	if err := os.Chtimes(poster, later, later); err != nil {
		t.Fatal(err)
	}
	if got := hashFile(poster); got == first || got != readHash(poster) {
		t.Fatalf("hash after the file changed = %q", got)
	}
	after, err := samplePicture(poster)
	if err != nil || after == sample {
		t.Fatal("the sample did not follow the file")
	}

	// A file written with the same size and time is not noticed by looking,
	// which is why the code that writes one says so.
	info, err := os.Stat(poster)
	if err != nil {
		t.Fatal(err)
	}
	held := hashFile(poster)
	body, _ := os.ReadFile(poster)
	body[len(body)-3] ^= 0xff
	if err := os.WriteFile(poster, body, 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Chtimes(poster, info.ModTime(), info.ModTime()); err != nil {
		t.Fatal(err)
	}
	pictures.forget(poster)
	if got := hashFile(poster); got == held || got != readHash(poster) {
		t.Fatalf("hash after forget = %q, held %q", got, held)
	}

	if err := os.Remove(poster); err != nil {
		t.Fatal(err)
	}
	if hashFile(poster) != "" || wideImage(poster) {
		t.Fatal("a file that is gone still has facts")
	}
	if _, err := samplePicture(poster); err == nil {
		t.Fatal("sampled a file that is gone")
	}
	if hashFile(dir) != "" {
		t.Fatal("hashed a folder")
	}
}

func TestPictureCacheStaysSmall(t *testing.T) {
	c := pictureCache{m: map[string]pictureFacts{}}
	for i := 0; i < pictureCacheSize*3; i++ {
		c.keep(filepath.Join("/nowhere", time.Duration(i).String()), pictureFacts{stamp: "1:1"})
	}
	if len(c.m) > pictureCacheSize {
		t.Fatalf("%d files remembered", len(c.m))
	}
}

func TestWritingAPosterForgetsTheOldOne(t *testing.T) {
	dir := t.TempDir()
	poster := filepath.Join(dir, "Film.jpg")
	writeSolidJPEG(t, poster, color.RGBA{200, 30, 30, 255}, 80)
	before := hashFile(poster)
	info, err := os.Stat(poster)
	if err != nil {
		t.Fatal(err)
	}
	// Written through the package, with the old time put back: only the
	// write itself can tell the cache.
	next := filepath.Join(dir, "next.jpg")
	writeSolidJPEG(t, next, color.RGBA{30, 200, 30, 255}, 80)
	src, err := os.Open(next)
	if err != nil {
		t.Fatal(err)
	}
	defer src.Close()
	if err := writeFile(poster, src); err != nil {
		t.Fatal(err)
	}
	_ = os.Chtimes(poster, info.ModTime(), info.ModTime())
	if got := hashFile(poster); got == before || got != readHash(poster) {
		t.Fatalf("hash = %q, was %q, file says %q", got, before, readHash(poster))
	}
}

// The list is built once per poll for every dashboard that is open. It must
// say exactly what looking at each picture one by one says.
func TestItemsCarryEachPictureAndItsTime(t *testing.T) {
	shelf := t.TempDir()
	lib := New(t.TempDir(), "/Videos", "")
	lib.Shelf = shelf
	show := filepath.Join(shelf, "The Show")
	if err := os.MkdirAll(filepath.Join(shelf, ".covers"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(show, 0o755); err != nil {
		t.Fatal(err)
	}
	stamp := func(path string, age time.Duration) {
		t.Helper()
		writeSolidJPEG(t, path, color.RGBA{90, 90, 90, 255}, 80)
		when := time.Now().Add(-age).Truncate(time.Millisecond)
		if err := os.Chtimes(path, when, when); err != nil {
			t.Fatal(err)
		}
	}
	stamp(lib.showCoverPath("The Show"), 3*time.Hour)
	stamp(lib.seasonCoverPath("The Show", 1), 2*time.Hour)
	// Season 2 has a cover with nothing in it, which is how a season
	// without art of its own is left.
	if err := os.WriteFile(lib.seasonCoverPath("The Show", 2), nil, 0o644); err != nil {
		t.Fatal(err)
	}
	add := func(name string, season, episode int, poster bool) {
		t.Helper()
		full := filepath.Join(show, name)
		item := Item{Path: lib.virtualOf(full), Name: name, Status: Ready, Title: "The Show", Season: season, Episode: episode}
		if season == 0 {
			item.Title = "A Film"
		}
		if poster {
			stamp(posterBeside(full), time.Duration(episode+1)*time.Minute)
			item.Poster = lib.virtualOf(posterBeside(full))
		}
		lib.entries[item.Path] = &entry{Item: item, full: full}
	}
	add("The Show - S01E01.mp4", 1, 1, true)
	add("The Show - S01E02.mp4", 1, 2, true)
	add("The Show - S01E03.mp4", 1, 3, false)
	add("The Show - S02E01.mp4", 2, 1, true)
	add("the show - s03e01.mp4", 3, 1, false)
	add("A Film (2019).mp4", 0, 0, true)

	mtime := func(path string) int64 {
		info, err := os.Stat(path)
		if err != nil {
			return 0
		}
		return info.ModTime().UnixMilli()
	}
	showCover := lib.showCoverPath("The Show")
	items := lib.Items()
	if len(items) != 6 {
		t.Fatalf("items = %+v", items)
	}
	for _, item := range items {
		// One by one, the way the list was built before.
		if got, want := item.PosterStamp, lib.imageStamp(item.Poster); got != want {
			t.Errorf("%s: poster time %d, want %d", item.Name, got, want)
		}
		if item.Poster != "" && item.PosterStamp == 0 {
			t.Errorf("%s: poster has no time", item.Name)
		}
		if item.Season == 0 {
			if item.ShowPoster != "" || item.SeasonPoster != "" || item.ShowPosterStamp != 0 || item.SeasonPosterStamp != 0 {
				t.Errorf("a film got show pictures: %+v", item)
			}
			continue
		}
		if item.ShowPoster != lib.virtualOf(showCover) || item.ShowPosterStamp != mtime(showCover) || item.ShowPosterStamp != lib.imageStamp(item.ShowPoster) {
			t.Errorf("%s: show poster %q at %d", item.Name, item.ShowPoster, item.ShowPosterStamp)
		}
		switch item.Season {
		case 1:
			cover := lib.seasonCoverPath("The Show", 1)
			if item.SeasonPoster != lib.virtualOf(cover) || item.SeasonPosterStamp != mtime(cover) || item.SeasonPosterStamp != lib.imageStamp(item.SeasonPoster) {
				t.Errorf("%s: season poster %q at %d", item.Name, item.SeasonPoster, item.SeasonPosterStamp)
			}
		default:
			// An empty cover and a missing one both leave the season to the show.
			if item.SeasonPoster != "" || item.SeasonPosterStamp != 0 {
				t.Errorf("%s: season poster %q at %d", item.Name, item.SeasonPoster, item.SeasonPosterStamp)
			}
		}
	}
	// Sorted without regard to case, as before.
	for i := 1; i < len(items); i++ {
		a, b := items[i-1].Path, items[i].Path
		if la, lb := toLower(a), toLower(b); la > lb || (la == lb && a > b) {
			t.Fatalf("%q listed before %q", a, b)
		}
	}
	// A picture that changes is seen by the next list.
	later := time.Now().Add(time.Hour).Truncate(time.Millisecond)
	if err := os.Chtimes(showCover, later, later); err != nil {
		t.Fatal(err)
	}
	for _, item := range lib.Items() {
		if item.Season > 0 && item.ShowPosterStamp != later.UnixMilli() {
			t.Fatalf("%s: show poster time %d, want %d", item.Name, item.ShowPosterStamp, later.UnixMilli())
		}
	}
}

func toLower(s string) string {
	b := []byte(s)
	for i, c := range b {
		if c >= 'A' && c <= 'Z' {
			b[i] = c + 32
		}
	}
	return string(b)
}

// A list read while a write is under way may be from before the write. It
// must not be the one that is kept.
func TestWatchCacheDropsAListReadDuringAWrite(t *testing.T) {
	var c watchCache
	if positions, watched, _ := c.held(); positions != nil || watched != nil {
		t.Fatal("holds something before anything was read")
	}
	_, _, writes := c.held()
	c.keepPositions(map[string]WatchMark{"/Videos/a.mp4": {Seconds: 5}}, writes)
	c.keepWatched(map[string]time.Time{"/Videos/b.mp4": time.Unix(1, 0)}, writes)
	positions, watched, _ := c.held()
	if positions["/Videos/a.mp4"].Seconds != 5 || len(watched) != 1 {
		t.Fatalf("held %v %v", positions, watched)
	}

	// A reader starts, a write lands, the reader finishes with the old rows.
	_, _, before := c.held()
	c.changed()
	if positions, watched, _ := c.held(); positions != nil || watched != nil {
		t.Fatal("a write left the old lists in place")
	}
	c.keepPositions(map[string]WatchMark{"/Videos/a.mp4": {Seconds: 5}}, before)
	c.keepWatched(map[string]time.Time{}, before)
	if positions, watched, _ := c.held(); positions != nil || watched != nil {
		t.Fatal("kept a list that was read before the write")
	}
	// The next reader, starting after the write, is kept. An empty list is
	// still a list: it is not asked for again.
	_, _, after := c.held()
	c.keepPositions(map[string]WatchMark{}, after)
	if positions, _, _ := c.held(); positions == nil {
		t.Fatal("an empty list was not kept")
	}
}
