package httpapi

import (
	"bytes"
	"context"
	"errors"
	"log/slog"
	"math"
	"net/http"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"time"

	"livingroom.cloud/server/internal/fsys"
)

// A browser without a decoder for a movie's audio (AC-3 in Chrome, for
// example) plays the picture from /sd/ and the sound from mediaAudio, which
// re-encodes only the audio track to AAC. That keeps the extra traffic to a
// small audio stream instead of a second copy of the file.

const (
	audioBitrate = "160k"
	// The browser gets a head start, then the stream is held to a little
	// faster than playback so it does not crowd out the video on slow Wi-Fi.
	audioBytesPerSecond = 160_000 / 8
	audioBurst          = 10 * audioBytesPerSecond
	audioPace           = 1.5
)

func (s *Server) resolveMedia(w http.ResponseWriter, r *http.Request) (string, bool) {
	fsName := r.URL.Query().Get("fs")
	if fsName == "" {
		fsName = "sd"
	}
	full, err := s.Files.Resolve(fsName, r.URL.Query().Get("path"))
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": fsys.Code(err)})
		return "", false
	}
	st, err := os.Stat(full)
	if err != nil || st.IsDir() {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "not_found"})
		return "", false
	}
	return full, true
}

// probeMedia reports the first audio codec and whether mediaAudio can serve it.
func (s *Server) probeMedia(w http.ResponseWriter, r *http.Request) {
	full, ok := s.resolveMedia(w, r)
	if !ok {
		return
	}
	_, ffmpegErr := exec.LookPath("ffmpeg")
	out := map[string]any{"audio": "", "transcode": ffmpegErr == nil}
	ffprobe, err := exec.LookPath("ffprobe")
	if err != nil {
		writeJSON(w, http.StatusOK, out)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()
	codec, err := exec.CommandContext(ctx, ffprobe,
		"-v", "error",
		"-select_streams", "a:0",
		"-show_entries", "stream=codec_name",
		"-of", "csv=p=0",
		full,
	).Output()
	if err != nil {
		slog.Warn("media probe failed", "path", full, "err", err)
	}
	out["audio"] = strings.TrimSpace(string(codec))
	writeJSON(w, http.StatusOK, out)
}

// mediaAudio streams the first audio track from start seconds as AAC (ADTS).
func (s *Server) mediaAudio(w http.ResponseWriter, r *http.Request) {
	full, ok := s.resolveMedia(w, r)
	if !ok {
		return
	}
	ffmpeg, err := exec.LookPath("ffmpeg")
	if err != nil {
		writeJSON(w, http.StatusNotImplemented, map[string]string{"error": "ffmpeg_missing"})
		return
	}
	start, err := strconv.ParseFloat(r.URL.Query().Get("start"), 64)
	if err != nil || start < 0 || math.IsNaN(start) || math.IsInf(start, 0) {
		start = 0
	}
	cmd := exec.CommandContext(r.Context(), ffmpeg,
		"-nostdin", "-hide_banner", "-loglevel", "error",
		"-ss", strconv.FormatFloat(start, 'f', 3, 64),
		"-i", full,
		"-map", "0:a:0", "-vn", "-sn", "-dn",
		"-ac", "2", "-c:a", "aac", "-b:a", audioBitrate,
		"-f", "adts", "pipe:1",
	)
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "internal"})
		return
	}
	if err := cmd.Start(); err != nil {
		slog.Error("audio transcode failed to start", "path", full, "err", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "transcode_failed"})
		return
	}
	slog.Info("audio transcode", "path", full, "start", start)

	rc := http.NewResponseController(w)
	_ = rc.SetWriteDeadline(time.Time{})
	w.Header().Set("Content-Type", "audio/aac")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusOK)

	buf := make([]byte, 16*1024)
	began := time.Now()
	sent := 0
	for {
		n, readErr := stdout.Read(buf)
		if n > 0 {
			allowed := audioBurst + int(time.Since(began).Seconds()*audioBytesPerSecond*audioPace)
			if over := sent + n - allowed; over > 0 {
				wait := time.Duration(float64(over) / (audioBytesPerSecond * audioPace) * float64(time.Second))
				select {
				case <-time.After(wait):
				case <-r.Context().Done():
				}
			}
			if r.Context().Err() != nil {
				break
			}
			if _, err := w.Write(buf[:n]); err != nil {
				break
			}
			sent += n
			_ = rc.Flush()
		}
		if readErr != nil {
			break
		}
	}
	if err := cmd.Wait(); err != nil && !errors.Is(r.Context().Err(), context.Canceled) {
		slog.Warn("audio transcode ended", "path", full, "err", err, "stderr", strings.TrimSpace(stderr.String()))
	}
}
