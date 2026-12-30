package httpapi

import (
	"context"
	"errors"
	"io/fs"
	"log/slog"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"livingroom.cloud/server/internal/videos"
)

func (s *Server) listVideos(w http.ResponseWriter, r *http.Request) {
	items := s.Videos.Items()
	// The resume point rides with the list so pressing a video can open
	// straight to that time. A failed lookup leaves it off and the player
	// asks for the one video it is opening.
	if pos, err := s.Videos.WatchAll(r.Context()); err != nil {
		slog.Warn("🎬 could not read resume positions", "err", err)
	} else {
		for i := range items {
			mark := pos[items[i].Path]
			n := mark.Seconds
			items[i].Resume = &n
			if !mark.At.IsZero() {
				items[i].WatchedAt = mark.At.UnixMilli()
			}
		}
	}
	if seen, err := s.Videos.WatchedAll(r.Context()); err != nil {
		slog.Warn("🎬 could not read which videos were watched", "err", err)
	} else {
		for i := range items {
			if at, ok := seen[items[i].Path]; ok {
				items[i].Watched = true
				items[i].WatchedAt = max(items[i].WatchedAt, at.UnixMilli())
			}
		}
	}
	carryWatched(items)
	writePolledJSON(w, r, map[string]any{
		"items":  items,
		"ffmpeg": videos.HasFFmpeg(),
	})
}

// carryWatched has a video that the library has more than once be as far
// as the copy of it that was watched last. The library lists one copy, and
// which one that is changes when a drive is unplugged.
func carryWatched(items []videos.Item) {
	at := make(map[string]int, len(items))
	for i := range items {
		at[items[i].Path] = i
	}
	for i := range items {
		copy := &items[i]
		best, ok := at[copy.CopyOf]
		if copy.CopyOf == "" || !ok || copy.WatchedAt <= items[best].WatchedAt {
			continue
		}
		items[best].Resume, items[best].WatchedAt, items[best].Watched = copy.Resume, copy.WatchedAt, copy.Watched
	}
}

// streamVideo serves the original file when the browser can play it, or the
// converted copy. ServeContent answers the Range requests a <video> seeks with.
//
// original=1 asks for the file as it arrived, for a video that has not been
// converted. A browser that can play its picture plays that, and decodes
// sound it cannot play itself on its own. The dashboard asks for it only
// when it has checked that it can.
func (s *Server) streamVideo(w http.ResponseWriter, r *http.Request) {
	virtual := r.URL.Query().Get("path")
	audio, _ := strconv.Atoi(r.URL.Query().Get("audio"))
	original := r.URL.Query().Get("original") == "1"
	var full string
	var err error
	if original {
		full, err = s.Videos.TVSource(virtual)
	} else {
		full, err = s.Videos.Playable(r.Context(), virtual, audio)
	}
	switch {
	case errors.Is(err, videos.ErrNotReady):
		slog.Warn("🎬 video stream not ready", "path", virtual)
		writeJSON(w, http.StatusConflict, map[string]string{"error": "not_ready"})
		return
	case errors.Is(err, videos.ErrNeedsConvert):
		// The dashboard asks for the conversion before it asks for this.
		writeJSON(w, http.StatusConflict, map[string]string{"error": "needs_convert"})
		return
	case err != nil:
		slog.Warn("🎬 video stream failed", "path", virtual, "audio", audio, "err", err)
		http.NotFound(w, r)
		return
	}
	f, err := os.Open(full)
	if err != nil {
		slog.Warn("🎬 video stream failed", "path", virtual, "err", err)
		http.NotFound(w, r)
		return
	}
	st, err := f.Stat()
	if err != nil {
		f.Close()
		slog.Warn("🎬 video stream failed", "path", virtual, "err", err)
		http.NotFound(w, r)
		return
	}
	// NewPlayReader closes f. When the index is already at the front this is
	// the file itself, so the kernel can hand the bytes to the socket.
	// The browser keeps that index and seeks with Range requests. ServeContent
	// answers those, including a 304 when the cached copy is still current.
	src := videos.NewPlayReader(f, st)
	defer src.Close()
	if ranged := r.Header.Get("Range"); ranged == "" || strings.HasPrefix(ranged, "bytes=0-") {
		slog.Info("🎬 video stream", "path", virtual, "file", st.Name(), "size", st.Size())
	}
	w.Header().Set("Content-Type", videoType(full))
	w.Header().Set("Cache-Control", "private, max-age=604800")
	// The tag changes when the file does. A browser resuming a download it
	// already holds part of sends it back, and gets the rest only if the
	// file is still the same one.
	w.Header().Set("ETag", `"`+strconv.FormatInt(st.Size(), 36)+"-"+strconv.FormatInt(st.ModTime().UnixNano(), 36)+`"`)
	http.ServeContent(w, r, st.Name(), st.ModTime(), src)
}

func (s *Server) videoTracks(w http.ResponseWriter, r *http.Request) {
	if s.Videos == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "Could not read the tracks"})
		return
	}
	tracks, err := s.Videos.Tracks(r.Context(), r.URL.Query().Get("path"))
	if err != nil {
		status := http.StatusBadGateway
		if errors.Is(err, fs.ErrNotExist) {
			status = http.StatusNotFound
		}
		writeJSON(w, status, map[string]string{"error": "Could not read the tracks"})
		return
	}
	writeJSON(w, http.StatusOK, tracks)
}

func (s *Server) videoSubtitles(w http.ResponseWriter, r *http.Request) {
	if s.Videos == nil {
		http.NotFound(w, r)
		return
	}
	index, _ := strconv.Atoi(r.URL.Query().Get("index"))
	full, err := s.Videos.SubtitleFile(r.Context(), r.URL.Query().Get("path"), index)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", "text/vtt")
	w.Header().Set("Cache-Control", "no-cache")
	http.ServeFile(w, r, full)
}

// videoPoster sends a picture of the library. small=1 asks for the small
// copy of it, which is what a list shows.
func (s *Server) videoPoster(w http.ResponseWriter, r *http.Request) {
	find := s.Videos.Poster
	if r.URL.Query().Get("small") != "" {
		find = s.Videos.Thumb
	}
	full, err := find(r.URL.Query().Get("path"))
	if err != nil {
		http.NotFound(w, r)
		return
	}
	// The library asks with the picture's modified time in the address. A new
	// picture gets a new address, so this one never has to be asked for again.
	if r.URL.Query().Get("v") != "" {
		w.Header().Set("Cache-Control", "private, max-age=31536000, immutable")
	} else {
		w.Header().Set("Cache-Control", "no-cache")
	}
	http.ServeFile(w, r, full)
}

func (s *Server) renameVideo(w http.ResponseWriter, r *http.Request) {
	s.videoIdentity(w, r, "rename", s.Videos.Rename)
}

func (s *Server) refreshVideo(w http.ResponseWriter, r *http.Request) {
	s.videoIdentity(w, r, "metadata", s.Videos.Refresh)
}

func (s *Server) videoIdentity(w http.ResponseWriter, r *http.Request, verb string, act func(ctx context.Context, path, title string, year int) (string, error)) {
	if s.Videos == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "Could not " + verb + " that video"})
		return
	}
	year, _ := strconv.Atoi(r.URL.Query().Get("year"))
	next, err := act(r.Context(), r.URL.Query().Get("path"), r.URL.Query().Get("title"), year)
	if err != nil {
		slog.Warn("🎬 video "+verb+" failed", "path", r.URL.Query().Get("path"), "err", err)
		status := http.StatusBadGateway
		if errors.Is(err, fs.ErrNotExist) {
			status = http.StatusNotFound
		}
		writeJSON(w, status, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "path": next})
}

func (s *Server) renameVideoGroup(w http.ResponseWriter, r *http.Request) {
	s.videoGroup(w, r, "rename", func(ctx context.Context, title string, season, year int) error {
		return s.Videos.RenameGroup(ctx, title, r.URL.Query().Get("name"), year, season)
	})
}

func (s *Server) refreshVideoGroup(w http.ResponseWriter, r *http.Request) {
	s.videoGroup(w, r, "metadata", func(ctx context.Context, title string, season, year int) error {
		return s.Videos.RefreshGroup(ctx, title, year, season)
	})
}

func (s *Server) deleteVideoGroup(w http.ResponseWriter, r *http.Request) {
	s.videoGroup(w, r, "delete", func(ctx context.Context, title string, season, _ int) error {
		return s.Videos.DeleteGroup(ctx, title, season)
	})
}

// convertVideoGroup queues the episodes of a show, or of one season, that a
// browser cannot play yet. The answer says how many joined the line.
func (s *Server) convertVideoGroup(w http.ResponseWriter, r *http.Request) {
	if s.Videos == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "The video library is not available"})
		return
	}
	title := r.URL.Query().Get("title")
	season, _ := strconv.Atoi(r.URL.Query().Get("season"))
	// Each episode is looked at before it is queued, which takes a while for a
	// long season. A page that is closed meanwhile must not leave half of it.
	ctx := context.WithoutCancel(r.Context())
	done, err := s.Videos.ConvertGroup(ctx, title, season, r.URL.Query().Get("keep") == "1")
	switch {
	case errors.Is(err, fs.ErrNotExist):
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "Those episodes are not in the library"})
	case errors.Is(err, videos.ErrNoFFmpeg):
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "This device cannot convert videos: ffmpeg is not installed"})
	case err != nil:
		slog.Warn("🎬 could not queue the episodes", "title", title, "season", season, "err", err)
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": "Those episodes could not be queued for converting"})
	default:
		writeJSON(w, http.StatusOK, done)
	}
}

func (s *Server) videoGroup(w http.ResponseWriter, r *http.Request, verb string, act func(ctx context.Context, title string, season, year int) error) {
	if s.Videos == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "Could not " + verb + " that show"})
		return
	}
	season, _ := strconv.Atoi(r.URL.Query().Get("season"))
	year, _ := strconv.Atoi(r.URL.Query().Get("year"))
	err := act(r.Context(), r.URL.Query().Get("title"), season, year)
	if err != nil {
		slog.Warn("🎬 video group "+verb+" failed", "title", r.URL.Query().Get("title"), "season", season, "err", err)
		status := http.StatusBadGateway
		if errors.Is(err, fs.ErrNotExist) {
			status = http.StatusNotFound
		}
		writeJSON(w, status, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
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

// pickVideo makes one copy of a video that is here more than once the one
// the library lists and plays.
func (s *Server) pickVideo(w http.ResponseWriter, r *http.Request) {
	virtual := r.URL.Query().Get("path")
	if err := s.Videos.Pick(virtual); err != nil {
		slog.Warn("🎬 could not pick the copy to watch", "path", virtual, "err", err)
		status := http.StatusInternalServerError
		if errors.Is(err, videos.ErrNoCopies) {
			status = http.StatusNotFound
		}
		writeJSON(w, status, map[string]string{"error": "Could not pick that copy"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) videoProgress(w http.ResponseWriter, r *http.Request) {
	if s.Videos == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "Could not save the watch position"})
		return
	}
	path := strings.TrimSpace(r.URL.Query().Get("path"))
	if path == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "missing path"})
		return
	}
	if r.Method == http.MethodGet {
		seconds, err := s.Videos.Watch(r.Context(), path)
		if err != nil {
			slog.Warn("🎬 could not read the watch position", "path", path, "err", err)
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "Could not read the watch position"})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"seconds": seconds})
		return
	}
	// watched=1: the player got to the end of it. That is recorded, and the
	// place in the video is forgotten.
	if r.URL.Query().Get("watched") == "1" {
		if err := s.Videos.MarkWatched(r.Context(), path); err != nil {
			slog.Warn("🎬 could not record the video as watched", "path", path, "err", err)
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "Could not save the watch position"})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true})
		return
	}
	seconds, _ := strconv.Atoi(r.URL.Query().Get("seconds"))
	if err := s.Videos.RememberWatch(r.Context(), path, seconds); err != nil {
		slog.Warn("🎬 could not save the watch position", "path", path, "seconds", seconds, "err", err)
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "Could not save the watch position"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) switchVideoAudio(w http.ResponseWriter, r *http.Request) {
	if s.Videos == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "Could not switch the audio"})
		return
	}
	audio, _ := strconv.Atoi(r.URL.Query().Get("audio"))
	err := s.Videos.QueueAudio(r.Context(), r.URL.Query().Get("path"), audio)
	if err != nil {
		slog.Warn("🎬 audio switch rejected", "path", r.URL.Query().Get("path"), "audio", audio, "err", err)
		writeJSON(w, http.StatusConflict, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

// convertVideo queues a video that is in the library as it arrived, so a
// browser can play it. The answer names the path it will have when done.
func (s *Server) convertVideo(w http.ResponseWriter, r *http.Request) {
	if s.Videos == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "The video library is not available"})
		return
	}
	virtual := r.URL.Query().Get("path")
	// keep=1 leaves the file as it arrived beside the MP4, for the TV.
	keep := r.URL.Query().Get("keep") == "1"
	target, err := s.Videos.Convert(r.Context(), virtual, keep)
	switch {
	case errors.Is(err, fs.ErrNotExist):
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "That video is not in the library"})
	case errors.Is(err, videos.ErrNotReady):
		writeJSON(w, http.StatusConflict, map[string]string{"error": "That video is not ready yet"})
	case errors.Is(err, videos.ErrNoFFmpeg):
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "This device cannot convert videos: ffmpeg is not installed"})
	case err != nil:
		slog.Warn("🎬 could not queue the conversion", "path", virtual, "err", err)
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": "That video could not be queued for converting"})
	default:
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "path": target})
	}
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

// prioritizeVideo moves a video in the conversion queue: one place up or
// down, to the top, or, with direction=before, right ahead of the video
// named by "before" (last when that is empty).
func (s *Server) prioritizeVideo(w http.ResponseWriter, r *http.Request) {
	query := r.URL.Query()
	moved := false
	if s.Videos != nil {
		if query.Get("direction") == "before" {
			moved = s.Videos.MoveBefore(query.Get("path"), query.Get("before"))
		} else {
			moved = s.Videos.Prioritize(query.Get("path"), query.Get("direction"))
		}
	}
	if !moved {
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

// videoType is the content type of a video file, by its ending. Browsers
// look at the file itself, but name it right all the same.
func videoType(file string) string {
	switch strings.ToLower(filepath.Ext(file)) {
	case ".mkv":
		return "video/x-matroska"
	case ".webm":
		return "video/webm"
	case ".mov":
		return "video/quicktime"
	case ".avi":
		return "video/x-msvideo"
	case ".ts", ".m2ts":
		return "video/mp2t"
	}
	return "video/mp4"
}

// repackageVideo sends a video that has not been converted as fragmented
// MP4, from ?t= seconds in: its picture as it is and its sound as AAC. It
// is one answer that lasts as long as the browser keeps reading, and ends
// when the browser seeks elsewhere or closes.
func (s *Server) repackageVideo(w http.ResponseWriter, r *http.Request) {
	query := r.URL.Query()
	virtual := query.Get("path")
	start, _ := strconv.ParseFloat(query.Get("t"), 64)
	if start < 0 || math.IsNaN(start) || math.IsInf(start, 0) {
		start = 0
	}
	audio := -1
	if raw := query.Get("audio"); raw != "" {
		if n, err := strconv.Atoi(raw); err == nil {
			audio = n
		}
	}
	// Over the relay a browser that is not reading leaves a write waiting,
	// and one that then goes away would leave it waiting for minutes. The
	// deadline ends that write when the request is over.
	control := http.NewResponseController(w)
	release := context.AfterFunc(r.Context(), func() { _ = control.SetWriteDeadline(time.Now()) })
	defer release()
	started := false
	// A cast device plays the stream from its beginning, so it is sent one
	// that counts its time from there.
	repackage := s.Videos.Repackage
	if query.Get("zero") == "1" {
		repackage = s.Videos.RepackageFromZero
	}
	err := repackage(r.Context(), virtual, start, audio, flushing{w, control}, func() {
		started = true
		w.Header().Set("Content-Type", "video/mp4")
		w.Header().Set("Cache-Control", "no-store")
		w.WriteHeader(http.StatusOK)
	})
	if err == nil || started {
		if err != nil {
			slog.Warn("🎬 repackaging stopped", "path", virtual, "err", err)
		}
		return
	}
	switch {
	case errors.Is(err, videos.ErrNoRepackage), errors.Is(err, videos.ErrNoFFmpeg):
		writeJSON(w, http.StatusConflict, map[string]string{"error": "needs_convert"})
	default:
		slog.Warn("🎬 repackaging failed", "path", virtual, "err", err)
		http.NotFound(w, r)
	}
}

// flushing sends each piece on as it is written, so the browser has the
// start of the video while the rest is still being read.
type flushing struct {
	w       http.ResponseWriter
	control *http.ResponseController
}

func (f flushing) Write(b []byte) (int, error) {
	n, err := f.w.Write(b)
	_ = f.control.Flush()
	return n, err
}
