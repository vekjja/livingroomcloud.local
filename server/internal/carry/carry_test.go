package carry

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func write(t *testing.T, path, text string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(text), 0o644); err != nil {
		t.Fatal(err)
	}
}

func text(path string) string {
	data, err := os.ReadFile(path)
	if err != nil {
		return ""
	}
	return string(data)
}

func TestFilesMoveTogether(t *testing.T) {
	from, drive := t.TempDir(), t.TempDir()
	film, poster := filepath.Join(from, "film.mkv"), filepath.Join(from, "film.jpg")
	write(t, film, "a film")
	write(t, poster, "a poster")
	at := time.Now().Add(-time.Hour).Truncate(time.Second)
	if err := os.Chtimes(film, at, at); err != nil {
		t.Fatal(err)
	}
	load, err := To(drive)
	if err != nil {
		t.Fatal(err)
	}
	var moved int64
	for _, one := range []string{film, poster} {
		if err := load.Copy(context.Background(), one, filepath.Join(drive, "Videos", "Film", filepath.Base(one)), func(n int64) { moved += n }); err != nil {
			t.Fatal(err)
		}
	}
	// Until they are placed there is nothing there by their names, and what
	// is there is in use.
	hidden := filepath.Join(drive, "Videos", "Film", ".film.mkv.moving")
	if text(filepath.Join(drive, "Videos", "Film", "film.mkv")) != "" || text(hidden) != "a film" || Leftover(hidden) || moved != 14 {
		t.Fatalf("while copying: hidden %q, leftover %v, moved %d", text(hidden), Leftover(hidden), moved)
	}
	if err := load.Place(); err != nil {
		t.Fatal(err)
	}
	if text(film) != "a film" {
		t.Fatal("the old file went before it was cleared")
	}
	if err := load.Clear(); err != nil {
		t.Fatal(err)
	}
	st, err := os.Stat(filepath.Join(drive, "Videos", "Film", "film.mkv"))
	if err != nil || !st.ModTime().Equal(at) || text(filepath.Join(drive, "Videos", "Film", "film.jpg")) != "a poster" || text(film)+text(poster) != "" {
		t.Fatalf("after the move: %v %v", st, err)
	}
	if !Leftover(hidden) || Leftover(filepath.Join(drive, "film.moving")) {
		t.Error("what is a leftover is not told apart")
	}
}

func TestAMoveThatFailsLeavesEverythingAsItWas(t *testing.T) {
	from, drive := t.TempDir(), t.TempDir()
	film := filepath.Join(from, "film.mkv")
	write(t, film, "a film")
	other := filepath.Join(drive, "Videos", "Other", "other.mkv")
	write(t, other, "another")
	to := filepath.Join(drive, "Videos", "Film", "film.mkv")
	begin := func() *Load {
		load, err := To(drive)
		if err != nil {
			t.Fatal(err)
		}
		return load
	}

	// Stopped.
	ctx, stop := context.WithCancel(context.Background())
	stop()
	load := begin()
	if err := load.Copy(ctx, film, to, nil); !errors.Is(err, context.Canceled) {
		t.Errorf("stopped: %v", err)
	}
	load.Drop()

	// Changed after it was copied.
	load = begin()
	if err := load.Copy(context.Background(), film, to, nil); err != nil {
		t.Fatal(err)
	}
	write(t, film, "a longer film")
	if err := load.Place(); !errors.Is(err, ErrChanged) {
		t.Errorf("changed: %v", err)
	}
	if _, err := os.Stat(filepath.Dir(to)); !os.IsNotExist(err) || text(film) != "a longer film" || text(other) != "another" {
		t.Errorf("after two moves that failed: %v", err)
	}

	// The name is taken by something else.
	write(t, to, "not that film")
	load = begin()
	if err := load.Copy(context.Background(), film, to, nil); !errors.Is(err, ErrTaken) {
		t.Errorf("taken: %v", err)
	}
	load.Drop()
	if text(to) != "not that film" {
		t.Error("the file that was there is gone")
	}

	// It is on another disk than the one the load is for, as when the drive
	// has been pulled out and its folder is a plain one.
	load = begin()
	load.disk++
	if err := load.Copy(context.Background(), film, filepath.Join(drive, "Elsewhere", "film.mkv"), nil); !errors.Is(err, ErrGone) {
		t.Errorf("unplugged: %v", err)
	}
	load.Drop()
	if _, err := os.Stat(filepath.Join(drive, "Elsewhere")); !os.IsNotExist(err) {
		t.Error("a folder was made where the drive was")
	}
}

func TestAMoveThatWasCutShortIsFinished(t *testing.T) {
	from, drive := t.TempDir(), t.TempDir()
	film, to := filepath.Join(from, "film.mkv"), filepath.Join(drive, "film.mkv")
	write(t, film, "a film")
	write(t, to, "a film")
	st, _ := os.Stat(film)
	if err := os.Chtimes(to, st.ModTime(), st.ModTime()); err != nil {
		t.Fatal(err)
	}
	load, _ := To(drive)
	if err := load.Copy(context.Background(), film, to, nil); err != nil {
		t.Fatal(err)
	}
	if err := load.Place(); err != nil {
		t.Fatal(err)
	}
	if err := load.Clear(); err != nil || text(film) != "" || text(to) != "a film" {
		t.Errorf("%v, old %q, new %q", err, text(film), text(to))
	}
}
