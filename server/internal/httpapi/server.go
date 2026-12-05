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
	"livingroom.cloud/server/internal/config"
	"livingroom.cloud/server/internal/fsys"
	"livingroom.cloud/server/internal/remote"
	"livingroom.cloud/server/internal/system"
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
	Data     string
	Host     *system.Host
	Videos   *videos.Library
	Torrents *torrents.Client
	Updates  *update.Manager
	// Remote keeps the connection that makes the dashboard reachable from
	// outside the network, when the owner has turned that on.
	Remote *remote.Client
	// TV plays on the screen plugged into the device, when there is one.
	TV        *tv.Player
	LogFile   string
	Dashboard string
	// Reboot restarts the machine. Tests replace it.
	Reboot func(ctx context.Context) error
	// PowerOff shuts the machine down. Tests replace it.
	PowerOff func(ctx context.Context) error
	// Disks finds the disks the file browser may open. Tests replace it.
	Disks func() []system.Disk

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
	roots := &fsys.Roots{Libraries: absLibraries(layout.libraries())}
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
	ctx, stop := context.WithCancel(context.Background())
	s := &Server{
		Config:    store,
		Files:     roots,
		Data:      dataAbs,
		Host:      &system.Host{},
		Videos:    newVideoLibrary(videoRoot, layout.videoVirtual(), dataAbs, layout),
		Torrents:  torrents.New(layout.QbitURL, layout.QbitUser, layout.QbitPassword),
		LogFile:   logFile,
		Dashboard: dash,
		Reboot:    rebootHost,
		PowerOff:  powerOffHost,
		Disks:     func() []system.Disk { return system.Discover(system.Home()) },
		stop:      stop,
		stopped:   make(chan struct{}),
		restart:   make(chan struct{}),
	}
	s.Updates = newUpdates(layout, dataAbs, dash, s.requestRestart)
	s.Auth = auth.New(store.Auth)
	s.Remote, err = remote.New(remote.Options{
		File:    filepath.Join(dataAbs, "remote.json"),
		Relay:   layout.Relay,
		Name:    s.deviceName,
		Version: system.Version,
	})
	if err != nil {
		stop()
		return nil, err
	}
	s.refreshDisks()
	s.TV = s.newTV(layout)
	if s.Torrents != nil && s.Videos != nil {
		s.Videos.Unfinished = s.Torrents.UnfinishedPaths
	}
	go func() {
		defer close(s.stopped)
		go s.maintainTorrents(ctx)
		go s.Updates.Run(ctx)
		go s.Remote.Run(ctx, s.Handler())
		go s.TV.Run(ctx)
		s.Videos.Run(ctx)
	}()
	slog.Info("🏠 living room cloud ready", "data", dataAbs, "dashboard", dash, "libraries", roots.Paths(), "ffmpeg", videos.HasFFmpeg())
	return s, nil
}

// Close stops a running conversion so ffmpeg does not outlive the server.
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

func (s *Server) Close() {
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

func newVideoLibrary(root, virtual, data string, layout Layout) *videos.Library {
	lib := videos.New(root, virtual, filepath.Join(data, "converted"))
	lib.Shelf = videoShelf(data)
	// A video a browser cannot play stays as it arrived until a browser
	// asks for it. LIVINGROOM_CONVERT=always converts each one on arrival.
	lib.OnDemand = !strings.EqualFold(strings.TrimSpace(os.Getenv("LIVINGROOM_CONVERT")), "always")
	dsn := layout.Database
	if dsn == "" {
		dsn = defaultMovieDSN()
	}
	lib.UseServices(dsn, layout.OMDBKey)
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
	mux.HandleFunc("PUT /api/config", s.authed(s.setConfig))
	mux.HandleFunc("GET /api/info", s.authed(s.info))
	mux.HandleFunc("GET /api/logs", s.authed(s.logs))
	mux.HandleFunc("GET /api/wifi", s.authed(s.wifiStatus))
	mux.HandleFunc("POST /api/wifi/scan", s.authed(s.wifiScan))
	mux.HandleFunc("POST /api/wifi/join", s.authed(s.wifiJoin))
	mux.HandleFunc("POST /api/wifi/ap", s.authed(s.wifiAccessPoint))
	mux.HandleFunc("GET /api/storage", s.authed(s.storage))
	mux.HandleFunc("GET /api/files", s.authed(s.listFiles))
	mux.HandleFunc("POST /api/files/mkdir", s.authed(s.mkdir))
	mux.HandleFunc("POST /api/files/rename", s.authed(s.rename))
	mux.HandleFunc("POST /api/files/delete", s.authed(s.delete))
	mux.HandleFunc("PUT /api/files/upload", s.authed(s.upload))
	mux.HandleFunc("GET /api/stream", s.authed(s.stream))
	mux.HandleFunc("GET /api/audio/info", s.authed(s.audioInfo))
	mux.HandleFunc("GET /api/videos", s.authed(s.listVideos))
	mux.HandleFunc("GET /api/videos/stream", s.authed(s.streamVideo))
	mux.HandleFunc("GET /api/videos/tracks", s.authed(s.videoTracks))
	mux.HandleFunc("GET /api/videos/subtitles", s.authed(s.videoSubtitles))
	mux.HandleFunc("GET /api/videos/poster", s.authed(s.videoPoster))
	mux.HandleFunc("GET /api/videos/progress", s.authed(s.videoProgress))
	mux.HandleFunc("POST /api/videos/progress", s.authed(s.videoProgress))
	mux.HandleFunc("POST /api/videos/audio", s.authed(s.switchVideoAudio))
	mux.HandleFunc("POST /api/videos/convert", s.authed(s.convertVideo))
	mux.HandleFunc("POST /api/videos/retry", s.authed(s.retryVideo))
	mux.HandleFunc("POST /api/videos/pause", s.authed(s.pauseVideo))
	mux.HandleFunc("POST /api/videos/resume", s.authed(s.resumeVideo))
	mux.HandleFunc("POST /api/videos/priority", s.authed(s.prioritizeVideo))
	mux.HandleFunc("POST /api/videos/delete", s.authed(s.deleteVideo))
	mux.HandleFunc("POST /api/videos/rename", s.authed(s.renameVideo))
	mux.HandleFunc("POST /api/videos/metadata", s.authed(s.refreshVideo))
	mux.HandleFunc("POST /api/videos/group/delete", s.authed(s.deleteVideoGroup))
	mux.HandleFunc("POST /api/videos/group/rename", s.authed(s.renameVideoGroup))
	mux.HandleFunc("POST /api/videos/group/metadata", s.authed(s.refreshVideoGroup))
	mux.HandleFunc("GET /api/torrents", s.authed(s.listTorrents))
	mux.HandleFunc("POST /api/torrents/search", s.authed(s.startTorrentSearch))
	mux.HandleFunc("GET /api/torrents/search", s.authed(s.torrentSearchResults))
	mux.HandleFunc("POST /api/torrents/stage", s.authed(s.stageTorrent))
	mux.HandleFunc("POST /api/torrents/begin", s.authed(s.beginTorrent))
	mux.HandleFunc("POST /api/torrents/discard", s.authed(s.discardTorrent))
	mux.HandleFunc("POST /api/torrents/add", s.authed(s.addTorrent))
	mux.HandleFunc("POST /api/torrents/priority", s.authed(s.prioritizeTorrent))
	mux.HandleFunc("POST /api/torrents/control", s.authed(s.controlTorrent))
	mux.HandleFunc("GET /api/update", s.authed(s.updateStatus))
	mux.HandleFunc("POST /api/update/check", s.authed(s.updateCheck))
	mux.HandleFunc("POST /api/update/install", s.authed(s.updateInstall))
	mux.HandleFunc("POST /api/update/system", s.authed(s.updateSystem))
	mux.HandleFunc("POST /api/restart", s.authed(s.restartDevice))
	mux.HandleFunc("POST /api/shutdown", s.authed(s.shutDownDevice))
	mux.HandleFunc("GET /api/tv", s.authed(s.tvStatus))
	mux.HandleFunc("POST /api/tv/play", s.authed(s.tvPlay))
	mux.HandleFunc("POST /api/tv/control", s.authed(s.tvControl))
	mux.HandleFunc("GET /api/tv/wallpaper", s.authed(s.tvWallpaper))
	mux.HandleFunc("POST /api/tv/wallpaper", s.authed(s.setTVWallpaper))
	mux.HandleFunc("POST /api/tv/wallpaper/reset", s.authed(s.resetTVWallpaper))
	mux.HandleFunc("POST /api/tv/wallpaper/folder", s.authed(s.setTVPictures))
	mux.HandleFunc("GET /api/remote", s.authed(s.remoteStatus))
	mux.HandleFunc("POST /api/remote", s.authed(s.localOnly(s.setRemote)))
	mux.HandleFunc("POST /api/remote/pairing", s.authed(s.localOnly(s.remotePairing)))
	mux.HandleFunc("POST /api/remote/unlink", s.authed(s.localOnly(s.remoteUnlink)))
	mux.HandleFunc("GET /api/remote/guests", s.authed(s.localOnly(s.remoteCouch)))
	mux.HandleFunc("POST /api/remote/guests", s.authed(s.localOnly(s.remoteSeat)))
	mux.HandleFunc("POST /api/remote/guests/remove", s.authed(s.localOnly(s.remoteUnseat)))
	if s.Dashboard != "" {
		mux.Handle("GET /", s.dashboard())
	}
	return s.accessLog(s.withCORS(s.recover(mux)))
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
func (s *Server) ping(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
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
	if err := s.Config.Merge(patch); err != nil {
		if errors.Is(err, config.ErrPasswordRequired) {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Set a password before turning sign-in on"})
			return
		}
		slog.Error("⚙️ save config failed", "err", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "The settings could not be saved"})
		return
	}
	slog.Info("⚙️ config saved", "keys", len(patch))
	writeJSON(w, http.StatusOK, s.Config.Public())
}

func (s *Server) login(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Username string `json:"username"`
		Password string `json:"password"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&body); err != nil && !errors.Is(err, io.EOF) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid credentials"})
		return
	}
	token, err := s.Auth.Login(clientIP(r), body.Username, body.Password)
	var locked *auth.LockedError
	switch {
	case errors.As(err, &locked):
		// Too many wrong passwords from this address. It is not checked
		// again until the wait is over.
		seconds := int(locked.Wait.Round(time.Second) / time.Second)
		if seconds < 1 {
			seconds = 1
		}
		slog.Warn("🔑 login locked", "user", body.Username, "client", clientIP(r), "wait_seconds", seconds)
		w.Header().Set("Retry-After", strconv.Itoa(seconds))
		writeJSON(w, http.StatusTooManyRequests, map[string]any{"error": "too many attempts", "retryAfter": seconds})
		return
	case err != nil:
		if body.Password != "" {
			slog.Warn("🔑 login failed", "user", body.Username, "client", clientIP(r))
		}
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "invalid credentials"})
		return
	}
	if token != "" {
		slog.Info("🔑 login", "user", body.Username, "client", clientIP(r))
	}
	writeJSON(w, http.StatusOK, map[string]any{"token": token})
}

func (s *Server) info(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, s.snapshot())
}

func (s *Server) snapshot() system.Snapshot {
	return s.Host.Collect()
}

func (s *Server) allowed(r *http.Request) bool {
	enabled, _, _ := s.Config.Auth()
	if !enabled {
		return true
	}
	return s.Auth.Valid(tokenFrom(r))
}

func (s *Server) authed(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !s.allowed(r) {
			slog.Warn("🔑 unauthorized", "path", r.URL.Path, "client", clientIP(r))
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized"})
			return
		}
		next(w, r)
	}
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
		if origin != "" && allowOrigin(origin) {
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
		var packed bytes.Buffer
		zw := gzip.NewWriter(&packed)
		if _, err := zw.Write(body); err == nil && zw.Close() == nil {
			h.Set("Content-Encoding", "gzip")
			body = packed.Bytes()
		}
	}
	h.Set("Content-Length", strconv.Itoa(len(body)))
	_, _ = w.Write(body)
}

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
	disk := rotatingJSON{file: file, inner: slog.NewJSONHandler(f, opts)}
	slog.SetDefault(slog.New(multiHandler{stderr, disk}))
	return nil
}
