package httpapi

import (
	"os"
	"path/filepath"
	"testing"

	"livingroom.cloud/server/internal/config"
	"livingroom.cloud/server/internal/fsys"
)

func TestApplyHostOverridesPaths(t *testing.T) {
	base := Layout{
		Data:      "/data",
		Dashboard: "/dash",
		Music:     fsys.Library{Name: "Music", Path: "/old/Music", Aliases: []string{"music"}},
		Movies:    fsys.Library{Name: "Movies", Path: "/old/Movies", Aliases: []string{"movies"}},
	}
	got := ApplyHost(base, config.Host{
		Music:     "/library/Music",
		Videos:    "/library/Videos",
		Movies:    "/library/Films",
		Dashboard: "/library/Dashboard",
		Data:      "/library/data",
		Log:       "/library/livingroom.log",
	})
	if got.Music.Path != "/library/Music" || got.Music.Name != "Music" {
		t.Fatalf("music = %#v", got.Music)
	}
	if got.Movies.Path != "/library/Videos" || got.Movies.Name != "Videos" {
		t.Fatalf("videos should win over movies, got %#v", got.Movies)
	}
	if got.Dashboard != "/library/Dashboard" || got.Data != "/library/data" || got.Log != "/library/livingroom.log" {
		t.Fatalf("layout = %#v", got)
	}
}

func TestMovieLibrarySkipsEmptyVideos(t *testing.T) {
	dir := t.TempDir()
	videos := filepath.Join(dir, "Videos")
	movies := filepath.Join(dir, "Movies")
	if err := os.Mkdir(videos, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(movies, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(movies, "clip.mp4"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	got := ApplyHost(Layout{}, config.Host{Videos: videos, Movies: movies})
	if got.Movies.Path != movies || got.Movies.Name != "Movies" {
		t.Fatalf("movies = %#v", got.Movies)
	}
}

func TestListenAddrPrecedence(t *testing.T) {
	t.Setenv("LIVINGROOM_ADDR", ":9090")
	if got := ListenAddr("", ""); got != ":9090" {
		t.Fatalf("env addr %s", got)
	}
	if got := ListenAddr("", ":80"); got != ":80" {
		t.Fatalf("config addr %s", got)
	}
	if got := ListenAddr("8081", ":80"); got != ":8081" {
		t.Fatalf("flag addr %s", got)
	}
}
