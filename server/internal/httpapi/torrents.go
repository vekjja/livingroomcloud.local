package httpapi

import (
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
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
	// The folder is checked, and made when it is missing, so a download
	// started next has somewhere to go.
	if _, err := s.downloadDir(r.URL.Query().Get("dir")); err != nil {
		slog.Warn("🧲 torrent folder rejected", "dir", r.URL.Query().Get("dir"), "err", err)
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	items, err := s.Torrents.Downloads(r.Context())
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

// torrentFiles lists the files of one download with their progress.
func (s *Server) torrentFiles(w http.ResponseWriter, r *http.Request) {
	if s.Torrents == nil || !s.Torrents.Configured() {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "qBittorrent is not configured"})
		return
	}
	files, err := s.Torrents.Files(r.Context(), r.URL.Query().Get("hash"))
	if err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"files": files})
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
		Files []int  `json:"files"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "missing torrent"})
		return
	}
	dir, err := s.downloadDir(body.Dir)
	if err != nil {
		slog.Warn("🧲 torrent folder rejected", "dir", body.Dir, "err", err)
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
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
	// direction is "up", "down", or "top", or "before" to put the download
	// right ahead of the one named by before (last when that is empty).
	var body struct {
		Hash      string `json:"hash"`
		Direction string `json:"direction"`
		Before    string `json:"before"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "missing torrent"})
		return
	}
	var err error
	if body.Direction == "before" {
		err = s.Torrents.MoveBefore(r.Context(), body.Hash, body.Before)
	} else {
		err = s.Torrents.Prioritize(r.Context(), body.Hash, body.Direction)
	}
	if err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

// downloadDir checks the folder a download is saved to and returns its
// real path. Empty means the video library. A download for a library goes to
// the USB drive picked for it while that is plugged in.
//
// A folder in a library is created when it is missing. The video scanner
// watches that tree, so a finished download is converted and cataloged
// with the files already there. Any other folder was picked in the file
// browser: it has to exist on one of the disks and be writable, and what
// is saved there is neither converted nor cataloged.
func (s *Server) downloadDir(dir string) (string, error) {
	dir = strings.TrimSpace(dir)
	if dir == "" && s.Videos != nil {
		dir = s.Videos.Virtual
	}
	if dir == "" {
		return "", errors.New("choose a folder")
	}
	full, err := s.resolve(dir)
	if err != nil {
		return "", errors.New("choose a folder on one of the disks")
	}
	if s.Videos != nil && filepath.Clean(full) == filepath.Clean(s.Videos.Root) {
		if drive := s.driveDownloadDir(); drive != "" {
			full = drive
		}
	}
	if s.Music != nil && filepath.Clean(full) == filepath.Clean(s.Music.Root()) {
		if drive := s.driveMusicDir(); drive != "" {
			full = drive
		}
	}
	if s.inLibrary(full) {
		if err := os.MkdirAll(full, 0o755); err != nil {
			return "", errors.New("that folder cannot be written to")
		}
		return full, nil
	}
	info, err := os.Stat(full)
	if err != nil || !info.IsDir() {
		return "", errors.New("that folder is no longer there")
	}
	if !writable(full) {
		return "", errors.New("that folder cannot be written to")
	}
	return full, nil
}

func (s *Server) inLibrary(full string) bool {
	for _, lib := range s.Files.Paths() {
		if contains(lib, full) {
			return true
		}
	}
	return s.onDriveFolder(full)
}
