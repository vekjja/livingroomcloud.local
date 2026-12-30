// Package httpapi is the dashboard's HTTP API.
package httpapi

import (
	"bytes"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"mime"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"

	"livingroom.cloud/server/internal/auth"
	"livingroom.cloud/server/internal/cast"
	"livingroom.cloud/server/internal/config"
	"livingroom.cloud/server/internal/fsys"
	"livingroom.cloud/server/internal/music"
	"livingroom.cloud/server/internal/remote"
	"livingroom.cloud/server/internal/share"
	"livingroom.cloud/server/internal/suggest"
	"livingroom.cloud/server/internal/system"
	"livingroom.cloud/server/internal/terminal"
	"livingroom.cloud/server/internal/tmdb"
	"livingroom.cloud/server/internal/torrents"
	"livingroom.cloud/server/internal/tv"
	"livingroom.cloud/server/internal/update"
	"livingroom.cloud/server/internal/videos"
)

func init() {
	_ = mime.AddExtensionType(".mkv", "video/x-matroska")
	_ = mime.AddExtensionType(".m4a", "audio/mp4")
	_ = mime.AddExtensionType(".flac", "audio/flac")
	_ = mime.AddExtensionType(".aac", "audio/aac")
	_ = mime.AddExtensionType(".opus", "audio/ogg")
	_ = mime.AddExtensionType(".webm", "video/webm")
	_ = mime.AddExtensionType(".mp4", "video/mp4")
	_ = mime.AddExtensionType(".m4v", "video/mp4")
	_ = mime.AddExtensionType(".mov", "video/quicktime")
	_ = mime.AddExtensionType(".mp3", "audio/mpeg")
}

// Server is the local Living Room Cloud process.
type Server struct {
	Config *config.Store
	Auth   *auth.Service
	Files  *fsys.Roots
	// Data is the server's own folder: settings, converted videos, the log.
	Data   string
	Host   *system.Host
	Videos *videos.Library
	// Music is the catalog of the music folder, with its playlists.
	Music *music.Library
	// Suggest finds what to watch and to play next. It is nil on a device
	// that is set not to.
	Suggest  *suggest.Finder
	Torrents *torrents.Client
	Updates  *update.Manager
	// Remote keeps the connection that makes the dashboard reachable from
	// outside the network, when the owner has turned that on.
	Remote *remote.Client
	// Shares is the links that open one video or song to somebody without
	// an account.
	Shares *share.Book
	// shareBase is the address links are under, or why there can be none.
	// Tests replace it.
	shareBase func(ctx context.Context) (base, reason string)
	// TV plays on the screen plugged into the device, when there is one.
	TV *tv.Player
	// Cast plays on the devices of the home network that take a film or a
	// song: a Chromecast, or a TV or speaker that speaks DLNA.
	Cast *cast.Hub
	// Addr is the address the server listens on, which says the port a
	// cast device fetches from.
	Addr string
	// Terminals are the shells open in the dashboard's terminal.
	Terminals *terminal.Manager
	// TerminalGate asks for the terminal's own password, when it has one.
	TerminalGate *auth.Gate
	// terminalCheck is how often a terminal's connection is checked.
	terminalCheck time.Duration
	LogFile       string
	Dashboard     string
	// Reboot restarts the machine. Tests replace it.
	Reboot func(ctx context.Context) error
	// PowerOff shuts the machine down. Tests replace it.
	PowerOff func(ctx context.Context) error
	// NameMachine gives the machine a host name. Tests replace it.
	NameMachine func(ctx context.Context, label string) error
	// Disks finds the disks the file browser may open. Tests replace it.
	Disks func() []system.Disk
	// USBPower says whether the board is short of power for USB drives.
	// Tests replace it.
	USBPower func() system.USBPower

	// moves is what is being moved to a USB drive.
	moves mover

	// writableAt is the drives that could be written to.
	writableMu sync.Mutex
	writableAt map[string]bool

	// life ends when the server stops.
	life        context.Context
	stop        context.CancelFunc
	stopped     chan struct{}
	restart     chan struct{}
	restartOnce sync.Once
}

// New prepares storage, config, and logging from layout.
func New(layout Layout) (*Server, error) {
	dataAbs, err := filepath.Abs(layout.Data)
	if err != nil {
		return nil, err
	}
	if err := os.MkdirAll(dataAbs, 0o755); err != nil {
		return nil, err
	}
	// The settings, with the sign-in password, are in the data folder. The
	// file browser never goes there, wherever the folder is.
	roots := &fsys.Roots{Libraries: absLibraries(layout.libraries()), Secret: []string{dataAbs}}
	if err := roots.Prepare(); err != nil {
		return nil, err
	}
	store, err := config.Open(filepath.Join(dataAbs, "config.json"), layout.musicVirtual(), layout.videoVirtual())
	if err != nil {
		return nil, err
	}
	logFile := layout.Log
	if logFile == "" {
		logFile = filepath.Join(dataAbs, "livingroom.log")
	}
	if abs, err := filepath.Abs(logFile); err == nil {
		logFile = abs
	}
	if err := openLog(logFile); err != nil {
		return nil, err
	}
	dash := layout.Dashboard
	if dash != "" {
		if abs, err := filepath.Abs(dash); err == nil {
			dash = abs
		}
	}
	videoRoot := layout.Videos.Path
	if abs, err := filepath.Abs(videoRoot); err == nil {
		videoRoot = abs
	}
	musicRoot := layout.Music.Path
	if abs, err := filepath.Abs(musicRoot); err == nil {
		musicRoot = abs
	}
	titles := tmdb.New(layout.TMDBToken)
	if titles == nil {
		slog.Info("🎨 there is no token for The Movie Database, so new videos get no posters or plots", "setting", "tmdbToken")
	}
	ctx, stop := context.WithCancel(context.Background())
	s := &Server{
		Config:      store,
		Files:       roots,
		Data:        dataAbs,
		Host:        &system.Host{},
		Videos:      newVideoLibrary(videoRoot, layout.videoVirtual(), dataAbs, layout.Database, titles),
		Music:       music.Open(musicRoot, filepath.Join(dataAbs, "music")),
		Torrents:    torrents.New(layout.QbitURL, layout.QbitUser, layout.QbitPassword),
		Terminals:   terminal.NewManager(),
		LogFile:     logFile,
		Dashboard:   dash,
		Reboot:      rebootHost,
		PowerOff:    powerOffHost,
		NameMachine: nameMachine,
		Disks:       func() []system.Disk { return system.Discover(system.Home()) },
		USBPower:    system.ReadUSBPower,
		life:        ctx,
		stop:        stop,
		stopped:     make(chan struct{}),
		restart:     make(chan struct{}),
	}
	s.Music.Lookup = layout.MusicLookup
	if layout.Suggestions {
		s.Suggest = suggest.Open(filepath.Join(dataAbs, "suggestions.json"))
		s.Suggest.Watched = s.watchedTitles
		s.Suggest.Listened = s.Music.Listened
		s.Suggest.Titles = titles
	}
	s.Updates = newUpdates(layout, dataAbs, dash, s.requestRestart)
	s.Auth = auth.New(func() auth.Passwords {
		required, admin, downloader, viewer := store.Auth()
		return auth.Passwords{Required: required, Admin: admin, Downloader: downloader, Viewer: viewer}
	})
	s.TerminalGate = auth.NewGate(store.TerminalHash)
	s.terminalCheck = terminalCheck
	s.shareBase = s.remoteBase
	s.Shares, err = share.Open(filepath.Join(dataAbs, "shares.json"))
	if err != nil {
		// A file that cannot be read is no reason not to start. The links in
		// it open nothing, and the next one that is made takes its place.
		slog.Error("🔗 could not read the shared links", "err", err)
	}
	s.Remote, err = remote.New(remote.Options{
		File:    filepath.Join(dataAbs, "remote.json"),
		Relay:   layout.Relay,
		Name:    s.deviceName,
		Label:   s.deviceLabel,
		Version: system.Version,
		Sharing: s.Shares.Any,
		// A release announced through the relay is looked for soon, not at
		// the next twice-daily check.
		OnRelease: func(tag string) {
			if s.Updates != nil {
				s.Updates.Nudge(tag)
			}
		},
	})
	if err != nil {
		stop()
		return nil, err
	}
	s.refreshDisks()
	s.Shares.Changed = s.sharesChanged
	if s.Videos != nil {
		// Download folders and video shelves on USB drives.
		s.Videos.Drives = s.drivePlaces
		s.Videos.Moved = s.Shares.Moved
	}
	s.Music.Drives = s.driveMusicDirs
	s.Music.Folders = func() []string { return s.folderDirs(true) }
	s.TV = s.newTV(layout)
	s.Cast = s.newCast()
	if s.Torrents != nil && s.Videos != nil {
		s.Videos.Unfinished = s.Torrents.UnfinishedPaths
	}
	if s.Torrents != nil {
		// A song is in the music library once its own file is whole.
		s.Music.Downloading = s.Torrents.IncompletePaths
	}
	if s.Torrents != nil && s.Videos != nil {
		// A finished download is looked at now, not at the next scan.
		s.Torrents.Released = s.Videos.Wake
	}
	go func() {
		defer close(s.stopped)
		go s.maintainTorrents(ctx)
		go s.Updates.Run(ctx)
		go s.Updates.RunUpgrades(ctx)
		go s.Remote.Run(ctx, s.Handler())
		go s.keepShares(ctx)
		go s.catchUpName(ctx)
		go s.TV.Run(ctx)
		s.Videos.Run(ctx)
	}()
	slog.Info("🏠 living room cloud ready", "data", dataAbs, "dashboard", dash, "libraries", roots.Paths(), "ffmpeg", videos.HasFFmpeg())
	return s, nil
}

// maintainTorrents keeps the download queue in order while the server runs.
func (s *Server) maintainTorrents(ctx context.Context) {
	ticker := time.NewTicker(15 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			if s.Torrents == nil {
				continue
			}
			if err := s.Torrents.Settle(ctx); err != nil {
				slog.Warn("🧲 could not update the download queue", "err", err)
			}
		}
	}
}

// Close stops a running conversion so ffmpeg does not outlive the server.
func (s *Server) Close() {
	s.Terminals.Close()
	// A device that was playing is told to stop, as it could not fetch the
	// rest from a server that is gone.
	ending, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	s.Cast.Stop(ending)
	cancel()
	s.stop()
	<-s.stopped
	s.Videos.Close()
	slog.Info("🏠 stopped")
}

func videoShelf(data string) string {
	videosDir := filepath.Join(data, "videos")
	moviesDir := filepath.Join(data, "movies")
	if _, err := os.Stat(videosDir); err == nil {
		return videosDir
	}
	info, err := os.Stat(moviesDir)
	if err != nil || !info.IsDir() {
		return videosDir
	}
	if err := os.Rename(moviesDir, videosDir); err != nil {
		slog.Warn("🎬 could not rename the video library", "from", moviesDir, "to", videosDir, "err", err)
		return moviesDir
	}
	slog.Info("🎬 video library", "path", videosDir)
	return videosDir
}

func newVideoLibrary(root, virtual, data, dsn string, titles *tmdb.Client) *videos.Library {
	lib := videos.New(root, virtual, filepath.Join(data, "converted"))
	lib.Shelf = videoShelf(data)
	// The posters of videos in your own folders are kept here, so that
	// nothing is written there.
	lib.Art = filepath.Join(data, "folder-art")
	// The small copies of posters, which the lists show.
	lib.Thumbs = filepath.Join(data, "poster-thumbs")
	// Which copy to watch, of a video that is here more than once.
	lib.Picks = filepath.Join(data, "picked-copies.json")
	// What is known about each video, so a restart does not look at each again.
	lib.Probes = filepath.Join(data, "video-probes.json")
	// A video stays in the folder it was downloaded into. The shelf holds
	// the pictures, and the videos an earlier version moved there.
	lib.InPlace = true
	// A video a browser cannot play stays as it arrived until a browser
	// asks for it. LIVINGROOM_CONVERT=always converts each one on arrival.
	lib.OnDemand = !strings.EqualFold(strings.TrimSpace(os.Getenv("LIVINGROOM_CONVERT")), "always")
	if dsn == "" {
		dsn = defaultMovieDSN()
	}
	lib.UseServices(dsn, titles)
	return lib
}

func defaultMovieDSN() string {
	if runtime.GOOS == "linux" {
		return "postgres:///livingroomcloud?host=/var/run/postgresql"
	}
	return "postgres://localhost/livingroomcloud?sslmode=disable"
}

func absLibraries(libs []fsys.Library) []fsys.Library {
	out := make([]fsys.Library, len(libs))
	for i, lib := range libs {
		if abs, err := filepath.Abs(lib.Path); err == nil {
			lib.Path = abs
		}
		out[i] = lib
	}
	return out
}

// Handler is the public HTTP handler, including CORS.
func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/health", s.health)
	mux.HandleFunc("POST /api/auth/login", s.login)
	mux.HandleFunc("GET /api/ping", s.authed(s.ping))
	mux.HandleFunc("GET /api/config", s.authed(s.getConfig))
	mux.HandleFunc("PUT /api/config", s.admin(s.setConfig))
	mux.HandleFunc("GET /api/info", s.authed(s.info))
	mux.HandleFunc("GET /api/logs", s.admin(s.logs))
	mux.HandleFunc("GET /api/wifi", s.authed(s.wifiStatus))
	mux.HandleFunc("POST /api/wifi/scan", s.admin(s.wifiScan))
	mux.HandleFunc("POST /api/wifi/join", s.admin(s.wifiJoin))
	mux.HandleFunc("POST /api/wifi/ap", s.admin(s.wifiAccessPoint))
	mux.HandleFunc("GET /api/storage", s.authed(s.storage))
	mux.HandleFunc("GET /api/drives", s.authed(s.listDrives))
	mux.HandleFunc("GET /api/files", s.authed(s.listFiles))
	mux.HandleFunc("POST /api/files/mkdir", s.admin(s.mkdir))
	mux.HandleFunc("POST /api/files/rename", s.admin(s.rename))
	mux.HandleFunc("POST /api/files/move", s.admin(s.move))
	mux.HandleFunc("POST /api/files/delete", s.admin(s.delete))
	mux.HandleFunc("PUT /api/files/upload", s.admin(s.upload))
	mux.HandleFunc("GET /api/stream", s.authed(s.stream))
	mux.HandleFunc("GET /api/audio/info", s.authed(s.audioInfo))
	s.musicRoutes(mux)
	s.shareRoutes(mux)
	s.suggestRoutes(mux)
	s.moveRoutes(mux)
	mux.HandleFunc("GET /api/videos", s.authed(s.listVideos))
	mux.HandleFunc("GET /api/videos/stream", s.authed(s.streamVideo))
	mux.HandleFunc("GET /api/videos/repackage", s.authed(s.repackageVideo))
	mux.HandleFunc("GET /api/videos/tracks", s.authed(s.videoTracks))
	mux.HandleFunc("GET /api/videos/subtitles", s.authed(s.videoSubtitles))
	mux.HandleFunc("GET /api/videos/poster", s.authed(s.videoPoster))
	mux.HandleFunc("GET /api/videos/progress", s.authed(s.videoProgress))
	mux.HandleFunc("POST /api/videos/progress", s.authed(s.videoProgress))
	mux.HandleFunc("POST /api/videos/audio", s.admin(s.switchVideoAudio))
	mux.HandleFunc("POST /api/videos/convert", s.downloader(s.convertVideo))
	mux.HandleFunc("POST /api/videos/retry", s.admin(s.retryVideo))
	mux.HandleFunc("POST /api/videos/pause", s.admin(s.pauseVideo))
	mux.HandleFunc("POST /api/videos/resume", s.admin(s.resumeVideo))
	mux.HandleFunc("POST /api/videos/priority", s.admin(s.prioritizeVideo))
	mux.HandleFunc("POST /api/videos/delete", s.admin(s.deleteVideo))
	mux.HandleFunc("POST /api/videos/pick", s.admin(s.pickVideo))
	mux.HandleFunc("POST /api/videos/rename", s.admin(s.renameVideo))
	mux.HandleFunc("POST /api/videos/metadata", s.admin(s.refreshVideo))
	mux.HandleFunc("POST /api/videos/group/delete", s.admin(s.deleteVideoGroup))
	mux.HandleFunc("POST /api/videos/group/rename", s.admin(s.renameVideoGroup))
	mux.HandleFunc("POST /api/videos/group/metadata", s.admin(s.refreshVideoGroup))
	mux.HandleFunc("POST /api/videos/group/convert", s.downloader(s.convertVideoGroup))
	mux.HandleFunc("GET /api/torrents", s.downloader(s.listTorrents))
	mux.HandleFunc("GET /api/torrents/files", s.downloader(s.torrentFiles))
	mux.HandleFunc("POST /api/torrents/search", s.downloader(s.startTorrentSearch))
	mux.HandleFunc("GET /api/torrents/search", s.downloader(s.torrentSearchResults))
	mux.HandleFunc("POST /api/torrents/stage", s.downloader(s.stageTorrent))
	mux.HandleFunc("POST /api/torrents/begin", s.downloader(s.beginTorrent))
	mux.HandleFunc("POST /api/torrents/discard", s.downloader(s.discardTorrent))
	mux.HandleFunc("POST /api/torrents/add", s.downloader(s.addTorrent))
	mux.HandleFunc("POST /api/torrents/priority", s.admin(s.prioritizeTorrent))
	mux.HandleFunc("POST /api/torrents/control", s.admin(s.controlTorrent))
	mux.HandleFunc("GET /api/update", s.authed(s.updateStatus))
	mux.HandleFunc("POST /api/update/check", s.admin(s.updateCheck))
	mux.HandleFunc("POST /api/update/install", s.admin(s.updateInstall))
	mux.HandleFunc("POST /api/update/system", s.admin(s.updateSystem))
	mux.HandleFunc("POST /api/update/upgrade", s.admin(s.updateUpgrade))
	mux.HandleFunc("POST /api/restart", s.admin(s.restartDevice))
	mux.HandleFunc("POST /api/shutdown", s.admin(s.shutDownDevice))
	mux.HandleFunc("GET /api/tv", s.authed(s.tvStatus))
	mux.HandleFunc("POST /api/tv/play", s.authed(s.tvPlay))
	mux.HandleFunc("POST /api/tv/control", s.authed(s.tvControl))
	mux.HandleFunc("GET /api/cast/devices", s.authed(s.castDevices))
	mux.HandleFunc("GET /cast/{key}/{index}/{name}", s.castFetch)
	mux.HandleFunc("GET /api/tv/wallpaper", s.authed(s.tvWallpaper))
	mux.HandleFunc("POST /api/tv/wallpaper", s.admin(s.setTVWallpaper))
	mux.HandleFunc("POST /api/tv/wallpaper/reset", s.admin(s.resetTVWallpaper))
	mux.HandleFunc("POST /api/tv/wallpaper/folder", s.admin(s.setTVPictures))
	// The terminal checks who is asking itself: a WebSocket cannot carry the
	// token the way other requests do.
	mux.HandleFunc("GET /api/terminal", s.terminal)
	mux.HandleFunc("PUT /api/terminal/enabled", s.admin(s.setTerminalEnabled))
	mux.HandleFunc("PUT /api/terminal/password", s.admin(s.setTerminalPassword))
	mux.HandleFunc("POST /api/terminal/unlock", s.admin(s.unlockTerminal))
	mux.HandleFunc("GET /api/remote", s.authed(s.remoteStatus))
	// An admin changes remote access at home or through livingroom.cloud.
	// A code to link the device is only given out at home.
	mux.HandleFunc("POST /api/remote", s.admin(s.setRemote))
	mux.HandleFunc("POST /api/remote/pairing", s.admin(s.localOnly(s.remotePairing)))
	mux.HandleFunc("POST /api/remote/unlink", s.admin(s.remoteUnlink))
	mux.HandleFunc("GET /api/remote/guests", s.admin(s.remoteCouch))
	mux.HandleFunc("POST /api/remote/guests", s.admin(s.remoteSeat))
	mux.HandleFunc("POST /api/remote/guests/remove", s.admin(s.remoteUnseat))
	if s.Dashboard != "" {
		mux.Handle("GET /", s.dashboard())
	}
	return s.accessLog(s.withCORS(s.recover(visitorsOnly(mux))))
}

func (s *Server) accessLog(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !logHTTP(r) {
			next.ServeHTTP(w, r)
			return
		}
		rec := &statusRecorder{ResponseWriter: w, code: http.StatusOK}
		start := time.Now()
		next.ServeHTTP(rec, r)
		// One line per request. Success stays at debug so the info log is
		// the work the server did, not every poll. Failures keep their severity.
		attrs := []any{
			"request_id", newRequestID(),
			"client", clientIP(r),
			"method", r.Method,
			"path", r.URL.Path,
			"status", rec.code,
			"duration_ms", time.Since(start).Milliseconds(),
			"bytes", rec.bytes,
		}
		if query := logQuery(r.URL); query != "" {
			attrs = append(attrs, "query", query)
		}
		// Which part of a video was asked for, and how much of it was sent,
		// is what shows a seek, a stall, or a player that gave up early.
		if ranged := r.Header.Get("Range"); ranged != "" {
			attrs = append(attrs, "range", ranged)
		}
		slog.Log(r.Context(), accessLevel(rec.code), "🌐 request", attrs...)
	})
}

func accessLevel(code int) slog.Level {
	switch {
	case code >= 500:
		return slog.LevelError
	case code >= 400:
		return slog.LevelWarn
	default:
		return slog.LevelDebug
	}
}

func logHTTP(r *http.Request) bool {
	if r.Method == http.MethodOptions {
		return false
	}
	p := r.URL.Path
	if strings.HasPrefix(p, "/s/api/") {
		return true
	}
	// The viewer polls this. Logging it would fill the file with itself.
	// The TV's status is asked for every second while something plays there.
	if p == "/api/logs" || (p == "/api/tv" && r.Method == http.MethodGet) {
		return false
	}
	return strings.HasPrefix(p, "/api/")
}

type statusRecorder struct {
	http.ResponseWriter
	code  int
	bytes int64
}

func (s *statusRecorder) WriteHeader(code int) {
	s.code = code
	s.ResponseWriter.WriteHeader(code)
}

func (s *statusRecorder) Write(b []byte) (int, error) {
	n, err := s.ResponseWriter.Write(b)
	s.bytes += int64(n)
	return n, err
}

func (s *statusRecorder) Unwrap() http.ResponseWriter { return s.ResponseWriter }

// ReadFrom keeps sendfile available. The recorder sits in front of every
// response, and a plain wrapper would force movie bytes through a small
// userspace copy on the way to the socket.
func (s *statusRecorder) ReadFrom(r io.Reader) (int64, error) {
	var n int64
	var err error
	if rf, ok := s.ResponseWriter.(io.ReaderFrom); ok {
		n, err = rf.ReadFrom(r)
	} else {
		n, err = io.Copy(writerOnly{s.ResponseWriter}, r)
	}
	s.bytes += n
	return n, err
}

type writerOnly struct{ io.Writer }

// health is open to everyone. It tells the dashboard that the server is
// there and whether it has to sign in.
func (s *Server) health(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "name": "Living Room Cloud", "auth": s.Auth.Enabled()})
}

// ping is what the dashboard asks every few seconds to see that the server
// is still there and still accepts its token.
func (s *Server) ping(w http.ResponseWriter, r *http.Request) {
	role, _ := s.role(r)
	// The name at home, so a page opened at an old one can say where the
	// device went.
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "role": role, "local": system.LocalName()})
}

func (s *Server) getConfig(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, s.Config.Public())
}

// setConfig merges the keys it is given into the settings and answers with
// the settings as they now are.
func (s *Server) setConfig(w http.ResponseWriter, r *http.Request) {
	var patch map[string]any
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&patch); err != nil || patch == nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "The settings could not be read"})
		return
	}
	renamed := false
	if value, ok := patch["deviceName"]; ok {
		name, err := cleanDeviceName(value)
		if err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
		patch["deviceName"] = name
		renamed = name != s.deviceName()
		if renamed && s.Remote != nil && s.Remote.Enabled() {
			writeJSON(w, http.StatusConflict, map[string]string{"error": errRenameWhileRemote.Error()})
			return
		}
	}
	_, foldersChanged := patch["folders"]
	if foldersChanged {
		checked, err := s.checkFolders(patch["folders"])
		if err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
		patch["folders"] = checked
	}
	_, storageChanged := patch["storage"]
	if storageChanged {
		checked, err := s.checkStorage(patch["storage"])
		if err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
		patch["storage"] = checked
	}
	if err := s.Config.Merge(patch); err != nil {
		if errors.Is(err, config.ErrPasswordRequired) {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Set an admin password before requiring one"})
			return
		}
		if errors.Is(err, config.ErrSamePassword) {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Each password has to be different from the others"})
			return
		}
		slog.Error("⚙️ save config failed", "err", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "The settings could not be saved"})
		return
	}
	slog.Info("⚙️ config saved", "keys", len(patch))
	if renamed {
		slog.Info("🏷️ device renamed", "name", s.deviceName())
		s.followName(r.Context())
	}
	if storageChanged && s.Videos != nil {
		choice := s.storageChoice()
		slog.Info("💽 storage chosen", "downloads", choice.Downloads, "videos", choice.Videos)
		s.Videos.Wake()
	}
	if foldersChanged {
		slog.Info("📂 your folders", "folders", s.mediaFolders())
		s.filesChanged()
	}
	writeJSON(w, http.StatusOK, s.Config.Public())
}

// login takes a password and answers with a token and the role it gives.
// A dashboard from before there were two passwords also sends a username,
// which is not looked at.
func (s *Server) login(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Password string `json:"password"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&body); err != nil && !errors.Is(err, io.EOF) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid credentials"})
		return
	}
	token, role, err := s.Auth.Login(clientIP(r), body.Password)
	var locked *auth.LockedError
	switch {
	case errors.As(err, &locked):
		// Too many wrong passwords from this address. It is not checked
		// again until the wait is over.
		seconds := int(locked.Wait.Round(time.Second) / time.Second)
		if seconds < 1 {
			seconds = 1
		}
		slog.Warn("🔑 login locked", "client", clientIP(r), "wait_seconds", seconds)
		w.Header().Set("Retry-After", strconv.Itoa(seconds))
		writeJSON(w, http.StatusTooManyRequests, map[string]any{"error": "too many attempts", "retryAfter": seconds})
		return
	case err != nil:
		if body.Password != "" {
			slog.Warn("🔑 login failed", "client", clientIP(r))
		}
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "invalid credentials"})
		return
	}
	if token != "" {
		slog.Info("🔑 login", "role", role, "client", clientIP(r))
	}
	// The role a person gets through the relay can be less than the
	// password's: it is the lesser of the two.
	if remote.Via(r) {
		role = auth.Lesser(role, remote.Role(r))
	}
	writeJSON(w, http.StatusOK, map[string]any{"token": token, "role": role})
}

func (s *Server) info(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, s.snapshot())
}

func (s *Server) snapshot() system.Snapshot {
	return s.Host.Collect()
}

// role is what the person behind a request may do: auth.Admin,
// auth.Downloader or auth.Viewer. Without a password required, everyone
// here is an admin.
// With one, it is the role of the password their token came from. Through
// the relay, it is also no more than the role the relay gave them: their
// device's owner is an admin, and a guest on the couch is what the owner
// made them. The second value is false for a request without a valid token.
func (s *Server) role(r *http.Request) (string, bool) {
	role, ok := s.Auth.Valid(tokenFrom(r))
	if !ok {
		return "", false
	}
	if remote.Via(r) {
		role = auth.Lesser(role, remote.Role(r))
	}
	return role, true
}

// authed lets anyone in who may use the dashboard: an admin, a downloader
// or a viewer.
func (s *Server) authed(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if _, ok := s.signedIn(w, r); ok {
			next(w, r)
		}
	}
}

// downloader lets an admin or a downloader in. It is for finding a video
// and bringing it in: searching, starting a download, seeing what is
// downloading, and asking for a conversion. Pausing, stopping and deleting
// a download stay with an admin.
func (s *Server) downloader(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		role, ok := s.signedIn(w, r)
		if !ok {
			return
		}
		if !auth.Can(role, auth.Downloader) {
			slog.Warn("🔑 not a downloader", "path", r.URL.Path, "client", clientIP(r))
			writeJSON(w, http.StatusForbidden, map[string]string{"error": "Only an admin or a downloader can do that"})
			return
		}
		next(w, r)
	}
}

// admin lets only an admin in. It is for what changes the device: its
// settings, its files and library, the download queue, updates, and
// switching it off. A viewer may watch and listen, here and on the TV.
func (s *Server) admin(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		role, ok := s.signedIn(w, r)
		if !ok {
			return
		}
		if role != auth.Admin {
			slog.Warn("🔑 not an admin", "path", r.URL.Path, "client", clientIP(r))
			writeJSON(w, http.StatusForbidden, map[string]string{"error": "Only an admin can do that"})
			return
		}
		next(w, r)
	}
}

// signedIn checks the token once and answers 401 itself when it is not
// good. It returns the role the request has.
func (s *Server) signedIn(w http.ResponseWriter, r *http.Request) (string, bool) {
	role, ok := s.role(r)
	if !ok {
		slog.Warn("🔑 unauthorized", "path", r.URL.Path, "client", clientIP(r))
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized"})
	}
	return role, ok
}

func (s *Server) recover(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			if rec := recover(); rec != nil {
				slog.Error("💥 request panic", "err", rec, "path", r.URL.Path)
				writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "internal"})
			}
		}()
		next.ServeHTTP(w, r)
	})
}

func (s *Server) withCORS(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		origin := r.Header.Get("Origin")
		// No other page has any business with what a link is for.
		if origin != "" && allowOrigin(origin) && !strings.HasPrefix(r.URL.Path, "/s/") {
			w.Header().Set("Access-Control-Allow-Origin", origin)
			w.Header().Set("Vary", "Origin")
			w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type, Range, If-None-Match")
			w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, OPTIONS")
			w.Header().Set("Access-Control-Expose-Headers", "Content-Length, Content-Range, Accept-Ranges, ETag, X-Media-Duration, X-Media-Codecs, X-Media-Start, X-Media-End")
		}
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func allowOrigin(origin string) bool {
	u, err := url.Parse(origin)
	if err != nil {
		return false
	}
	host := u.Hostname()
	switch host {
	case "localhost", "127.0.0.1", "::1":
		return true
	}
	if host == "livingroom.cloud" || strings.HasSuffix(host, ".livingroom.cloud") || strings.HasSuffix(host, ".local") {
		return true
	}
	ip := net.ParseIP(host)
	return ip != nil && (ip.IsPrivate() || ip.IsLoopback() || ip.IsLinkLocalUnicast())
}

func tokenFrom(r *http.Request) string {
	header := r.Header.Get("Authorization")
	if len(header) >= 7 && strings.EqualFold(header[:7], "bearer ") {
		return strings.TrimSpace(header[7:])
	}
	return r.URL.Query().Get("token")
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

// writePolledJSON answers a list the dashboard asks for every few seconds.
// The tag names the exact bytes. A client that already holds them gets a 304
// with no body, and a changed list is compressed, so the polling does not
// take the link away from a video that is playing.
func writePolledJSON(w http.ResponseWriter, r *http.Request, v any) {
	body, err := json.Marshal(v)
	if err != nil {
		slog.Error("💥 could not encode a response", "path", r.URL.Path, "err", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "internal"})
		return
	}
	sum := sha256.Sum256(body)
	// Weak, because the same list is sent both compressed and plain.
	tag := `W/"` + hex.EncodeToString(sum[:12]) + `"`
	h := w.Header()
	h.Set("Content-Type", "application/json")
	h.Set("Cache-Control", "no-cache")
	h.Set("ETag", tag)
	h.Add("Vary", "Accept-Encoding")
	if tagMatches(r.Header.Get("If-None-Match"), tag) {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	if len(body) >= 1024 && strings.Contains(r.Header.Get("Accept-Encoding"), "gzip") {
		packed := packers.Get().(*packer)
		defer packers.Put(packed)
		packed.out.Reset()
		packed.zw.Reset(&packed.out)
		if _, err := packed.zw.Write(body); err == nil && packed.zw.Close() == nil {
			h.Set("Content-Encoding", "gzip")
			body = packed.out.Bytes()
		}
	}
	h.Set("Content-Length", strconv.Itoa(len(body)))
	_, _ = w.Write(body)
}

// A gzip writer carries several hundred kilobytes of working memory.
// Making one for every poll was most of what a poll allocated, so they are
// kept and used again.
type packer struct {
	out bytes.Buffer
	zw  *gzip.Writer
}

var packers = sync.Pool{New: func() any { return &packer{zw: gzip.NewWriter(io.Discard)} }}

func tagMatches(header, tag string) bool {
	want := strings.TrimPrefix(tag, "W/")
	for _, part := range strings.Split(header, ",") {
		got := strings.TrimPrefix(strings.TrimSpace(part), "W/")
		if got == want || got == "*" {
			return true
		}
	}
	return false
}

func openLog(path string) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	f, err := os.OpenFile(path, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644)
	if err != nil {
		return err
	}
	// Debug so access lines are kept. The file is JSON, one event per line.
	// Stderr stays text. The file rolls over so it cannot grow without a bound.
	opts := &slog.HandlerOptions{Level: slog.LevelDebug}
	file := &logFile{path: path, max: logRotateBytes, f: f}
	stderr := emojiHandler{Handler: slog.NewTextHandler(os.Stderr, opts)}
	disk := rotatingJSON{file: file, inner: slog.NewJSONHandler(file, opts)}
	slog.SetDefault(slog.New(multiHandler{stderr, disk}))
	return nil
}
