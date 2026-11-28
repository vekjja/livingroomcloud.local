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
		Videos:    fsys.Library{Name: "Videos", Path: "/old/Videos", Aliases: []string{"videos"}},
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
	if got.Videos.Path != "/library/Videos" || got.Videos.Name != "Videos" {
		t.Fatalf("videos should win over movies, got %#v", got.Videos)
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
	if got.Videos.Path != movies || got.Videos.Name != "Videos" {
		t.Fatalf("videos = %#v", got.Videos)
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
