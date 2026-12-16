package music

import (
	"context"
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

func TestSongsMoveToADriveWithAllThatIsKeptAboutThem(t *testing.T) {
	root, mount, data := t.TempDir(), t.TempDir(), t.TempDir()
	drive := filepath.Join(mount, "Living Room Cloud", "Music")
	album := filepath.Join(root, "Low", "Drums?")
	one, two := filepath.Join(album, "01 One.mp3"), filepath.Join(album, "02 Two.mp3")
	put(t, one, tagged(t, map[string]string{"TIT2": "One", "TPE1": "Low", "TALB": "Drums?"}, 0))
	put(t, two, tagged(t, map[string]string{"TIT2": "Two", "TPE1": "Low", "TALB": "Drums?"}, 0))
	put(t, filepath.Join(album, "01 One.lrc"), []byte("words"))
	put(t, filepath.Join(album, "cover.jpg"), []byte("picture"))
	put(t, filepath.Join(album, "rip.log"), []byte("log"))
	l := opened(t, root, data)
	l.Drives = func() []string {
		if exists(drive) {
			return []string{drive}
		}
		return nil
	}
	looked(l)
	for _, err := range []error{l.Like(one, true), l.NotePlayed(one), l.Rename([]string{one}, Edit{Title: "Number one"})} {
		if err != nil {
			t.Fatal(err)
		}
	}
	list, err := l.NewPlaylist("Quiet", []string{two, one})
	if err != nil {
		t.Fatal(err)
	}

	// One song takes its words, and a copy of the cover the other still has.
	ctx := context.Background()
	moved := int64(0)
	song, _ := l.Movable(one)
	size := song.Size
	if err := l.Move(ctx, []string{one}, mount, drive, func(n int64) { moved += n }); err != nil {
		t.Fatal(err)
	}
	there := filepath.Join(drive, "Low", "Drums")
	now := filepath.Join(there, "01 One.mp3")
	if moved != size || !exists(now) || !exists(filepath.Join(there, "01 One.lrc")) || !exists(filepath.Join(there, "cover.jpg")) || exists(filepath.Join(there, "rip.log")) {
		t.Fatalf("moved %d of %d", moved, size)
	}
	if exists(one) || !exists(two) || !exists(filepath.Join(album, "cover.jpg")) || exists(filepath.Join(album, "01 One.lrc")) {
		t.Fatal("what stays and what goes is not told apart")
	}
	check := func(when string, l *Library) {
		t.Helper()
		song := byTitle(t, looked(l).Songs, "Number one")
		kept := l.Kept()
		if song.Path != now || song.Was != one || !reflect.DeepEqual(kept.Liked, []string{now}) || kept.Recent[0].Path != now || kept.Playlists[0].ID != list.ID || kept.Playlists[0].Songs[1] != now {
			t.Errorf("%s: %+v, kept %+v", when, song, kept)
		}
		if l.Where(one) != now || l.Where(now) != "" || l.Where("/nowhere") != "" {
			t.Errorf("%s: it was at %q", when, l.Where(one))
		}
	}
	check("after the move", l)
	again := opened(t, root, data)
	again.Drives = l.Drives
	check("after a restart", again)

	if _, ok := l.Movable(now); ok {
		t.Error("a song on a drive can be moved to one")
	}
	if err := l.Move(ctx, []string{now}, mount, drive, nil); err == nil {
		t.Error("a song on a drive was moved to it")
	}

	// The last one takes what is left.
	if err := l.Move(ctx, []string{two}, mount, drive, nil); err != nil {
		// The cover is there already, and is the same.
		t.Fatal(err)
	}
	if exists(filepath.Join(root, "Low")) || !exists(root) || !exists(filepath.Join(there, "02 Two.mp3")) || !exists(filepath.Join(there, "rip.log")) {
		left, _ := os.ReadDir(root)
		t.Errorf("left on the device: %v", left)
	}
}
