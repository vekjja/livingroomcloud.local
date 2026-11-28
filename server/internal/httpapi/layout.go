package httpapi

import (
	"os"
	"path/filepath"
	"strings"

	"livingroom.cloud/server/internal/config"
	"livingroom.cloud/server/internal/fsys"
)

// Layout is where this host keeps its dashboard, settings, and libraries.
type Layout struct {
	Data      string
	Dashboard string
	Log       string
	Music     fsys.Library
	Movies    fsys.Library
}

// DefaultLayout follows the host home directory.
// On the Pi that is /home/livingroomcloud, with Music and Videos.
// On a development machine it is the current user, with Music and Movies
// unless a Videos folder is already there.
func DefaultLayout() Layout {
	home := homeDir()
	musicPath := envOr("LIVINGROOM_MUSIC", filepath.Join(home, "Music"))
	moviePath := movieDir(home)
	return Layout{
		Data:      envOr("LIVINGROOM_DATA", filepath.Join(home, ".livingroom")),
		Dashboard: dashboardDir(home),
		Music: fsys.Library{
			Name:    filepath.Base(musicPath),
			Path:    musicPath,
			Aliases: []string{"music"},
		},
		Movies: fsys.Library{
			Name:    filepath.Base(moviePath),
			Path:    moviePath,
			Aliases: []string{"movies", "videos", "movie"},
		},
	}
}

// ApplyHost replaces layout fields that the config file sets.
func ApplyHost(layout Layout, host config.Host) Layout {
	if host.Music != "" {
		layout.Music = libraryAt(host.Music, []string{"music"})
	}
	if movies := movieLibraryPath(host); movies != "" {
		layout.Movies = libraryAt(movies, []string{"movies", "videos", "movie"})
	}
	if host.Dashboard != "" {
		layout.Dashboard = host.Dashboard
	}
	if host.Data != "" {
		layout.Data = host.Data
	}
	if host.Log != "" {
		layout.Log = host.Log
	}
	return layout
}

// movieLibraryPath picks the movie folder. videos is the usual choice, but an
// empty videos directory must not hide a movies directory that has files.
func movieLibraryPath(host config.Host) string {
	videos := strings.TrimSpace(host.Videos)
	movies := strings.TrimSpace(host.Movies)
	switch {
	case videos != "" && movies != "":
		if dirHasEntries(videos) || !dirHasEntries(movies) {
			return videos
		}
		return movies
	case videos != "":
		return videos
	default:
		return movies
	}
}

func dirHasEntries(path string) bool {
	entries, err := os.ReadDir(path)
	if err != nil {
		return false
	}
	for _, entry := range entries {
		if !strings.HasPrefix(entry.Name(), ".") {
			return true
		}
	}
	return false
}

func libraryAt(path string, aliases []string) fsys.Library {
	return fsys.Library{
		Name:    filepath.Base(path),
		Path:    path,
		Aliases: aliases,
	}
}

// ListenAddr chooses the listen address.
// A command flag wins, then the config file, then LIVINGROOM_ADDR.
// The Pi defaults to port 80. Local development defaults to 8080.
func ListenAddr(flagAddr, configAddr string) string {
	if v := strings.TrimSpace(flagAddr); v != "" {
		return normalizeAddr(v)
	}
	if v := strings.TrimSpace(configAddr); v != "" {
		return normalizeAddr(v)
	}
	if v := strings.TrimSpace(os.Getenv("LIVINGROOM_ADDR")); v != "" {
		return normalizeAddr(v)
	}
	if filepath.Clean(homeDir()) == "/home/livingroomcloud" {
		return ":80"
	}
	return ":8080"
}

func normalizeAddr(addr string) string {
	if addr != "" && strings.Trim(addr, "0123456789") == "" {
		return ":" + addr
	}
	return addr
}

func homeDir() string {
	if v := os.Getenv("LIVINGROOM_HOME"); v != "" {
		return v
	}
	if st, err := os.Stat("/home/livingroomcloud"); err == nil && st.IsDir() {
		return "/home/livingroomcloud"
	}
	home, err := os.UserHomeDir()
	if err != nil || home == "" {
		return "."
	}
	return home
}

func movieDir(home string) string {
	if v := os.Getenv("LIVINGROOM_VIDEOS"); v != "" {
		return v
	}
	if v := os.Getenv("LIVINGROOM_MOVIES"); v != "" {
		return v
	}
	videos := filepath.Join(home, "Videos")
	movies := filepath.Join(home, "Movies")
	if isDir(videos) {
		return videos
	}
	if isDir(movies) {
		return movies
	}
	if filepath.Clean(home) == "/home/livingroomcloud" {
		return videos
	}
	return movies
}

func dashboardDir(home string) string {
	if v := os.Getenv("LIVINGROOM_DASHBOARD"); v != "" {
		return v
	}
	hostDash := filepath.Join(home, "Dashboard")
	if hasIndex(hostDash) || filepath.Clean(home) == "/home/livingroomcloud" {
		return hostDash
	}
	for _, candidate := range []string{"build", filepath.Join("..", "build")} {
		if hasIndex(candidate) {
			abs, err := filepath.Abs(candidate)
			if err == nil {
				return abs
			}
			return candidate
		}
	}
	return ""
}

func hasIndex(dir string) bool {
	_, err := os.Stat(filepath.Join(dir, "index.html"))
	return err == nil
}

func isDir(path string) bool {
	st, err := os.Stat(path)
	return err == nil && st.IsDir()
}

func envOr(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

func (l Layout) libraries() []fsys.Library {
	return []fsys.Library{l.Music, l.Movies}
}

func (l Layout) musicVirtual() string {
	if l.Music.Name == "" {
		return "/Music"
	}
	return "/" + l.Music.Name
}

func (l Layout) movieVirtual() string {
	if l.Movies.Name == "" {
		return "/Videos"
	}
	return "/" + l.Movies.Name
}
