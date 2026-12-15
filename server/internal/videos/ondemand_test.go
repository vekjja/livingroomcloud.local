package videos

import (
	"bytes"
	"context"
	"errors"
	"io/fs"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// onDemandLibrary is a library that converts when asked, with a shelf of
// its own and a catalog that remembers watch positions.
func onDemandLibrary(t *testing.T, root, shelf string, catalog recordList) *Library {
	t.Helper()
	lib := New(root, "/Videos", t.TempDir())
	lib.Shelf = shelf
	lib.Settle = 0
	lib.OnDemand = true
	lib.Catalog = catalog
	lib.Find = func(context.Context, string, int, int, int) (MovieInfo, bool) {
		return MovieInfo{Title: "Courage the Cowardly Dog", Year: 1999, IMDbID: "tt123"}, true
	}
	return lib
}

func itemAt(t *testing.T, lib *Library, path string) Item {
	t.Helper()
	for _, item := range lib.Items() {
		if item.Path == path {
			return item
		}
	}
	t.Fatalf("%s is not in the library: %+v", path, lib.Items())
	return Item{}
}

func TestOnDemandKeepsAVideoAsItArrivedUntilABrowserAsks(t *testing.T) {
	needFFmpeg(t)
	root, shelf := t.TempDir(), t.TempDir()
	dir := filepath.Join(root, "Courage.the.Cowardly.Dog.1999.1080p.WEB-DL")
	src := filepath.Join(dir, "Courage.the.Cowardly.Dog.1999.1080p.WEB-DL.mkv")
	makeSample(t, src, false)
	arrived, err := os.Stat(src)
	if err != nil {
		t.Fatal(err)
	}
	saved, deleted := []Record{}, []string{}
	catalog := recordList{
		save:  func(rec Record) { saved = append(saved, rec) },
		del:   func(path string) { deleted = append(deleted, path) },
		watch: map[string]int{},
	}
	lib := onDemandLibrary(t, root, shelf, catalog)
	ctx := context.Background()
	lib.scan(ctx)
	lib.convert(ctx, lib.next())

	// It is in the library under the name it was looked up by, and it is
	// the file that arrived: nothing was converted.
	mkv := "/Videos/Courage the Cowardly Dog (1999)/Courage the Cowardly Dog (1999).mkv"
	mp4 := strings.TrimSuffix(mkv, ".mkv") + ".mp4"
	item := itemAt(t, lib, mkv)
	if item.Status != Ready || !item.Convert || len(item.Changes) == 0 || item.Title != "Courage the Cowardly Dog" || item.IMDbID != "tt123" {
		t.Fatalf("the video as it arrived: %+v", item)
	}
	onShelf := filepath.Join(shelf, "Courage the Cowardly Dog (1999)", "Courage the Cowardly Dog (1999).mkv")
	if kept, err := os.Stat(onShelf); err != nil || kept.Size() != arrived.Size() {
		t.Fatalf("the file on the shelf: %v, want the %d bytes that arrived", err, arrived.Size())
	}
	if _, err := os.Stat(dir); !os.IsNotExist(err) {
		t.Fatalf("the download folder is still there: %v", err)
	}
	if len(saved) != 1 || saved[0].Path != mkv {
		t.Fatalf("catalog = %+v", saved)
	}
	if e := lib.next(); e != nil {
		t.Fatalf("%s was queued for conversion that nobody asked for", e.Path)
	}

	// A TV gets the file. A browser is told it has to be converted first.
	if full, err := lib.Source(mkv); err != nil || full != onShelf {
		t.Fatalf("the file for a TV: %q, %v", full, err)
	}
	if _, err := lib.Playable(ctx, mkv, 0); !errors.Is(err, ErrNeedsConvert) {
		t.Fatalf("the file for a browser: %v, want ErrNeedsConvert", err)
	}
	if err := lib.RememberWatch(ctx, mkv, 300); err != nil {
		t.Fatal(err)
	}

	// A server that starts again reads the shelf by its names. It still
	// knows this one is waiting, and what converting it would change.
	lib.scan(ctx)
	again := onDemandLibrary(t, root, shelf, catalog)
	again.scan(ctx)
	if item := itemAt(t, again, mkv); !item.Convert || len(item.Changes) == 0 {
		t.Fatalf("after a restart: %+v", item)
	}
	lib = again

	// A browser asks. The video keeps its name and its place in the film.
	target, err := lib.Convert(ctx, mkv, false)
	if err != nil || target != mp4 {
		t.Fatalf("Convert = %q, %v, want %q", target, err, mp4)
	}
	if item := itemAt(t, lib, mkv); item.Status != Queued {
		t.Fatalf("after asking: %+v", item)
	}
	// It is still the file it was, and can be watched that way. It is not
	// yet one that every browser plays.
	if full, err := lib.Source(mkv); err != nil || full != onShelf {
		t.Fatalf("the file while it is queued: %q, %v", full, err)
	}
	if _, err := lib.Playable(ctx, mkv, 0); !errors.Is(err, ErrNeedsConvert) {
		t.Fatalf("the file for a browser while it is queued: %v, want ErrNeedsConvert", err)
	}
	if target, err := lib.Convert(ctx, mkv, false); err != nil || target != mp4 {
		t.Fatalf("asking twice = %q, %v", target, err)
	}
	lib.convert(ctx, lib.next())

	item = itemAt(t, lib, mp4)
	if item.Status != Ready || item.Convert || len(item.Changes) != 0 || item.Error != "" {
		t.Fatalf("after converting: %+v", item)
	}
	if _, err := os.Stat(onShelf); !os.IsNotExist(err) {
		t.Fatalf("the file that arrived is still there: %v", err)
	}
	if full, err := lib.Playable(ctx, mp4, 0); err != nil || !strings.HasSuffix(full, ".mp4") {
		t.Fatalf("the file for a browser: %q, %v", full, err)
	}
	if catalog.watch[mp4] != 300 || catalog.watch[mkv] != 0 {
		t.Fatalf("the place in the film did not follow the video: %+v", catalog.watch)
	}
	if len(deleted) != 1 || deleted[0] != mkv || saved[len(saved)-1].Path != mp4 {
		t.Fatalf("catalog rows: saved %+v, deleted %v", saved, deleted)
	}
	if target, err := lib.Convert(ctx, mp4, false); err != nil || target != mp4 {
		t.Fatalf("asking for a video that already plays = %q, %v", target, err)
	}

	// Nothing is waiting any more, here or after another restart.
	lib.scan(ctx)
	last := onDemandLibrary(t, root, shelf, catalog)
	last.scan(ctx)
	if item := itemAt(t, last, mp4); item.Convert {
		t.Fatalf("a converted video is listed as waiting: %+v", item)
	}
}

// An MP4 can need converting as well: here for its MPEG-4 video and AC-3
// sound. It is converted under the name it already has.
func TestOnDemandConvertsAnMP4UnderItsOwnName(t *testing.T) {
	needFFmpeg(t)
	root, shelf := t.TempDir(), t.TempDir()
	src := filepath.Join(root, "Courage.the.Cowardly.Dog.1999.mp4")
	makeSample(t, src, false)
	lib := onDemandLibrary(t, root, shelf, recordList{watch: map[string]int{}})
	ctx := context.Background()
	lib.scan(ctx)
	lib.convert(ctx, lib.next())

	path := "/Videos/Courage the Cowardly Dog (1999).mp4"
	if item := itemAt(t, lib, path); item.Status != Ready || !item.Convert {
		t.Fatalf("as it arrived: %+v", item)
	}
	before, err := os.Stat(filepath.Join(shelf, "Courage the Cowardly Dog (1999).mp4"))
	if err != nil {
		t.Fatal(err)
	}

	// The name alone would say this plays. The list on the shelf knows better.
	lib.scan(ctx)
	again := onDemandLibrary(t, root, shelf, recordList{watch: map[string]int{}})
	again.scan(ctx)
	if item := itemAt(t, again, path); !item.Convert {
		t.Fatalf("after a restart: %+v", item)
	}
	lib = again

	if target, err := lib.Convert(ctx, path, false); err != nil || target != path {
		t.Fatalf("Convert = %q, %v", target, err)
	}
	lib.convert(ctx, lib.next())
	item := itemAt(t, lib, path)
	if item.Status != Ready || item.Convert {
		t.Fatalf("after converting: %+v", item)
	}
	after, err := os.Stat(filepath.Join(shelf, "Courage the Cowardly Dog (1999).mp4"))
	if err != nil {
		t.Fatalf("the converted video was removed with the original: %v", err)
	}
	if os.SameFile(before, after) {
		t.Fatal("the file on the shelf is still the one that arrived")
	}
	p, err := probeFile(ctx, filepath.Join(shelf, "Courage the Cowardly Dog (1999).mp4"))
	if err != nil || !planFor(p).ready {
		t.Fatalf("the converted file does not play in a browser: %+v, %v", p, err)
	}
}

// Without OnDemand a video is converted as it arrives, as before.
func TestWithoutOnDemandAVideoIsConvertedAsItArrives(t *testing.T) {
	needFFmpeg(t)
	root, shelf := t.TempDir(), t.TempDir()
	makeSample(t, filepath.Join(root, "Courage.the.Cowardly.Dog.1999.mkv"), false)
	lib := onDemandLibrary(t, root, shelf, recordList{})
	lib.OnDemand = false
	ctx := context.Background()
	lib.scan(ctx)
	lib.convert(ctx, lib.next())
	if item := itemAt(t, lib, "/Videos/Courage the Cowardly Dog (1999).mp4"); item.Status != Ready || item.Convert {
		t.Fatalf("converted on arrival: %+v", item)
	}
}

func TestNotedJudgesAShelfFileByItsKind(t *testing.T) {
	notes := map[string]note{"/Videos/a.mp4": {Stamp: "1-2", Changes: []string{"AC-3 audio to AAC"}}}
	cases := []struct {
		virtual, stamp string
		want           bool
	}{
		{"/Videos/a.mp4", "1-2", true},  // written down as waiting
		{"/Videos/a.mp4", "9-9", false}, // replaced since: an MP4 is taken to play
		{"/Videos/b.mp4", "1-2", false},
		{"/Videos/c.mkv", "1-2", true}, // no browser plays this kind
		{"/Videos/d.avi", "1-2", true},
	}
	for _, c := range cases {
		if got, _ := noted(notes, c.virtual, c.virtual, c.stamp); got != c.want {
			t.Errorf("noted(%s, %s) = %v, want %v", c.virtual, c.stamp, got, c.want)
		}
	}
}

// Asked to keep the original, a conversion leaves the file as it arrived
// beside the MP4. The two are one video: a browser gets the MP4, a TV the
// original.
func TestOnDemandKeepsTheOriginalBesideTheMP4(t *testing.T) {
	needFFmpeg(t)
	root, shelf := t.TempDir(), t.TempDir()
	makeSample(t, filepath.Join(root, "Courage.the.Cowardly.Dog.1999.mkv"), false)
	deleted := []string{}
	catalog := recordList{del: func(path string) { deleted = append(deleted, path) }, watch: map[string]int{}}
	lib := onDemandLibrary(t, root, shelf, catalog)
	ctx := context.Background()
	lib.scan(ctx)
	lib.convert(ctx, lib.next())

	mkv := "/Videos/Courage the Cowardly Dog (1999).mkv"
	mp4 := "/Videos/Courage the Cowardly Dog (1999).mp4"
	onShelf := func(name string) string { return filepath.Join(shelf, name) }
	if _, err := lib.Convert(ctx, mkv, true); err != nil {
		t.Fatal(err)
	}
	// It still plays on a TV while it waits.
	if full, err := lib.TVSource(mkv); err != nil || full != onShelf("Courage the Cowardly Dog (1999).mkv") {
		t.Fatalf("the file for a TV while it waits: %q, %v", full, err)
	}
	lib.convert(ctx, lib.next())

	item := itemAt(t, lib, mp4)
	if item.Status != Ready || item.Convert || !item.Original {
		t.Fatalf("after converting: %+v", item)
	}
	if len(lib.Items()) != 1 {
		t.Fatalf("the two files are listed as two videos: %+v", lib.Items())
	}
	if full, err := lib.Playable(ctx, mp4, 0); err != nil || full != onShelf("Courage the Cowardly Dog (1999).mp4") {
		t.Fatalf("the file for a browser: %q, %v", full, err)
	}
	if full, err := lib.TVSource(mp4); err != nil || full != onShelf("Courage the Cowardly Dog (1999).mkv") {
		t.Fatalf("the file for a TV: %q, %v", full, err)
	}

	// The same after the server starts again and reads the shelf.
	lib.scan(ctx)
	again := onDemandLibrary(t, root, shelf, catalog)
	again.scan(ctx)
	if len(again.Items()) != 1 || !itemAt(t, again, mp4).Original {
		t.Fatalf("after a restart: %+v", again.Items())
	}
	if full, _ := again.TVSource(mp4); full != onShelf("Courage the Cowardly Dog (1999).mkv") {
		t.Fatalf("the file for a TV after a restart: %q", full)
	}
	lib = again

	// Renaming the video renames both files. Deleting it deletes both.
	renamed, err := lib.Rename(ctx, mp4, "Courage", 1999)
	if err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"Courage (1999).mp4", "Courage (1999).mkv"} {
		if _, err := os.Stat(onShelf(name)); err != nil {
			t.Fatalf("after renaming: %v", err)
		}
	}
	if full, _ := lib.TVSource(renamed); full != onShelf("Courage (1999).mkv") {
		t.Fatalf("the file for a TV after renaming: %q", full)
	}
	if err := lib.Delete(ctx, renamed); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"Courage (1999).mp4", "Courage (1999).mkv"} {
		if _, err := os.Stat(onShelf(name)); !os.IsNotExist(err) {
			t.Fatalf("%s is still there after deleting the video: %v", name, err)
		}
	}
}

// An MP4 that needs converting is kept as "Name.original.mp4".
func TestOnDemandKeepsAnMP4OriginalUnderAnotherName(t *testing.T) {
	needFFmpeg(t)
	root, shelf := t.TempDir(), t.TempDir()
	makeSample(t, filepath.Join(root, "Courage.the.Cowardly.Dog.1999.mp4"), false)
	lib := onDemandLibrary(t, root, shelf, recordList{watch: map[string]int{}})
	ctx := context.Background()
	lib.scan(ctx)
	lib.convert(ctx, lib.next())
	path := "/Videos/Courage the Cowardly Dog (1999).mp4"
	if _, err := lib.Convert(ctx, path, true); err != nil {
		t.Fatal(err)
	}
	lib.convert(ctx, lib.next())

	kept := filepath.Join(shelf, "Courage the Cowardly Dog (1999).original.mp4")
	if full, err := lib.TVSource(path); err != nil || full != kept {
		t.Fatalf("the file for a TV: %q, %v", full, err)
	}
	p, err := probeFile(ctx, filepath.Join(shelf, "Courage the Cowardly Dog (1999).mp4"))
	if err != nil || !planFor(p).ready {
		t.Fatalf("the MP4 does not play in a browser: %v", err)
	}
	lib.scan(ctx)
	again := onDemandLibrary(t, root, shelf, recordList{watch: map[string]int{}})
	again.scan(ctx)
	if items := again.Items(); len(items) != 1 || items[0].Path != path || !items[0].Original || items[0].Convert {
		t.Fatalf("after a restart: %+v", items)
	}
}

// A season is converted in one go: only the episodes that need it, in the
// order they are watched in, and only of that season.
func TestConvertGroupQueuesASeasonInOrder(t *testing.T) {
	needFFmpeg(t)
	shelf := t.TempDir()
	dir := filepath.Join(shelf, "Courage")
	at := func(name string) string { return "/Videos/Courage/" + name }
	const (
		first  = "Courage - S01E01 - A Night at the Katz Motel.mp4"
		second = "Courage - S01E02 - Cajun Granny Stew.mkv"
		third  = "Courage - S01E03 - The Shadow of Courage.mkv"
		broken = "Courage - S01E04 - Dr. Le Quack.mkv"
		later  = "Courage - S02E01 - Magic Tree of Nowhere.mkv"
	)
	for _, name := range []string{third, second, later} {
		makeSample(t, filepath.Join(dir, name), false)
	}
	for _, name := range []string{first, broken} {
		if err := os.WriteFile(filepath.Join(dir, name), []byte("not a video"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	lib := onDemandLibrary(t, t.TempDir(), shelf, recordList{watch: map[string]int{}})
	ctx := context.Background()
	lib.scan(ctx)

	if _, err := lib.ConvertGroup(ctx, "Courage", 3, false); !errors.Is(err, fs.ErrNotExist) {
		t.Fatalf("a season that is not there: %v, want ErrNotExist", err)
	}
	if _, err := lib.ConvertGroup(ctx, " ", 1, false); err == nil {
		t.Fatal("a group without a title was accepted")
	}

	// One of them cannot be read. The others are queued all the same.
	done, err := lib.ConvertGroup(ctx, "courage", 1, true)
	if err != nil || done != (GroupConvert{Queued: 2, Failed: 1}) {
		t.Fatalf("season 1: %+v, %v", done, err)
	}
	two, three := itemAt(t, lib, at(second)), itemAt(t, lib, at(third))
	if two.Status != Queued || three.Status != Queued || two.Order >= three.Order {
		t.Fatalf("episode 2: %s at %d, episode 3: %s at %d", two.Status, two.Order, three.Status, three.Order)
	}
	for _, name := range []string{first, broken, later} {
		if item := itemAt(t, lib, at(name)); item.Status != Ready {
			t.Errorf("%s is %s, want it left alone", name, item.Status)
		}
	}

	// Asking again queues nothing twice. What is left is the broken one, so
	// that is what the answer is about.
	if done, err := lib.ConvertGroup(ctx, "Courage", 1, true); err == nil || done.Queued != 0 {
		t.Fatalf("asking again: %+v, %v", done, err)
	}
	if next := lib.next(); next == nil || next.Path != at(second) {
		t.Fatalf("the first in line: %+v", next)
	}

	// Without a season it is the whole show. Only season 2 is left to add.
	if err := os.Remove(filepath.Join(dir, broken)); err != nil {
		t.Fatal(err)
	}
	lib.scan(ctx)
	if done, err := lib.ConvertGroup(ctx, "Courage", 0, false); err != nil || done != (GroupConvert{Queued: 1}) {
		t.Fatalf("the whole show: %+v, %v", done, err)
	}
	// Nothing left to do is not an error.
	if done, err := lib.ConvertGroup(ctx, "Courage", 0, false); err != nil || done != (GroupConvert{}) {
		t.Fatalf("with nothing left: %+v, %v", done, err)
	}

	// An episode can be watched as it is while it waits. A browser that
	// plays it that way asks for its tracks first.
	if full, err := lib.TVSource(at(second)); err != nil || full != filepath.Join(dir, second) {
		t.Fatalf("the file for a TV while it waits: %q, %v", full, err)
	}
	if tracks, err := lib.Tracks(ctx, at(second)); err != nil || len(tracks.Audios) != 1 {
		t.Fatalf("the tracks while it waits: %+v, %v", tracks, err)
	}
	if _, err := lib.Playable(ctx, at(second), 0); !errors.Is(err, ErrNeedsConvert) {
		t.Fatalf("the file for a browser while it waits: %v, want ErrNeedsConvert", err)
	}

	// The choice to keep the original goes with each episode.
	lib.convert(ctx, lib.next())
	mp4 := strings.TrimSuffix(at(second), ".mkv") + ".mp4"
	if item := itemAt(t, lib, mp4); item.Status != Ready || item.Convert || !item.Original {
		t.Fatalf("episode 2 after converting: %+v", item)
	}
}

func TestKeptName(t *testing.T) {
	cases := [][3]string{
		{"/s/Film (2020).mp4", "/s/Film (2020).mkv", "/s/Film (2020).mkv"},
		{"/s/New.mp4", "/s/Old.mkv", "/s/New.mkv"},
		{"/s/Film.mp4", "/s/Film.mp4", "/s/Film.original.mp4"},
		{"/s/New.mp4", "/s/Old.original.mp4", "/s/New.original.mp4"},
		{"/s/Film.mp4", "/s/Film.MP4", "/s/Film.original.MP4"},
	}
	for _, c := range cases {
		if got := keptName(c[0], c[1]); got != c[2] {
			t.Errorf("keptName(%q, %q) = %q, want %q", c[0], c[1], got, c[2])
		}
	}
}

// A video converted in the folder it was downloaded to keeps the file it
// arrived as beside the MP4. That file is the video's other form. It was
// found again at each scan as a new video, waited to settle, was listed
// for a moment, and was taken out again, every minute and a half.
func TestAnOriginalInADownloadFolderStaysWithItsMP4(t *testing.T) {
	needFFmpeg(t)
	root := t.TempDir()
	dir := filepath.Join(root, "Tales.From.The.Crypt.S01.DVDRip")
	avi := filepath.Join(dir, "Tales.From.The.Crypt.S01E01.DVDRip.avi")
	mp4 := filepath.Join(dir, "Tales.From.The.Crypt.S01E01.DVDRip.mp4")
	makeSample(t, avi, false)
	makeSample(t, mp4, false)
	hourAgo := time.Now().Add(-time.Hour)
	for _, path := range []string{avi, mp4} {
		if err := os.Chtimes(path, hourAgo, hourAgo); err != nil {
			t.Fatal(err)
		}
	}
	lib := New(root, "/Videos", "")
	lib.Shelf, lib.InPlace, lib.OnDemand = t.TempDir(), true, true
	// What the scans say is read too: the original must not be found anew.
	var said bytes.Buffer
	before := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(&said, nil)))
	t.Cleanup(func() { slog.SetDefault(before) })
	ctx := context.Background()
	for scan := 1; scan <= 3; scan++ {
		lib.scan(ctx)
		if strings.Contains(said.String(), filepath.Base(avi)) {
			t.Fatalf("scan %d took the original for a video of its own:\n%s", scan, said.String())
		}
		items := lib.Items()
		if len(items) != 1 || items[0].Path != lib.virtualOf(mp4) || !items[0].Original {
			t.Fatalf("after scan %d: %+v", scan, items)
		}
		if full, err := lib.TVSource(items[0].Path); err != nil || full != avi {
			t.Fatalf("after scan %d the TV gets %q, %v", scan, full, err)
		}
	}
}
