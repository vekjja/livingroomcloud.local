package httpapi

import (
	"os"
	"path/filepath"
	"strings"

	"livingroom.cloud/server/internal/config"
	"livingroom.cloud/server/internal/fsys"
	"livingroom.cloud/server/internal/system"
	"livingroom.cloud/server/internal/tv"
	"livingroom.cloud/server/internal/update"
)

// Layout is where this host keeps its dashboard, settings, and libraries.
type Layout struct {
	Data      string
	Dashboard string
	Log       string
	Database  string
	// TMDBToken is for asking The Movie Database about videos. Without one
	// they keep the names of their files.
	TMDBToken string
	// MusicLookup asks the iTunes Search API for the albums and covers
	// the songs do not say themselves.
	MusicLookup bool
	// Suggestions asks The Movie Database and Deezer what is like the things
	// that were watched and played.
	Suggestions  bool
	QbitURL      string
	QbitUser     string
	QbitPassword string
	// UpdateRepo is the GitHub repository releases come from. Empty turns
	// update checks off.
	UpdateRepo  string
	UpdateToken string
	// UpdateAPI replaces the GitHub API address. Empty is api.github.com.
	UpdateAPI string
	// Relay is the relay used for remote access. Empty is the public one.
	Relay string
	// TVSocket is the control socket of the mpv that owns the screen. A
	// device with no such player has no TV.
	TVSocket string
	Music    fsys.Library
	Videos   fsys.Library
}

// DefaultLayout follows the host home directory.
// On the Pi that is /home/livingroomcloud, with Music and Videos.
// On a development machine it is the current user. The video library is
// always called Videos, even when the folder on disk is still named Movies.
func DefaultLayout() Layout {
	home := homeDir()
	musicPath := envOr("LIVINGROOM_MUSIC", filepath.Join(home, "Music"))
	videoPath := videoDir(home)
	return Layout{
		Data:        envOr("LIVINGROOM_DATA", filepath.Join(home, ".livingroom")),
		Dashboard:   dashboardDir(home),
		UpdateRepo:  envOr("LIVINGROOM_UPDATE_REPO", update.DefaultRepo),
		UpdateAPI:   os.Getenv("LIVINGROOM_UPDATE_API"),
		Relay:       os.Getenv("LIVINGROOM_RELAY"),
		TVSocket:    envOr("LIVINGROOM_TV_SOCKET", tv.DefaultSocket),
		MusicLookup: true,
		Suggestions: true,
		Music: fsys.Library{
			Name:    "Music",
			Path:    musicPath,
			Aliases: []string{"music"},
		},
		Videos: videoLibrary(videoPath),
	}
}

// ApplyHost replaces layout fields that the config file sets.
func ApplyHost(layout Layout, host config.Host) Layout {
	if host.Music != "" {
		layout.Music = libraryAt(host.Music, []string{"music"})
	}
	if videos := videoLibraryPath(host); videos != "" {
		layout.Videos = videoLibrary(videos)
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
	if host.Database != "" {
		layout.Database = host.Database
	}
	if host.TMDBToken != "" {
		layout.TMDBToken = host.TMDBToken
	}
	if host.MusicLookup != nil {
		layout.MusicLookup = *host.MusicLookup
	}
	if host.Suggestions != nil {
		layout.Suggestions = *host.Suggestions
	}
	if host.QbitURL != "" {
		layout.QbitURL = host.QbitURL
	}
	if host.QbitUser != "" {
		layout.QbitUser = host.QbitUser
	}
	if host.QbitPassword != "" {
		layout.QbitPassword = host.QbitPassword
	}
	if host.UpdateRepo != "" {
		layout.UpdateRepo = host.UpdateRepo
	}
	if host.UpdateToken != "" {
		layout.UpdateToken = host.UpdateToken
	}
	if host.RelayURL != "" {
		layout.Relay = host.RelayURL
	}
	if host.TVSocket != "" {
		layout.TVSocket = host.TVSocket
	}
	return layout
}

// videoLibraryPath picks the video folder. videos is the usual choice, but an
// empty videos directory must not hide a movies directory that has files.
func videoLibraryPath(host config.Host) string {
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

func videoLibrary(path string) fsys.Library {
	return fsys.Library{
		Name:    "Videos",
		Path:    path,
		Aliases: []string{"videos", "movies", "movie"},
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

func homeDir() string { return system.Home() }

func videoDir(home string) string {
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
	return []fsys.Library{l.Music, l.Videos}
}

func (l Layout) musicVirtual() string {
	if l.Music.Name == "" {
		return "/Music"
	}
	return "/" + l.Music.Name
}

func (l Layout) videoVirtual() string {
	if l.Videos.Name == "" {
		return "/Videos"
	}
	return "/" + l.Videos.Name
}
