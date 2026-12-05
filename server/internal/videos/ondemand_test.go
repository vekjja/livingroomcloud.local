package videos

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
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
	if _, err := lib.Source(mkv); !errors.Is(err, ErrNotReady) {
		t.Fatalf("the file while it is queued: %v", err)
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
