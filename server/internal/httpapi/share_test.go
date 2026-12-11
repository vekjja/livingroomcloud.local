package httpapi

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"livingroom.cloud/server/internal/remote"
)

// sharer is a server with two films and a song, whose links are under
// https://den.test.
type sharer struct {
	t     *testing.T
	s     *Server
	base  string
	films []string
	song  string
}

func newSharer(t *testing.T) *sharer {
	t.Helper()
	dir := t.TempDir()
	song := filepath.Join(dir, "media", "Music", "Low", "Low - Sunflower.mp3")
	for file, body := range map[string][]byte{
		song: append([]byte{0xFF, 0xFB, 0x90, 0x00}, make([]byte, 16000)...),
		filepath.Join(dir, "Dashboard", "share.html"):    []byte("<html lang=\"en\"><head><title>Living Room Cloud</title></head></html>"),
		filepath.Join(dir, "Dashboard", "index.html"):    []byte("the dashboard"),
		filepath.Join(dir, "Dashboard", "static/app.js"): []byte("the script"),
	} {
		if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(file, body, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	s, base := testServerIn(t, dir, "data")
	films, paths := videoServer(t, 2)
	s.Videos = films.Videos
	s.Videos.Moved = s.Shares.Moved
	s.shareBase = func(context.Context) (string, string) { return "https://den.test", "" }
	for deadline := time.Now().Add(5 * time.Second); len(s.Music.Status().Songs) == 0 && time.Now().Before(deadline); {
		s.Music.Wait()
	}
	return &sharer{t: t, s: s, base: base, films: paths, song: song}
}

// ask sends a request, as somebody at home or, with a role, through the relay.
func (h *sharer) ask(role, method, path string, body any) *httptest.ResponseRecorder {
	h.t.Helper()
	sent, _ := json.Marshal(body)
	if body == nil {
		sent = nil
	}
	req := httptest.NewRequest(method, path, strings.NewReader(string(sent)))
	handler := h.s.Handler()
	switch role {
	case "":
	case "visitor":
		req.Header.Set("X-Livingroom-Remote-Share", "1")
		req.Header.Set("X-Livingroom-Remote-Role", "viewer")
		req.Header.Set("X-Forwarded-Proto", "https")
		req.Host = "den.test"
		handler = remote.Tunneled(handler)
	default:
		req.Header.Set("X-Livingroom-Remote-Role", role)
		handler = remote.Tunneled(handler)
	}
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)
	return rec
}

func (h *sharer) make(body map[string]any) shareView {
	h.t.Helper()
	rec := h.ask("", http.MethodPost, "/api/shares", body)
	var view shareView
	if err := json.NewDecoder(rec.Body).Decode(&view); err != nil || rec.Code != http.StatusOK {
		h.t.Fatalf("making a link: %d %v", rec.Code, err)
	}
	return view
}

func (h *sharer) film(more map[string]any) shareView {
	body := map[string]any{"kind": "video", "path": h.films[0], "days": 7}
	for name, value := range more {
		body[name] = value
	}
	return h.make(body)
}

func tokenOf(view shareView) string { return view.URL[strings.LastIndex(view.URL, "/")+1:] }

type opened struct {
	Pass, Error, Kind, Title string
	Wait                     int
	Video                    struct{ Name string }
	Song                     struct{ Album string }
}

func (h *sharer) open(body map[string]any) (opened, int) {
	h.t.Helper()
	rec := h.ask("visitor", http.MethodPost, "/s/api/open", body)
	var out opened
	_ = json.NewDecoder(rec.Body).Decode(&out)
	return out, rec.Code
}

func TestOnlyAnAdminMakesLinks(t *testing.T) {
	h := newSharer(t)
	film := map[string]any{"kind": "video", "path": h.films[0]}
	for _, role := range []string{"viewer", "visitor"} {
		for _, path := range []string{"/api/shares", "/api/shares/remove"} {
			if rec := h.ask(role, http.MethodPost, path, film); rec.Code == http.StatusOK {
				t.Errorf("a %s at %s: %d", role, path, rec.Code)
			}
		}
		if rec := h.ask(role, http.MethodGet, "/api/shares", nil); rec.Code == http.StatusOK {
			t.Errorf("a %s sees the links", role)
		}
	}
	if rec := h.ask("admin", http.MethodPost, "/api/shares", film); rec.Code != http.StatusOK {
		t.Errorf("an admin from outside: %d", rec.Code)
	}

	for name, body := range map[string]map[string]any{
		"a file that is no video":       {"kind": "video", "path": "/etc/passwd"},
		"the settings":                  {"kind": "song", "path": filepath.Join(h.s.Data, "config.json")},
		"nothing":                       {},
		"something else":                {"kind": "folder", "path": h.films[0]},
		"a film as a song":              {"kind": "song", "path": h.films[0]},
		"a password that is too short":  {"kind": "video", "path": h.films[0], "password": "abc"},
		"a link that lasts for decades": {"kind": "video", "path": h.films[0], "days": 10000},
	} {
		if rec := h.ask("", http.MethodPost, "/api/shares", body); rec.Code == http.StatusOK {
			t.Errorf("%s was shared", name)
		}
	}

	// There has to be a way in.
	for _, reason := range []string{"off", "unlinked", "offline"} {
		h.s.shareBase = func(context.Context) (string, string) { return "", reason }
		rec := h.ask("", http.MethodPost, "/api/shares", film)
		var out struct{ Error, Reason string }
		_ = json.NewDecoder(rec.Body).Decode(&out)
		if rec.Code != http.StatusConflict || out.Reason != reason || out.Error == "" {
			t.Errorf("while %s: %d %+v", reason, rec.Code, out)
		}
	}
}

func TestAVisitorWatchesWhatTheLinkIsFor(t *testing.T) {
	h := newSharer(t)
	view := h.film(nil)
	if !strings.HasPrefix(view.URL, "https://den.test/s/") || view.Title != "Clip 00" || view.Subtitle != "2020" || view.Ends == 0 || view.Password {
		t.Fatalf("the link is %+v", view)
	}
	token := tokenOf(view)

	// The page says what it is, for the preview in a message.
	rec := h.ask("visitor", http.MethodGet, "/s/"+token, nil)
	page := rec.Body.String()
	for _, part := range []string{"<title>Clip 00</title>", `content="Clip 00 · 2020"`, `content="https://den.test/s/` + token + `/picture"`} {
		if !strings.Contains(page, part) {
			t.Errorf("the page has no %s: %s", part, page)
		}
	}
	if rec.Code != http.StatusOK || rec.Header().Get("Cache-Control") != "no-store" {
		t.Errorf("the page: %d %v", rec.Code, rec.Header())
	}
	if rec := h.ask("visitor", http.MethodGet, "/s/"+token+"/picture", nil); rec.Body.String() != "poster" {
		t.Errorf("the preview: %d %q", rec.Code, rec.Body)
	}

	got, code := h.open(map[string]any{"token": token})
	if code != http.StatusOK || got.Pass == "" || got.Kind != "video" || got.Title != "Clip 00" || got.Video.Name != "Clip 00 (2020).mp4" {
		t.Fatalf("opening it: %d %+v", code, got)
	}
	pass := "?pass=" + url.QueryEscape(got.Pass)
	whole := strings.Repeat("picture ", 4096)
	// Whatever path is asked for, it is this film that is sent.
	for _, more := range []string{"", "&path=" + url.QueryEscape(h.films[1]), "&path=/etc/passwd&path=" + url.QueryEscape(h.song)} {
		rec := h.ask("visitor", http.MethodGet, "/s/api/stream"+pass+more, nil)
		if rec.Code != http.StatusOK || rec.Body.String() != whole {
			t.Errorf("watching with %q: %d, %d bytes", more, rec.Code, rec.Body.Len())
		}
	}
	if rec := h.ask("visitor", http.MethodGet, "/s/api/picture"+pass, nil); rec.Body.String() != "poster" {
		t.Errorf("the poster: %d %q", rec.Code, rec.Body)
	}
	for _, path := range []string{"/s/api/stream", "/s/api/stream?pass=x", "/s/api/tracks", "/s/api/picture?pass="} {
		if rec := h.ask("visitor", http.MethodGet, path, nil); rec.Code != http.StatusGone {
			t.Errorf("%s: %d, want 410", path, rec.Code)
		}
	}
	// A pass is no token for the dashboard's own addresses.
	for _, path := range []string{"/", "/api/config", "/api/ping", "/api/videos", "/api/shares", "/api/videos/stream", "/s", "/s/../api/config", "/static/../index.html"} {
		if rec := h.ask("visitor", http.MethodGet, path+pass, nil); rec.Code == http.StatusOK {
			t.Errorf("a visitor got %s: %d", path, rec.Code)
		}
	}
	if rec := h.ask("visitor", http.MethodGet, "/static/app.js", nil); rec.Body.String() != "the script" {
		t.Errorf("the page's script: %d", rec.Code)
	}

	// Removed, it opens nothing more.
	if rec := h.ask("", http.MethodPost, "/api/shares/remove", map[string]any{"id": view.ID}); rec.Code != http.StatusOK {
		t.Fatalf("removing it: %d", rec.Code)
	}
	if rec := h.ask("visitor", http.MethodGet, "/s/api/stream"+pass, nil); rec.Code != http.StatusGone {
		t.Errorf("watching after it was removed: %d", rec.Code)
	}
	if page := h.ask("visitor", http.MethodGet, "/s/"+token, nil).Body.String(); strings.Contains(page, "Clip") {
		t.Errorf("the page still says what it was: %s", page)
	}
}

func TestAVisitorListensToASong(t *testing.T) {
	h := newSharer(t)
	view := h.make(map[string]any{"kind": "song", "path": h.song})
	if view.Title != "Sunflower" || view.Subtitle != "Low" || view.Ends != 0 {
		t.Fatalf("the link is %+v", view)
	}
	got, _ := h.open(map[string]any{"token": tokenOf(view)})
	rec := h.ask("visitor", http.MethodGet, "/s/api/stream?pass="+got.Pass, nil)
	if got.Kind != "song" || rec.Code != http.StatusOK || rec.Body.Len() != 16004 {
		t.Fatalf("listening: %+v, %d, %d bytes", got, rec.Code, rec.Body.Len())
	}
	// A song has none of what a film has.
	if rec := h.ask("visitor", http.MethodGet, "/s/api/tracks?pass="+got.Pass, nil); rec.Code != http.StatusNotFound {
		t.Errorf("a song's subtitles: %d", rec.Code)
	}
}

func TestALinkWithAPasswordSaysNothingWithoutIt(t *testing.T) {
	h := newSharer(t)
	view := h.film(map[string]any{"password": "popcorn"})
	token := tokenOf(view)
	if !view.Password {
		t.Fatal("the link has no password")
	}
	if page := h.ask("visitor", http.MethodGet, "/s/"+token, nil).Body.String(); strings.Contains(page, "Clip") || !strings.Contains(page, "<html data-locked lang") {
		t.Errorf("the page says what it is, or not that it is locked: %s", page)
	}
	if rec := h.ask("visitor", http.MethodGet, "/s/"+token+"/picture", nil); rec.Code != http.StatusNotFound {
		t.Errorf("the preview: %d", rec.Code)
	}
	if got, code := h.open(map[string]any{"token": token}); code != http.StatusForbidden || got.Error != "password" || got.Title != "" {
		t.Errorf("without it: %d %+v", code, got)
	}
	if got, code := h.open(map[string]any{"token": token, "password": "peanuts"}); code != http.StatusForbidden || got.Error != "wrong" {
		t.Errorf("with a wrong one: %d %+v", code, got)
	}
	got, code := h.open(map[string]any{"token": token, "password": "popcorn"})
	if code != http.StatusOK || got.Pass == "" {
		t.Fatalf("with the right one: %d %+v", code, got)
	}
	if again, code := h.open(map[string]any{"token": token, "pass": got.Pass}); code != http.StatusOK || again.Pass != got.Pass {
		t.Errorf("loading the page again: %d", code)
	}
	var last opened
	for i := 0; i < 8; i++ {
		last, code = h.open(map[string]any{"token": token, "password": fmt.Sprint("guess", i)})
	}
	if code != http.StatusTooManyRequests || last.Error != "locked" || last.Wait < 1 {
		t.Errorf("after eight guesses: %d %+v", code, last)
	}
	// Nothing about it in the list is the password.
	if list := h.ask("", http.MethodGet, "/api/shares", nil).Body.String(); strings.Contains(list, "popcorn") || strings.Contains(list, "pbkdf2") {
		t.Errorf("the list has it: %s", list)
	}
}

func TestALinkThatPlaysOnceIsWhoeverStartsIt(t *testing.T) {
	h := newSharer(t)
	token := tokenOf(h.film(map[string]any{"once": true}))
	// A preview, and opening the page, do not use it.
	h.ask("visitor", http.MethodGet, "/s/"+token, nil)
	h.ask("visitor", http.MethodGet, "/s/"+token+"/picture", nil)
	late, _ := h.open(map[string]any{"token": token})
	first, _ := h.open(map[string]any{"token": token})
	stream := func(pass string) int {
		return h.ask("visitor", http.MethodGet, "/s/api/stream?pass="+pass, nil).Code
	}
	if code := stream(first.Pass); code != http.StatusOK {
		t.Fatalf("starting it: %d", code)
	}
	if code := stream(late.Pass); code != http.StatusGone {
		t.Errorf("somebody who came second: %d", code)
	}
	if _, code := h.open(map[string]any{"token": token}); code != http.StatusGone {
		t.Errorf("somebody who came third: %d", code)
	}
	if code := stream(first.Pass); code != http.StatusOK {
		t.Errorf("seeking in it: %d", code)
	}
	h.ask("visitor", http.MethodPost, "/s/api/ended", map[string]any{"pass": first.Pass})
	if code := stream(first.Pass); code != http.StatusGone {
		t.Errorf("after the end: %d", code)
	}
}

func TestALinkFollowsAFilmThatIsRenamed(t *testing.T) {
	h := newSharer(t)
	token := tokenOf(h.film(nil))
	if _, err := h.s.Videos.Rename(t.Context(), h.films[0], "A Better Name", 2021); err != nil {
		t.Fatal(err)
	}
	got, code := h.open(map[string]any{"token": token})
	if code != http.StatusOK || got.Title != "A Better Name" {
		t.Fatalf("opening it: %d %+v", code, got)
	}
	// Deleted, it opens nothing, and the list says so.
	if err := h.s.Videos.Delete(t.Context(), "/Videos/"+got.Video.Name); err != nil {
		t.Logf("deleting: %v", err)
		for _, item := range h.s.Videos.Items() {
			if item.Title == "A Better Name" {
				if err := h.s.Videos.Delete(t.Context(), item.Path); err != nil {
					t.Fatal(err)
				}
			}
		}
	}
	if _, code := h.open(map[string]any{"token": token}); code != http.StatusGone {
		t.Errorf("a film that was deleted: %d", code)
	}
	var list struct{ Links []shareView }
	_ = json.NewDecoder(h.ask("", http.MethodGet, "/api/shares", nil).Body).Decode(&list)
	if len(list.Links) != 1 || !list.Links[0].Missing {
		t.Errorf("the list: %+v", list)
	}
}

// A film that is on its way to a visitor stops when its link is removed.
func TestRemovingALinkCutsTheFilmOff(t *testing.T) {
	h := newSharer(t)
	full, err := h.s.Videos.Source(h.films[0])
	if err != nil {
		t.Fatal(err)
	}
	const size = 256 << 20
	if err := os.Truncate(full, size); err != nil {
		t.Fatal(err)
	}
	view := h.film(nil)
	got, _ := h.open(map[string]any{"token": tokenOf(view)})
	res, err := http.Get(h.base + "/s/api/stream?pass=" + got.Pass)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	if _, err := io.CopyN(io.Discard, res.Body, 1<<20); err != nil {
		t.Fatal(err)
	}
	h.s.Shares.Remove(view.ID)
	rest, _ := io.Copy(io.Discard, res.Body)
	if rest > size/2 {
		t.Fatalf("%d more bytes came after the link was removed", rest)
	}
}

func TestWhatALinkIsForIsNotInTheLog(t *testing.T) {
	for path, want := range map[string]bool{"/s/api/stream": true, "/s/abcdefghijklmnopqrstuv": false, "/s/abcdefghijklmnopqrstuv/picture": false} {
		if got := logHTTP(httptest.NewRequest(http.MethodGet, path, nil)); got != want {
			t.Errorf("%s in the log: %v", path, got)
		}
	}
	u, _ := url.Parse("/s/api/stream?pass=secret&t=5")
	if got := logQuery(u); strings.Contains(got, "secret") {
		t.Errorf("the log says %q", got)
	}
}
