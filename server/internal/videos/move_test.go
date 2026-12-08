package videos

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"

	"livingroom.cloud/server/internal/carry"
)

// shelved is a library that keeps videos where they were downloaded, as the
// server sets it up, with the files that are named in its folder.
func shelved(t *testing.T, names ...string) (*Library, string, *drive, recordList) {
	t.Helper()
	root := t.TempDir()
	for _, name := range names {
		path := filepath.Join(root, filepath.FromSlash(name))
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(name), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	catalog := recordList{watch: map[string]int{}}
	lib := onDemandLibrary(t, root, t.TempDir(), catalog)
	lib.InPlace = true
	usb := newDrive(t)
	lib.Drives = usb.places
	for _, name := range names {
		if path := filepath.Join(root, filepath.FromSlash(name)); extensions[filepath.Ext(name)] {
			info, err := os.Stat(path)
			if err != nil {
				t.Fatal(err)
			}
			virtual := "/Videos/" + name
			lib.entries[virtual] = &entry{Item: Item{Path: virtual, Name: filepath.Base(name), Status: Ready, Size: info.Size()}, full: path, stamp: stampOf(info)}
		}
	}
	return lib, root, usb, catalog
}

func has(t *testing.T, dir string, want map[string]bool) {
	t.Helper()
	for name, there := range want {
		if _, err := os.Stat(filepath.Join(dir, filepath.FromSlash(name))); (err == nil) != there {
			t.Errorf("%s: there = %v, want %v", name, err == nil, there)
		}
	}
}

func TestAFilmMovesToADriveAndStaysTheSameFilm(t *testing.T) {
	lib, root, usb, catalog := shelved(t, "Film (2010)/Film (2010).mp4", "Film (2010)/Film (2010).jpg", "Film (2010)/Subs/English.srt", "Other.mp4")
	const path = "/Videos/Film (2010)/Film (2010).mp4"
	catalog.watch[path] = 77
	ctx := context.Background()
	_, size, err := lib.Movable(path)
	if err != nil {
		t.Fatal(err)
	}
	moved := int64(0)
	if err := lib.Move(ctx, path, filepath.Dir(usb.shelf), usb.shelf, func(n int64) { moved += n }); err != nil {
		t.Fatal(err)
	}
	if moved != size {
		t.Errorf("moved %d of %d", moved, size)
	}
	has(t, usb.shelf, map[string]bool{"Film (2010)/Film (2010).mp4": true, "Film (2010)/Film (2010).jpg": true, "Film (2010)/Subs/English.srt": true})
	has(t, root, map[string]bool{"Film (2010)": false, "Other.mp4": true})
	check := func(when string) {
		t.Helper()
		item := itemAt(t, lib, path)
		if source, err := lib.Source(path); err != nil || source != filepath.Join(usb.shelf, "Film (2010)", "Film (2010).mp4") || !item.OnDrive || item.Poster != "/Videos/Film (2010)/Film (2010).jpg" || item.Status != Ready {
			t.Errorf("%s: %+v from %s %v", when, item, source, err)
		}
		if at, _ := lib.Watch(ctx, path); at != 77 {
			t.Errorf("%s: it was watched to %d", when, at)
		}
	}
	check("after the move")
	// A drive that was in a Mac has one of these beside every file.
	if err := os.WriteFile(filepath.Join(usb.shelf, "Film (2010)", "._Film (2010).mp4"), []byte("a note"), 0o644); err != nil {
		t.Fatal(err)
	}
	lib.scan(ctx)
	check("after a scan")
	if items := lib.Items(); len(items) != 2 {
		t.Errorf("the library has %+v", items)
	}
	if itemAt(t, lib, "/Videos/Other.mp4").OnDrive {
		t.Error("what did not move is said to be on a drive")
	}
	if err := lib.Move(ctx, path, filepath.Dir(usb.shelf), usb.shelf, nil); !errors.Is(err, errOnDrive) {
		t.Errorf("moving it again: %v", err)
	}
}

func TestAnEpisodeMovesWithoutTheOthers(t *testing.T) {
	lib, root, usb, catalog := shelved(t, "Show/S1/What If?.s01e01.mkv", "Show/S1/What If?.s01e01.en.srt", "Show/S1/What If?.s01e02.mkv", "Show/S1/What If?.s01e02.en.srt", "Show/S1/info.nfo")
	const path = "/Videos/Show/S1/What If?.s01e01.mkv"
	catalog.watch[path] = 12
	ctx := context.Background()
	if err := lib.Move(ctx, path, filepath.Dir(usb.shelf), usb.shelf, nil); err != nil {
		t.Fatal(err)
	}
	// A question mark is more than most drives take.
	has(t, usb.shelf, map[string]bool{"Show/S1/What If.s01e01.mkv": true, "Show/S1/What If.s01e01.en.srt": true, "Show/S1/info.nfo": false})
	has(t, root, map[string]bool{"Show/S1/What If?.s01e01.mkv": false, "Show/S1/What If?.s01e01.en.srt": false, "Show/S1/What If?.s01e02.mkv": true, "Show/S1/What If?.s01e02.en.srt": true, "Show/S1/info.nfo": true})
	if at, _ := lib.Watch(ctx, "/Videos/Show/S1/What If.s01e01.mkv"); at != 12 {
		t.Errorf("under its new name it was watched to %d", at)
	}
	// The last one takes the rest with it.
	if err := lib.Move(ctx, "/Videos/Show/S1/What If?.s01e02.mkv", filepath.Dir(usb.shelf), usb.shelf, nil); err != nil {
		t.Fatal(err)
	}
	has(t, usb.shelf, map[string]bool{"Show/S1/What If.s01e02.mkv": true, "Show/S1/info.nfo": true})
	has(t, root, map[string]bool{"Show": false})
}

func TestWhatIsBusyDoesNotMove(t *testing.T) {
	lib, root, usb, _ := shelved(t, "Film/Film.mkv")
	const path = "/Videos/Film/Film.mkv"
	ctx := context.Background()
	move := func() error { return lib.Move(ctx, path, filepath.Dir(usb.shelf), usb.shelf, nil) }
	lib.entries[path].Status = Converting
	if err := move(); !errors.Is(err, errMoveBusy) {
		t.Errorf("while converting: %v", err)
	}
	lib.entries[path].Status = Ready
	// It is deleted, or asked to be converted, while it is being copied.
	for name, during := range map[string]func(int64){
		"converted": func(int64) { lib.entries[path].asked = true },
		"deleted":   func(int64) { delete(lib.entries, path) },
	} {
		e := lib.entries[path]
		if err := lib.Move(ctx, path, filepath.Dir(usb.shelf), usb.shelf, func(n int64) { lib.mu.Lock(); during(n); lib.mu.Unlock() }); err == nil {
			t.Errorf("%s meanwhile: it moved", name)
		}
		e.asked = false
		lib.entries[path] = e
	}
	has(t, root, map[string]bool{"Film/Film.mkv": true})
	has(t, usb.shelf, map[string]bool{"Film": false})
	if err := lib.Move(ctx, "/Videos/None.mkv", filepath.Dir(usb.shelf), usb.shelf, nil); !errors.Is(err, errMoveGone) {
		t.Errorf("what is not there: %v", err)
	}
	// Something else has its place on the drive.
	if err := os.MkdirAll(filepath.Join(usb.shelf, "Film"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(usb.shelf, "Film", "Film.mkv"), []byte("another"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := move(); !errors.Is(err, carry.ErrTaken) {
		t.Errorf("with its name taken: %v", err)
	}
	has(t, root, map[string]bool{"Film/Film.mkv": true})
}
