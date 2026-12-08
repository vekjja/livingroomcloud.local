package httpapi

import (
	"bytes"
	"image"
	"image/jpeg"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"livingroom.cloud/server/internal/tv"
)

func TestADeviceWithoutATV(t *testing.T) {
	s, base := testServer(t)

	var status struct {
		Available bool   `json:"available"`
		Kind      string `json:"kind"`
	}
	if res := getJSON(t, base+"/api/tv", &status); res.StatusCode != http.StatusOK {
		t.Fatalf("GET /api/tv = %d", res.StatusCode)
	}
	if status.Available || status.Kind != "" {
		t.Fatalf("status = %+v, want no TV", status)
	}

	res, body := send(t, http.MethodPost, base+"/api/tv/play", "", `{"kind":"music","paths":["/Music/a.mp3"]}`)
	if res.StatusCode != http.StatusServiceUnavailable || body["error"] != string(tv.ErrUnavailable) {
		t.Fatalf("play without a TV = %d %v", res.StatusCode, body)
	}
	res, _ = send(t, http.MethodPost, base+"/api/tv/control", "", `{"action":"pause"}`)
	if res.StatusCode != http.StatusServiceUnavailable {
		t.Fatalf("pause without a TV = %d", res.StatusCode)
	}

	// The logo is ready for the day a screen is plugged in.
	if info, err := os.Stat(filepath.Join(s.Data, "tv", "splash.jpg")); err != nil || info.Size() == 0 {
		t.Fatalf("the TV logo was not written: %v", err)
	}
}

func TestOnlyMediaGoesToTheTV(t *testing.T) {
	s, _ := testServer(t)
	music := s.Files.Libraries[0].Path
	for _, name := range []string{"song.mp3", "list.m3u", "film.mkv"} {
		if err := os.WriteFile(filepath.Join(music, name), []byte("x"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.Mkdir(filepath.Join(music, "album.mp3"), 0o755); err != nil {
		t.Fatal(err)
	}

	full, err := s.tvFile(tv.KindMusic, "/Music/song.mp3")
	if err != nil || full != filepath.Join(music, "song.mp3") {
		t.Fatalf("a song: %q, %v", full, err)
	}
	if _, err := s.tvFile(tv.KindVideo, "/Music/film.mkv"); err != nil {
		t.Fatalf("a video file outside the video library: %v", err)
	}
	refused := []struct{ kind, path string }{
		{tv.KindMusic, "/Music/list.m3u"},
		{tv.KindMusic, "/Music/film.mkv"},
		{tv.KindVideo, "/Music/song.mp3"},
		{tv.KindMusic, "/Music/album.mp3"},
		{tv.KindMusic, "/etc/hosts.mp3"},
		{"picture", "/Music/song.mp3"},
	}
	for _, tc := range refused {
		if full, err := s.tvFile(tc.kind, tc.path); err == nil {
			t.Errorf("%s %s went to the TV as %s", tc.kind, tc.path, full)
		}
	}
}

func TestTheTVWallpaper(t *testing.T) {
	s, base := testServer(t)
	stamp := func() int64 {
		t.Helper()
		var status struct {
			Wallpaper int64 `json:"wallpaper"`
		}
		getJSON(t, base+"/api/tv", &status)
		return status.Wallpaper
	}
	picture := func() []byte {
		t.Helper()
		res, err := http.Get(base + "/api/tv/wallpaper")
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		if res.StatusCode != http.StatusOK {
			t.Fatalf("GET /api/tv/wallpaper = %d", res.StatusCode)
		}
		data, _ := io.ReadAll(res.Body)
		return data
	}
	post := func(path string, body []byte) int {
		t.Helper()
		res, err := http.Post(base+path, "image/jpeg", bytes.NewReader(body))
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		return res.StatusCode
	}
	photo := func(width, height int) []byte {
		t.Helper()
		var out bytes.Buffer
		if err := jpeg.Encode(&out, image.NewRGBA(image.Rect(0, 0, width, height)), nil); err != nil {
			t.Fatal(err)
		}
		return out.Bytes()
	}

	// A new device shows the logo.
	logo := picture()
	if stamp() != 0 || len(logo) == 0 {
		t.Fatalf("a new device: wallpaper %d, logo of %d bytes", stamp(), len(logo))
	}

	// A browser may keep a picture that was chosen. It has to ask for the
	// logo again, which an update can change under the same address.
	kept := func(query string) bool {
		t.Helper()
		res, err := http.Get(base + "/api/tv/wallpaper" + query)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		return strings.Contains(res.Header.Get("Cache-Control"), "immutable")
	}
	if kept("") || kept("?v=0") || !kept("?v=1765160000") {
		t.Fatalf("kept by the browser: logo %v, logo as 0 %v, a chosen picture %v", kept(""), kept("?v=0"), kept("?v=1765160000"))
	}

	chosen := photo(64, 36)
	if code := post("/api/tv/wallpaper", chosen); code != http.StatusOK {
		t.Fatalf("setting a wallpaper = %d", code)
	}
	if stamp() == 0 || !bytes.Equal(picture(), chosen) {
		t.Fatal("the wallpaper that was set is not the one served")
	}

	// What is not a picture a TV can show is refused, and changes nothing.
	for name, body := range map[string][]byte{
		"a text file":     []byte("not a picture"),
		"nothing":         nil,
		"a huge picture":  photo(maxWallpaperSide+1, 8),
		"too many bytes":  bytes.Repeat([]byte{0xff}, maxWallpaperBytes+1),
		"a cut-off photo": chosen[:20],
	} {
		if code := post("/api/tv/wallpaper", body); code == http.StatusOK {
			t.Errorf("%s was accepted as a wallpaper", name)
		}
	}
	if !bytes.Equal(picture(), chosen) {
		t.Fatal("a refused picture replaced the wallpaper")
	}
	if _, err := os.Stat(s.TV.Wallpaper + ".new"); err == nil {
		t.Fatal("a half-written wallpaper was left behind")
	}

	// Back to the logo, and once more for a device that already shows it.
	for range 2 {
		if code := post("/api/tv/wallpaper/reset", nil); code != http.StatusOK {
			t.Fatalf("removing the wallpaper = %d", code)
		}
	}
	if stamp() != 0 || !bytes.Equal(picture(), logo) {
		t.Fatal("the logo did not come back")
	}
}

func TestVideoTypes(t *testing.T) {
	cases := map[string]string{
		"/v/Film.mkv": "video/x-matroska", "/v/Film.MKV": "video/x-matroska", "/v/Film.webm": "video/webm",
		"/v/Film.mp4": "video/mp4", "/v/Film.m4v": "video/mp4", "/v/Film.mov": "video/quicktime",
	}
	for file, want := range cases {
		if got := videoType(file); got != want {
			t.Errorf("videoType(%q) = %q, want %q", file, got, want)
		}
	}
}
