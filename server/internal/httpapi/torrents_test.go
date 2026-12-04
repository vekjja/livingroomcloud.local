package httpapi

import (
	"os"
	"path/filepath"
	"testing"
)

func TestDownloadDir(t *testing.T) {
	s, _ := testServer(t)
	disk, outside := onDisk(t, s)
	inside := filepath.Join(disk, "Downloads")
	if err := os.Mkdir(inside, 0o755); err != nil {
		t.Fatal(err)
	}
	file := filepath.Join(disk, "note.txt")
	if err := os.WriteFile(file, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}

	got, err := s.downloadDir(inside)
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
		"hidden":          filepath.Join(disk, ".cache"),
	} {
		if got, err := s.downloadDir(path); err == nil {
			t.Errorf("%s: accepted %q as %q", name, path, got)
		}
	}

	// A library is named by its short name or its real path, and a folder
	// in it is made when it is missing. Empty means the video library.
	videos := s.Files.Libraries[1].Path
	for in, want := range map[string]string{
		"":                             videos,
		"/Videos":                      videos,
		"/Videos/Shows":                filepath.Join(videos, "Shows"),
		filepath.Join(videos, "Films"): filepath.Join(videos, "Films"),
		"/music/New":                   filepath.Join(s.Files.Libraries[0].Path, "New"),
	} {
		got, err := s.downloadDir(in)
		if err != nil || got != want {
			t.Errorf("%q = %q %v, want %q", in, got, err, want)
			continue
		}
		if st, err := os.Stat(got); err != nil || !st.IsDir() {
			t.Errorf("%q was not made: %v", got, err)
		}
	}
}
