package httpapi

import (
	"errors"
	"io/fs"
	"log/slog"
	"net/http"
	"os"
	"strings"

	"livingroom.cloud/server/internal/videos"
)

func (s *Server) listVideos(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"items":  s.Videos.Items(),
		"ffmpeg": videos.HasFFmpeg(),
	})
}

// streamVideo serves the original file when the browser can play it, or the
// converted copy. ServeContent answers the Range requests a <video> seeks with.
func (s *Server) streamVideo(w http.ResponseWriter, r *http.Request) {
	virtual := r.URL.Query().Get("path")
	full, err := s.Videos.Source(virtual)
	switch {
	case errors.Is(err, videos.ErrNotReady):
		slog.Warn("🎬 video stream not ready", "path", virtual)
		writeJSON(w, http.StatusConflict, map[string]string{"error": "not_ready"})
		return
	case err != nil:
		slog.Warn("🎬 video stream not found", "path", virtual)
		http.NotFound(w, r)
		return
	}
	f, err := os.Open(full)
	if err != nil {
		slog.Warn("🎬 video stream failed", "path", virtual, "err", err)
		http.NotFound(w, r)
		return
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		slog.Warn("🎬 video stream failed", "path", virtual, "err", err)
		http.NotFound(w, r)
		return
	}
	if r.Header.Get("Range") == "" || strings.HasPrefix(r.Header.Get("Range"), "bytes=0-") {
		slog.Info("🎬 video stream", "path", virtual, "file", st.Name(), "size", st.Size())
	}
	w.Header().Set("Content-Type", "video/mp4")
	http.ServeContent(w, r, st.Name(), st.ModTime(), f)
}

func (s *Server) videoPoster(w http.ResponseWriter, r *http.Request) {
	full, err := s.Videos.Poster(r.URL.Query().Get("path"))
	if err != nil {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Cache-Control", "no-cache")
	http.ServeFile(w, r, full)
}

func (s *Server) deleteVideo(w http.ResponseWriter, r *http.Request) {
	virtual := r.URL.Query().Get("path")
	if err := s.Videos.Delete(r.Context(), virtual); err != nil {
		slog.Warn("🗑️ video delete failed", "path", virtual, "err", err)
		status := http.StatusBadGateway
		if errors.Is(err, fs.ErrNotExist) {
			status = http.StatusNotFound
		}
		writeJSON(w, status, map[string]string{"error": "Could not delete the video"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) retryVideo(w http.ResponseWriter, r *http.Request) {
	s.videoAction(w, r, "retry", http.StatusNotFound, s.Videos.Retry)
}

func (s *Server) pauseVideo(w http.ResponseWriter, r *http.Request) {
	s.videoAction(w, r, "pause", http.StatusConflict, s.Videos.Pause)
}

func (s *Server) resumeVideo(w http.ResponseWriter, r *http.Request) {
	s.videoAction(w, r, "resume", http.StatusConflict, s.Videos.Resume)
}

func (s *Server) prioritizeVideo(w http.ResponseWriter, r *http.Request) {
	if s.Videos == nil || !s.Videos.Prioritize(r.URL.Query().Get("path"), r.URL.Query().Get("direction")) {
		writeJSON(w, http.StatusConflict, map[string]string{"error": "Could not change that conversion's order"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) videoAction(w http.ResponseWriter, r *http.Request, verb string, status int, act func(string) bool) {
	virtual := r.URL.Query().Get("path")
	if !act(virtual) {
		slog.Warn("🎬 video "+verb+" failed", "path", virtual, "err", "not_found")
		writeJSON(w, status, map[string]string{"error": "Could not " + verb + " that conversion"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}
