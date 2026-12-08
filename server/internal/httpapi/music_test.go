package httpapi

import (
	"bytes"
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"testing"
	"time"

	"livingroom.cloud/server/internal/music"
)

func postJSONTo(t *testing.T, url string, body any) *http.Response {
	t.Helper()
	sent, _ := json.Marshal(body)
	res, err := http.Post(url, "application/json", bytes.NewReader(sent))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { res.Body.Close() })
	return res
}

func TestMusicIsListedLikedAndPutOnPlaylists(t *testing.T) {
	dir := t.TempDir()
	song := filepath.Join(dir, "media", "Music", "Low", "Low - Sunflower.mp3")
	if err := os.MkdirAll(filepath.Dir(song), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(song, append([]byte{0xFF, 0xFB, 0x90, 0x00}, make([]byte, 16000)...), 0o644); err != nil {
		t.Fatal(err)
	}
	s, url := testServerIn(t, dir, "data")

	// The first answer may come before the folder was looked at.
	var status music.Status
	var res *http.Response
	for deadline := time.Now().Add(5 * time.Second); len(status.Songs) == 0 && time.Now().Before(deadline); {
		res = getJSON(t, url+"/api/music", &status)
		s.Music.Wait()
	}
	if len(status.Songs) != 1 || status.Songs[0].Title != "Sunflower" || status.Songs[0].Artist != "Low" || status.Songs[0].Path != song {
		t.Fatalf("songs = %+v", status.Songs)
	}

	// The same list is not sent twice.
	req, _ := http.NewRequest(http.MethodGet, url+"/api/music", nil)
	req.Header.Set("If-None-Match", res.Header.Get("ETag"))
	again, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	again.Body.Close()
	if again.StatusCode != http.StatusNotModified {
		t.Errorf("an unchanged list answered %d", again.StatusCode)
	}

	if res := postJSONTo(t, url+"/api/music/like", map[string]any{"path": song, "liked": true}); res.StatusCode != http.StatusOK {
		t.Fatalf("like answered %d", res.StatusCode)
	}
	if res := postJSONTo(t, url+"/api/music/like", map[string]any{"path": "/nowhere.mp3", "liked": true}); res.StatusCode != http.StatusConflict {
		t.Errorf("liking a song that is not there answered %d", res.StatusCode)
	}
	var made struct {
		Playlist music.Playlist `json:"playlist"`
	}
	res = postJSONTo(t, url+"/api/music/playlists", map[string]any{"name": "Quiet", "songs": []string{song}})
	if err := json.NewDecoder(res.Body).Decode(&made); err != nil || made.Playlist.ID == "" {
		t.Fatalf("playlist = %+v, %v", made, err)
	}
	var kept music.Kept
	getJSON(t, url+"/api/music/kept", &kept)
	if len(kept.Liked) != 1 || len(kept.Playlists) != 1 || len(kept.Playlists[0].Songs) != 1 {
		t.Errorf("kept = %+v", kept)
	}
	if res := getJSON(t, url+"/api/music/cover?id=nothing", nil); res.StatusCode != http.StatusNotFound {
		t.Errorf("a cover that is not there answered %d", res.StatusCode)
	}
}
