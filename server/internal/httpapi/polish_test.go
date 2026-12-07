package httpapi

import (
	"bytes"
	"compress/gzip"
	"encoding/json"
	"image"
	"image/jpeg"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
)

// The gzip writers behind the polled lists are kept and used again. One
// that carried anything over from the list before it would corrupt the
// next, and two polls at once must not share one.
func TestPolledListsAreCompressedEachOnItsOwn(t *testing.T) {
	list := func(n int) map[string]any {
		items := make([]string, n)
		for i := range items {
			items[i] = strings.Repeat("video ", 40) + string(rune('a'+i%26))
		}
		return map[string]any{"items": items, "n": n}
	}
	ask := func(n int, tag string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(http.MethodGet, "/api/videos", nil)
		r.Header.Set("Accept-Encoding", "gzip")
		if tag != "" {
			r.Header.Set("If-None-Match", tag)
		}
		w := httptest.NewRecorder()
		writePolledJSON(w, r, list(n))
		return w
	}
	check := func(n int) {
		w := ask(n, "")
		if w.Header().Get("Content-Encoding") != "gzip" {
			t.Errorf("list of %d was not compressed", n)
			return
		}
		zr, err := gzip.NewReader(w.Body)
		if err != nil {
			t.Errorf("list of %d: %v", n, err)
			return
		}
		plain, err := io.ReadAll(zr)
		want, _ := json.Marshal(list(n))
		if err != nil || !bytes.Equal(plain, want) {
			t.Errorf("list of %d came back as %d bytes, want %d (%v)", n, len(plain), len(want), err)
		}
	}
	// Long, short, long again: nothing of one may be left in the next.
	for _, n := range []int{200, 6, 90, 6, 200} {
		check(n)
	}
	var wg sync.WaitGroup
	for i := 0; i < 16; i++ {
		wg.Add(1)
		go func(n int) {
			defer wg.Done()
			for round := 0; round < 20; round++ {
				check(n)
			}
		}(10 + i*7)
	}
	wg.Wait()

	// A list the browser already holds is answered without a body.
	first := ask(50, "")
	if again := ask(50, first.Header().Get("ETag")); again.Code != http.StatusNotModified || again.Body.Len() != 0 {
		t.Fatalf("unchanged list = %d with %d bytes", again.Code, again.Body.Len())
	}
	// A short list is sent as it is.
	if small := ask(1, ""); small.Header().Get("Content-Encoding") != "" {
		t.Fatal("a short list was compressed")
	}
}

// Files under static/ carry a hash of their contents in their names, so a
// browser may keep them. The page that names them must still be asked for.
func TestDashboardFilesAreKeptByTheBrowser(t *testing.T) {
	s, base := testServer(t)
	for name, body := range map[string]string{
		"index.html":             "<html>Living Room Cloud</html>",
		"static/js/main.abc1.js": "console.log(1)",
		"favicon.ico":            "icon",
	} {
		full := filepath.Join(s.Dashboard, filepath.FromSlash(name))
		if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(full, []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	cache := func(path string) (int, string) {
		res, err := http.Get(base + path)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		return res.StatusCode, res.Header.Get("Cache-Control")
	}
	if code, got := cache("/static/js/main.abc1.js"); code != http.StatusOK || !strings.Contains(got, "immutable") {
		t.Errorf("a hashed file: %d %q", code, got)
	}
	if _, got := cache("/favicon.ico"); strings.Contains(got, "immutable") {
		t.Errorf("a file whose name does not change: %q", got)
	}
	for _, page := range []string{"/", "/player", "/static/js/gone.js"} {
		if code, got := cache(page); code != http.StatusOK || got != "no-cache" {
			t.Errorf("%s: %d %q, want the page and no-cache", page, code, got)
		}
	}
}

// A wallpaper that could not be saved used to be reported as saved.
func TestAWallpaperThatCannotBeSavedSaysSo(t *testing.T) {
	s, base := testServer(t)
	var picture bytes.Buffer
	if err := jpeg.Encode(&picture, image.NewRGBA(image.Rect(0, 0, 32, 18)), nil); err != nil {
		t.Fatal(err)
	}
	post := func() int {
		res, err := http.Post(base+"/api/tv/wallpaper", "image/jpeg", bytes.NewReader(picture.Bytes()))
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		return res.StatusCode
	}
	if code := post(); code != http.StatusOK {
		t.Fatalf("saving a wallpaper = %d", code)
	}
	// A folder where the wallpaper goes: the file cannot take its place.
	if err := os.Remove(s.TV.Wallpaper); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(s.TV.Wallpaper, "in the way"), 0o755); err != nil {
		t.Fatal(err)
	}
	if code := post(); code != http.StatusInternalServerError {
		t.Fatalf("a wallpaper that could not be saved = %d, want 500", code)
	}
}

// The log's length is counted as it is written. It has to roll over at the
// same size as when the file was measured before each line.
func TestLogRollsOverByCountingWhatItWrites(t *testing.T) {
	path := filepath.Join(t.TempDir(), "livingroom.log")
	if err := os.WriteFile(path, []byte(strings.Repeat("a", 30)), 0o644); err != nil {
		t.Fatal(err)
	}
	f, err := os.OpenFile(path, os.O_APPEND|os.O_WRONLY, 0o644)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	lf := &logFile{path: path, max: 100, f: f}
	line := []byte(strings.Repeat("b", 19) + "\n")
	size := func(p string) int64 {
		st, err := os.Stat(p)
		if err != nil {
			return -1
		}
		return st.Size()
	}
	// 30 bytes were there. Three lines make 90, and the fourth 110.
	for i := 0; i < 4; i++ {
		lf.rotateLocked()
		if _, err := lf.Write(line); err != nil {
			t.Fatal(err)
		}
	}
	if size(path) != 110 || size(path+".1") != -1 {
		t.Fatalf("before the limit: log %d, copy %d", size(path), size(path+".1"))
	}
	lf.rotateLocked()
	if size(path) != 0 || size(path+".1") != 110 {
		t.Fatalf("after the limit: log %d, copy %d", size(path), size(path+".1"))
	}
	if _, err := lf.Write(line); err != nil {
		t.Fatal(err)
	}
	lf.rotateLocked()
	if size(path) != 20 || size(path+".1") != 110 {
		t.Fatalf("the count did not start again: log %d, copy %d", size(path), size(path+".1"))
	}
}
