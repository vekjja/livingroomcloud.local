package httpapi

import (
	"bytes"
	"compress/gzip"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"livingroom.cloud/server/internal/videos"
)

// videoServer lists a shelf of ready clips. There is no database, so the
// list carries no resume positions and nothing outside the test is touched.
func videoServer(t *testing.T, clips int) (*Server, []string) {
	t.Helper()
	shelf := t.TempDir()
	for i := 0; i < clips; i++ {
		name := fmt.Sprintf("Clip %02d (2020)", i)
		if err := os.WriteFile(filepath.Join(shelf, name+".mp4"), bytes.Repeat([]byte("picture "), 4096), 0o644); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(shelf, name+".jpg"), []byte("poster"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	lib := videos.New(t.TempDir(), "/Videos", filepath.Join(t.TempDir(), "converted"))
	lib.Shelf = shelf
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		defer close(done)
		lib.Run(ctx)
	}()
	t.Cleanup(func() {
		cancel()
		<-done
	})
	deadline := time.Now().Add(5 * time.Second)
	for len(lib.Items()) < clips {
		if time.Now().After(deadline) {
			t.Fatalf("listed %d of %d clips", len(lib.Items()), clips)
		}
		time.Sleep(10 * time.Millisecond)
	}
	var paths []string
	for _, item := range lib.Items() {
		paths = append(paths, item.Path)
	}
	return &Server{Videos: lib}, paths
}

func TestAVideoDeletedInFilesLeavesTheLibraryAtOnce(t *testing.T) {
	s, paths := videoServer(t, 2)
	full, err := s.Videos.Source(paths[0])
	if err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(full); err != nil {
		t.Fatal(err)
	}
	// The next scan is half a minute away. Files says what it changed.
	s.filesChanged()
	deadline := time.Now().Add(2 * time.Second)
	for len(s.Videos.Items()) != 1 {
		if time.Now().After(deadline) {
			t.Fatalf("still listed %d videos after the file was deleted", len(s.Videos.Items()))
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func listVideosWith(s *Server, header map[string]string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodGet, "/api/videos", nil)
	for key, value := range header {
		req.Header.Set(key, value)
	}
	rec := httptest.NewRecorder()
	s.listVideos(rec, req)
	return rec
}

func TestUnchangedVideoListIsNotSentAgain(t *testing.T) {
	s, paths := videoServer(t, 12)

	first := listVideosWith(s, nil)
	tag := first.Header().Get("ETag")
	if first.Code != http.StatusOK || tag == "" {
		t.Fatalf("status %d tag %q", first.Code, tag)
	}
	var body struct {
		Items []struct {
			Path string `json:"path"`
		} `json:"items"`
	}
	if err := json.Unmarshal(first.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if len(body.Items) != len(paths) {
		t.Fatalf("items = %d", len(body.Items))
	}
	for i, item := range body.Items {
		if item.Path != paths[i] {
			t.Fatalf("item %d = %s, want %s", i, item.Path, paths[i])
		}
	}

	// The same library must produce the same bytes, or every poll looks new.
	for round := 0; round < 10; round++ {
		again := listVideosWith(s, map[string]string{"If-None-Match": tag})
		if again.Code != http.StatusNotModified || again.Body.Len() != 0 {
			t.Fatalf("round %d: status %d with %d bytes", round, again.Code, again.Body.Len())
		}
	}
	if stale := listVideosWith(s, map[string]string{"If-None-Match": `W/"an-older-list"`}); stale.Code != http.StatusOK || stale.Body.Len() == 0 {
		t.Fatalf("stale tag: status %d with %d bytes", stale.Code, stale.Body.Len())
	}

	packed := listVideosWith(s, map[string]string{"Accept-Encoding": "gzip, deflate"})
	if packed.Header().Get("Content-Encoding") != "gzip" || packed.Header().Get("ETag") != tag {
		t.Fatalf("encoding %q tag %q", packed.Header().Get("Content-Encoding"), packed.Header().Get("ETag"))
	}
	if packed.Body.Len() >= first.Body.Len() {
		t.Fatalf("compressed %d bytes, plain %d", packed.Body.Len(), first.Body.Len())
	}
	zr, err := gzip.NewReader(packed.Body)
	if err != nil {
		t.Fatal(err)
	}
	plain, err := io.ReadAll(zr)
	if err != nil || !bytes.Equal(plain, first.Body.Bytes()) {
		t.Fatalf("compressed list differs from the plain one: %v", err)
	}
}

func TestVideoStreamAnswersRangesAndValidators(t *testing.T) {
	s, paths := videoServer(t, 1)
	ts := httptest.NewServer(http.HandlerFunc(s.streamVideo))
	t.Cleanup(ts.Close)
	target := ts.URL + "/api/videos/stream?" + url.Values{"path": {paths[0]}}.Encode()
	const size = 8 * 4096

	get := func(header map[string]string) (*http.Response, []byte) {
		t.Helper()
		req, _ := http.NewRequest(http.MethodGet, target, nil)
		for key, value := range header {
			req.Header.Set(key, value)
		}
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		data, _ := io.ReadAll(res.Body)
		return res, data
	}

	part, data := get(map[string]string{"Range": "bytes=100-199"})
	tag := part.Header.Get("ETag")
	if part.StatusCode != http.StatusPartialContent || len(data) != 100 {
		t.Fatalf("range: status %d, %d bytes", part.StatusCode, len(data))
	}
	if part.Header.Get("Content-Range") != fmt.Sprintf("bytes 100-199/%d", size) || part.Header.Get("Accept-Ranges") != "bytes" {
		t.Fatalf("range headers = %v", part.Header)
	}
	if !strings.HasPrefix(tag, `"`) || part.Header.Get("Content-Type") != "video/mp4" {
		t.Fatalf("tag %q type %q", tag, part.Header.Get("Content-Type"))
	}

	// A browser continuing a download it already holds part of.
	if same, data := get(map[string]string{"Range": "bytes=200-299", "If-Range": tag}); same.StatusCode != http.StatusPartialContent || len(data) != 100 {
		t.Fatalf("matching If-Range: status %d, %d bytes", same.StatusCode, len(data))
	}
	// The file changed since then, so the whole of the new one is sent.
	if changed, data := get(map[string]string{"Range": "bytes=200-299", "If-Range": `"an-older-file"`}); changed.StatusCode != http.StatusOK || len(data) != size {
		t.Fatalf("stale If-Range: status %d, %d bytes", changed.StatusCode, len(data))
	}
	if cached, data := get(map[string]string{"If-None-Match": tag}); cached.StatusCode != http.StatusNotModified || len(data) != 0 {
		t.Fatalf("If-None-Match: status %d, %d bytes", cached.StatusCode, len(data))
	}
}

func TestStampedPosterIsKeptByTheBrowser(t *testing.T) {
	s, paths := videoServer(t, 1)
	poster := strings.TrimSuffix(paths[0], ".mp4") + ".jpg"
	ask := func(query url.Values) string {
		t.Helper()
		rec := httptest.NewRecorder()
		s.videoPoster(rec, httptest.NewRequest(http.MethodGet, "/api/videos/poster?"+query.Encode(), nil))
		if rec.Code != http.StatusOK || rec.Body.String() != "poster" {
			t.Fatalf("poster: status %d body %q", rec.Code, rec.Body.String())
		}
		return rec.Header().Get("Cache-Control")
	}
	if got := ask(url.Values{"path": {poster}, "v": {"1796055906123"}}); !strings.Contains(got, "immutable") || !strings.Contains(got, "max-age=31536000") {
		t.Fatalf("stamped poster cache = %q", got)
	}
	if got := ask(url.Values{"path": {poster}}); got != "no-cache" {
		t.Fatalf("plain poster cache = %q", got)
	}
}

func TestAccessLogRecordsTheRangeAndBytesSent(t *testing.T) {
	s, paths := videoServer(t, 1)
	var lines bytes.Buffer
	before := slog.Default()
	slog.SetDefault(slog.New(slog.NewJSONHandler(&lines, &slog.HandlerOptions{Level: slog.LevelDebug})))
	t.Cleanup(func() { slog.SetDefault(before) })

	ts := httptest.NewServer(s.accessLog(http.HandlerFunc(s.streamVideo)))
	t.Cleanup(ts.Close)
	req, _ := http.NewRequest(http.MethodGet, ts.URL+"/api/videos/stream?"+url.Values{"path": {paths[0]}}.Encode(), nil)
	req.Header.Set("Range", "bytes=1000-5095")
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	data, _ := io.ReadAll(res.Body)
	res.Body.Close()
	if len(data) != 4096 {
		t.Fatalf("read %d bytes", len(data))
	}
	ts.Close()

	var found map[string]any
	for _, line := range strings.Split(lines.String(), "\n") {
		var rec map[string]any
		if json.Unmarshal([]byte(line), &rec) == nil && rec["msg"] == "🌐 request" {
			found = rec
		}
	}
	if found == nil {
		t.Fatalf("no access line:\n%s", lines.String())
	}
	if found["range"] != "bytes=1000-5095" || found["bytes"] != float64(4096) || found["status"] != float64(http.StatusPartialContent) {
		t.Fatalf("access line = %#v", found)
	}
}

func TestAVideoWithCopiesIsAsFarAsTheOneWatchedLast(t *testing.T) {
	seconds := func(n int) *int { return &n }
	items := []videos.Item{
		{Path: "/a/Heat.mp4", Resume: seconds(0), Copies: []videos.Copy{{Path: "/b/Heat.mkv"}}},
		{Path: "/b/Heat.mkv", CopyOf: "/a/Heat.mp4", Resume: seconds(1200), WatchedAt: 500},
		{Path: "/a/Ronin.mp4", Resume: seconds(60), WatchedAt: 900, Copies: []videos.Copy{{Path: "/b/Ronin.mkv"}}},
		{Path: "/b/Ronin.mkv", CopyOf: "/a/Ronin.mp4", Resume: seconds(0), WatchedAt: 100, Watched: true},
	}
	carryWatched(items)
	if got := items[0]; *got.Resume != 1200 || got.WatchedAt != 500 {
		t.Errorf("the copy that is listed is at %d, watched %d", *got.Resume, got.WatchedAt)
	}
	if got := items[2]; *got.Resume != 60 || got.Watched {
		t.Errorf("an older mark on a spare copy won: %+v", got)
	}
}
