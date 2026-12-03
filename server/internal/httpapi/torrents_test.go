package httpapi

import (
	"os"
	"path/filepath"
	"testing"

	"livingroom.cloud/server/internal/fsys"
)

func TestDiskDownloadDir(t *testing.T) {
	s, _ := testServer(t)
	disk := t.TempDir()
	outside := t.TempDir()
	inside := filepath.Join(disk, "Downloads")
	if err := os.Mkdir(inside, 0o755); err != nil {
		t.Fatal(err)
	}
	file := filepath.Join(disk, "note.txt")
	if err := os.WriteFile(file, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	s.Files.SetVolumes([]fsys.Volume{{Name: "Home", Path: disk, Home: true}})

	got, err := s.diskDownloadDir(inside)
	if err != nil || got != inside {
		t.Fatalf("folder on the disk: got %q, %v", got, err)
	}
	left, err := os.ReadDir(inside)
	if err != nil || len(left) != 0 {
		t.Fatalf("the write check left files behind: %v, %v", left, err)
	}
	for name, path := range map[string]string{
		"off the disk":    outside,
		"climbs out":      filepath.Join(disk, "..", filepath.Base(outside)),
		"a file":          file,
		"missing":         filepath.Join(disk, "nope"),
		"the list itself": "/",
		"empty":           "",
	} {
		if got, err := s.diskDownloadDir(path); err == nil {
			t.Errorf("%s: accepted %q as %q", name, path, got)
		}
	}
}
