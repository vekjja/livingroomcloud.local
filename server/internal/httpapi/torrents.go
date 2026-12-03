package httpapi

import (
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"os"
	"strconv"
	"strings"

	"livingroom.cloud/server/internal/torrents"
)

func (s *Server) listTorrents(w http.ResponseWriter, r *http.Request) {
	if s.Torrents == nil || !s.Torrents.Configured() {
		writeJSON(w, http.StatusOK, map[string]any{
			"configured": false,
			"items":      []torrents.Download{},
			"error":      "qBittorrent is not configured",
		})
		return
	}
	dir, err := s.downloadDir(r.URL.Query().Get("dir"))
	if err != nil {
		slog.Warn("🧲 torrent folder rejected", "dir", r.URL.Query().Get("dir"), "err", err)
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "choose a folder in the library"})
		return
	}
	items, err := s.Torrents.Downloads(r.Context(), dir)
	if err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]any{
			"configured": true,
			"items":      []torrents.Download{},
			"error":      "qBittorrent is not available",
		})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"configured": true, "items": items})
}

func (s *Server) startTorrentSearch(w http.ResponseWriter, r *http.Request) {
	if s.Torrents == nil || !s.Torrents.Configured() {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "qBittorrent is not configured"})
		return
	}
	var body struct {
		Query string `json:"query"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "enter a search"})
		return
	}
	found, err := s.Torrents.StartSearch(r.Context(), body.Query)
	if err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, found)
}

func (s *Server) torrentSearchResults(w http.ResponseWriter, r *http.Request) {
	if s.Torrents == nil || !s.Torrents.Configured() {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "qBittorrent is not configured"})
		return
	}
	id, err := strconv.Atoi(r.URL.Query().Get("id"))
	if err != nil || id <= 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "missing search"})
		return
	}
	found, err := s.Torrents.Results(r.Context(), id)
	if err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": "qBittorrent could not search"})
		return
	}
	writeJSON(w, http.StatusOK, found)
}

func (s *Server) stageTorrent(w http.ResponseWriter, r *http.Request) {
	if s.Torrents == nil || !s.Torrents.Configured() {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "qBittorrent is not configured"})
		return
	}
	var body struct {
		URL string `json:"url"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "missing torrent"})
		return
	}
	dir, err := s.downloadDir("/Videos")
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "choose a folder in the library"})
		return
	}
	staged, err := s.Torrents.Stage(r.Context(), body.URL, dir)
	if err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, staged)
}

func (s *Server) beginTorrent(w http.ResponseWriter, r *http.Request) {
	if s.Torrents == nil || !s.Torrents.Configured() {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "qBittorrent is not configured"})
		return
	}
	var body struct {
		Hash  string `json:"hash"`
		Dir   string `json:"dir"`
		FS    string `json:"fs"`
		Files []int  `json:"files"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "missing torrent"})
		return
	}
	var dir string
	var err error
	if body.FS == "disk" {
		dir, err = s.diskDownloadDir(body.Dir)
		if err != nil {
			slog.Warn("🧲 torrent folder rejected", "dir", body.Dir, "err", err)
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
	} else {
		dir, err = s.downloadDir(body.Dir)
		if err != nil {
			slog.Warn("🧲 torrent folder rejected", "dir", body.Dir, "err", err)
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "choose a folder in the library"})
			return
		}
	}
	if err := s.Torrents.Begin(r.Context(), body.Hash, dir, body.Files); err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) discardTorrent(w http.ResponseWriter, r *http.Request) {
	if s.Torrents == nil || !s.Torrents.Configured() {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "qBittorrent is not configured"})
		return
	}
	var body struct {
		Hash string `json:"hash"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "missing torrent"})
		return
	}
	if err := s.Torrents.Discard(r.Context(), body.Hash); err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": "could not cancel the download"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) addTorrent(w http.ResponseWriter, r *http.Request) {
	if s.Torrents == nil || !s.Torrents.Configured() {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "qBittorrent is not configured"})
		return
	}
	var body struct {
		URL string `json:"url"`
		Dir string `json:"dir"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "missing torrent"})
		return
	}
	dir, err := s.downloadDir(body.Dir)
	if err != nil {
		slog.Warn("🧲 torrent folder rejected", "dir", body.Dir, "err", err)
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "choose a folder in the library"})
		return
	}
	if err := s.Torrents.Add(r.Context(), body.URL, dir); err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) controlTorrent(w http.ResponseWriter, r *http.Request) {
	if s.Torrents == nil || !s.Torrents.Configured() {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "qBittorrent is not configured"})
		return
	}
	var body struct {
		Hash   string `json:"hash"`
		Action string `json:"action"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "missing torrent"})
		return
	}
	var err error
	switch body.Action {
	case "pause":
		err = s.Torrents.Pause(r.Context(), body.Hash)
	case "resume":
		err = s.Torrents.Resume(r.Context(), body.Hash)
	case "stop":
		err = s.Torrents.Stop(r.Context(), body.Hash)
	case "remove":
		err = s.Torrents.Remove(r.Context(), body.Hash)
	default:
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "missing torrent"})
		return
	}
	if err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) prioritizeTorrent(w http.ResponseWriter, r *http.Request) {
	if s.Torrents == nil || !s.Torrents.Configured() {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "qBittorrent is not configured"})
		return
	}
	var body struct {
		Hash      string `json:"hash"`
		Direction string `json:"direction"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "missing torrent"})
		return
	}
	if err := s.Torrents.Prioritize(r.Context(), body.Hash, body.Direction); err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

// downloadDir turns a library path such as /Videos into a folder qBittorrent
// can write. The video scanner watches that tree, so a finished download is
// converted and cataloged with the files already there.
func (s *Server) downloadDir(virtual string) (string, error) {
	virtual = strings.TrimSpace(virtual)
	if virtual == "" && s.Videos != nil {
		virtual = s.Videos.Virtual
	}
	if virtual == "" {
		return "", errors.New("missing folder")
	}
	if !strings.HasPrefix(virtual, "/") {
		virtual = "/" + virtual
	}
	full, err := s.Files.Resolve("sd", virtual)
	if err != nil {
		return "", err
	}
	if err := os.MkdirAll(full, 0o755); err != nil {
		return "", err
	}
	return full, nil
}

// diskDownloadDir checks a folder picked in the file browser: it must be an
// existing folder on one of the disks the browser may open, and one that can
// be written. Downloads there stay out of the libraries, so they are neither
// converted nor cataloged.
func (s *Server) diskDownloadDir(path string) (string, error) {
	full, err := s.Files.Resolve("disk", strings.TrimSpace(path))
	if err != nil {
		return "", errors.New("choose a folder on one of the disks")
	}
	info, err := os.Stat(full)
	if err != nil || !info.IsDir() {
		return "", errors.New("that folder is no longer there")
	}
	probe, err := os.CreateTemp(full, ".livingroom-write-*")
	if err != nil {
		return "", errors.New("that folder cannot be written to")
	}
	probe.Close()
	os.Remove(probe.Name())
	return full, nil
}
