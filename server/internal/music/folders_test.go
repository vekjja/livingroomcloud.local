package music

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestYourFolderIsListedAndLeftAsItIs(t *testing.T) {
	root, data, drive := t.TempDir(), t.TempDir(), t.TempDir()
	ours := filepath.Join(drive, "Living Room Cloud", "Music")
	put(t, filepath.Join(drive, "Albums", "Low", "Sunflower.mp3"), tagged(t, map[string]string{"TIT2": "Sunflower"}, 0))
	put(t, filepath.Join(drive, "Albums", "Low", "IMG_0001.jpg"), []byte("a photo"))
	put(t, filepath.Join(drive, "$RECYCLE.BIN", "Gone.mp3"), tagged(t, map[string]string{"TIT2": "Gone"}, 0))
	put(t, filepath.Join(ours, "Moved.mp3"), tagged(t, map[string]string{"TIT2": "Moved"}, 0))
	l := opened(t, root, data)
	l.Drives = func() []string { return []string{ours} }
	l.Folders = func() []string { return []string{drive} }

	status := looked(l)
	if len(status.Songs) != 2 {
		t.Fatalf("songs = %+v", status.Songs)
	}
	byTitle(t, status.Songs, "Sunflower")
	// The drive's own music folder is gone through as that, so the song in
	// it is listed once and named from there.
	if moved := byTitle(t, status.Songs, "Moved"); moved.Path != filepath.Join(ours, "Moved.mp3") {
		t.Fatalf("moved = %+v", moved)
	}
	if counts := l.FolderCounts([]string{drive, ours}); counts[0] != 2 || counts[1] != 1 {
		t.Fatalf("counts = %v", counts)
	}

	// Deleting the last song of an album there leaves its folder.
	if n, err := l.Delete([]string{filepath.Join(drive, "Albums", "Low", "Sunflower.mp3")}); n != 1 || err != nil {
		t.Fatalf("deleted %d: %v", n, err)
	}
	if _, err := os.Stat(filepath.Join(drive, "Albums", "Low", "IMG_0001.jpg")); err != nil {
		t.Fatalf("the photo went with the song: %v", err)
	}
}

func TestABigFolderIsLookedAtLessOften(t *testing.T) {
	l := opened(t, t.TempDir(), t.TempDir())
	looked(l)
	l.mu.Lock()
	l.looked, l.took = time.Now().Add(-time.Minute), 30*time.Second
	l.mu.Unlock()
	l.Status()
	l.mu.Lock()
	again := l.looking
	l.mu.Unlock()
	l.Wait()
	if again {
		t.Fatal("a look that took 30 seconds was taken again a minute later")
	}
}
