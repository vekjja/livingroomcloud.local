package httpapi

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"livingroom.cloud/server/internal/carry"
	"livingroom.cloud/server/internal/system"
)

func untilMoved(t *testing.T, s *Server) moveStatus {
	t.Helper()
	for end := time.Now().Add(5 * time.Second); time.Now().Before(end); time.Sleep(5 * time.Millisecond) {
		if now := s.moves.now(); !now.Moving {
			return now
		}
	}
	t.Fatalf("still moving: %+v", s.moves.now())
	return moveStatus{}
}

func TestSongsAreMovedToADrive(t *testing.T) {
	dir := t.TempDir()
	song := filepath.Join(dir, "media", "Music", "Low", "Low - Sunflower.mp3")
	if err := os.MkdirAll(filepath.Dir(song), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(song, []byte("a song"), 0o644); err != nil {
		t.Fatal(err)
	}
	s, base := testServerIn(t, dir, "data")
	mount, unplug := plugIn(t, s)
	plain := s.Disks
	free := uint64(900)
	s.Disks = func() []system.Disk {
		disks := plain()
		for i := range disks {
			disks[i].Free = free
		}
		return disks
	}
	s.refreshDisks()
	s.Music.Status()
	s.Music.Wait()

	ask := func(kind, drive string, paths ...string) (int, string) {
		t.Helper()
		res := postJSONTo(t, base+"/api/moves", map[string]any{"kind": kind, "drive": drive, "paths": paths})
		body, _ := io.ReadAll(res.Body)
		return res.StatusCode, string(body)
	}
	if code, body := ask("music", mount, song); code != http.StatusConflict || !strings.Contains(body, "no room") {
		t.Errorf("a full drive: %d %s", code, body)
	}
	free = 10 << 30
	for name, c := range map[string]struct {
		kind, drive, path string
		code              int
	}{
		"no drive":               {"music", "", song, http.StatusConflict},
		"a folder of the device": {"music", dir, song, http.StatusConflict},
		"another kind":           {"files", mount, song, http.StatusBadRequest},
		"no such song":           {"music", mount, filepath.Join(dir, "data", "config.json"), http.StatusConflict},
		"no such video":          {"videos", mount, "/Videos/None.mkv", http.StatusConflict},
	} {
		if code, body := ask(c.kind, c.drive, c.path); code != c.code {
			t.Errorf("%s: %d %s", name, code, body)
		}
	}

	if code, body := ask("music", mount, song, song); code != http.StatusAccepted {
		t.Fatalf("moving: %d %s", code, body)
	}
	if done := untilMoved(t, s); done.Done != 1 || done.Count != 1 || done.Moved != done.Size || done.Drive != "My Passport" || len(done.Problems) != 0 || done.Ended == 0 {
		t.Errorf("done = %+v", done)
	}
	now := filepath.Join(mount, driveFolder, driveMusic, "Low", "Low - Sunflower.mp3")
	if data, _ := os.ReadFile(now); string(data) != "a song" {
		t.Errorf("on the drive: %q", data)
	}
	// Whoever is listening to it hears the rest.
	res, err := http.Get(base + "/api/stream?path=" + url.QueryEscape(song))
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	if data, _ := io.ReadAll(res.Body); string(data) != "a song" {
		t.Errorf("by its old path: %d %q", res.StatusCode, data)
	}

	unplug()
	if code, body := ask("music", mount, song); code != http.StatusConflict || !strings.Contains(body, "plugged in") {
		t.Errorf("without the drive: %d %s", code, body)
	}
}

func TestWhatIsInLineToMove(t *testing.T) {
	var m mover
	drive, other := system.Disk{Name: "One", Mount: "/media/One"}, system.Disk{Name: "Two", Mount: "/media/Two"}
	did := []string{}
	thing := func(title string, drive system.Disk, err error) move {
		return move{title: title, count: 1, size: 10, drive: drive, act: func(_ context.Context, copied func(int64)) error {
			did = append(did, title)
			copied(99)
			return err
		}}
	}
	wait := func() moveStatus {
		t.Helper()
		for end := time.Now().Add(5 * time.Second); m.now().Moving && time.Now().Before(end); time.Sleep(time.Millisecond) {
		}
		return m.now()
	}
	// One that does not work is passed over. A full drive is not tried again.
	m.add(context.Background(), []move{
		thing("a", drive, carry.ErrTaken), thing("b", drive, nil), thing("c", drive, carry.ErrFull), thing("d", drive, nil), thing("e", other, errors.New("secret words")),
	})
	got := wait()
	if strings.Join(did, "") != "abce" || got.Done != 1 || got.Count != 5 || got.Size != 50 {
		t.Errorf("did %v: %+v", did, got)
	}
	if want := []string{"a: " + string(carry.ErrTaken), string(carry.ErrFull), "e: It could not be copied"}; strings.Join(got.Problems, "|") != strings.Join(want, "|") {
		t.Errorf("problems = %q", got.Problems)
	}

	// Stopped, the rest stays where it is.
	began := make(chan bool)
	m.add(context.Background(), []move{
		{title: "long", count: 1, size: 10, drive: drive, act: func(ctx context.Context, _ func(int64)) error {
			close(began)
			<-ctx.Done()
			return ctx.Err()
		}},
		thing("never", drive, nil),
	})
	<-began
	if n := m.promised("/media/One/"); n != 20 {
		t.Errorf("%d is promised", n)
	}
	m.halt()
	if got := wait(); !got.Stopped || got.Done != 0 || got.Count != 2 || len(got.Problems) != 0 || did[len(did)-1] == "never" {
		t.Errorf("stopped: %+v", got)
	}
}
