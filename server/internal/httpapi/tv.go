package httpapi

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"image/jpeg"
	"io"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"livingroom.cloud/server/internal/cast"
	"livingroom.cloud/server/internal/tv"
	"livingroom.cloud/server/internal/videos"
)

// newTV prepares the remote control for the screen plugged into the device.
// It only finds a TV on a device that was provisioned with one.
func (s *Server) newTV(layout Layout) *tv.Player {
	player := &tv.Player{
		Socket:   layout.TVSocket,
		State:    filepath.Join(s.Data, "tv", "playing.json"),
		Resolve:  s.tvFile,
		Progress: s.tvProgress,
		Heard: func(path string) {
			if err := s.Music.NotePlayed(path); err != nil {
				slog.Debug("📺 could not record the song the TV played", "path", path, "err", err)
			}
		},
	}
	splash, err := tv.WriteSplash(filepath.Join(s.Data, "tv"))
	if err != nil {
		slog.Warn("📺 could not prepare the TV logo", "err", err)
	}
	player.Splash = splash
	player.Wallpaper = filepath.Join(s.Data, "tv", "wallpaper.jpg")
	player.ModeFile = tv.DefaultModeFile
	player.SlidesFile = filepath.Join(s.Data, "tv", "pictures.json")
	// A folder of pictures is any folder the file browser can open.
	player.Folder = s.resolve
	return player
}

// The wallpaper is a picture the owner chose for the TV to show in place of
// the logo. The dashboard sends it as a JPEG it has already made small
// enough for a TV, so a picture over these limits is not one of its own.
const (
	maxWallpaperBytes = 8 << 20
	maxWallpaperSide  = 4096
)

// tvWallpaper serves what the TV shows while nothing plays, for the preview
// in Settings: the wallpaper, or the logo.
func (s *Server) tvWallpaper(w http.ResponseWriter, r *http.Request) {
	file := s.TV.Picture()
	if file == "" {
		http.NotFound(w, r)
		return
	}
	// The address carries the time the picture was chosen, so a new picture
	// has a new address. The logo was never chosen, and an update can change
	// it. A dashboard from before that was thought of asks for it as 0.
	if v := r.URL.Query().Get("v"); v != "" && v != "0" {
		w.Header().Set("Cache-Control", "private, max-age=31536000, immutable")
	} else {
		w.Header().Set("Cache-Control", "no-cache")
	}
	http.ServeFile(w, r, file)
}

func (s *Server) setTVWallpaper(w http.ResponseWriter, r *http.Request) {
	data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxWallpaperBytes))
	if err != nil {
		writeJSON(w, http.StatusRequestEntityTooLarge, map[string]string{"error": "That picture is too large"})
		return
	}
	config, err := jpeg.DecodeConfig(bytes.NewReader(data))
	if err != nil || config.Width <= 0 || config.Height <= 0 || config.Width > maxWallpaperSide || config.Height > maxWallpaperSide {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "The TV cannot show that picture"})
		return
	}
	// Written beside it and moved into place, so mpv never opens half a file.
	target := s.TV.Wallpaper
	err = os.MkdirAll(filepath.Dir(target), 0o755)
	if err == nil {
		err = os.WriteFile(target+".new", data, 0o644)
	}
	if err == nil {
		err = os.Rename(target+".new", target)
	}
	if err != nil {
		slog.Warn("📺 could not save the TV wallpaper", "err", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "The picture could not be saved"})
		return
	}
	slog.Info("📺 TV wallpaper changed", "width", config.Width, "height", config.Height, "bytes", len(data))
	s.TV.ShowPicture(r.Context())
	writeJSON(w, http.StatusOK, s.screen(r.Context()))
}

func (s *Server) resetTVWallpaper(w http.ResponseWriter, r *http.Request) {
	if err := os.Remove(s.TV.Wallpaper); err != nil && !errors.Is(err, os.ErrNotExist) {
		slog.Warn("📺 could not remove the TV wallpaper", "err", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "The picture could not be removed"})
		return
	}
	slog.Info("📺 TV wallpaper removed")
	s.TV.ShowPicture(r.Context())
	writeJSON(w, http.StatusOK, s.screen(r.Context()))
}

// tvFile is the file on disk for a path the dashboard asked the TV to play.
// A video goes out as it arrived when the library still has that file, and
// as the MP4 a browser gets otherwise.
func (s *Server) tvFile(kind, path string) (string, error) {
	path = strings.TrimSpace(path)
	full := ""
	if kind == tv.KindVideo && s.Videos != nil {
		full, _ = s.Videos.TVSource(path)
	}
	if full == "" {
		var err error
		if full, err = s.resolve(path); err != nil {
			return "", err
		}
	}
	if !tv.Plays(kind, full) {
		return "", errors.New("not a file the TV plays")
	}
	if info, err := os.Stat(full); err == nil && info.IsDir() {
		return "", errors.New("not a file")
	}
	return full, nil
}

// tvProgress keeps the resume point of a video that plays on the TV, by the
// same rule the browser's player follows: the last seconds count as the end.
func (s *Server) tvProgress(path string, seconds, duration float64, finished bool) {
	if s.Videos == nil || path == "" {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	// Watched to the end, or as good as: it is recorded as watched and is
	// no longer something to continue.
	if finished || videos.Finished(seconds, duration) {
		if err := s.Videos.MarkWatched(ctx, path); err != nil {
			slog.Debug("📺 could not record what the TV played as watched", "path", path, "err", err)
		}
		return
	}
	at := int(seconds)
	if at < 1 {
		return
	}
	if err := s.Videos.RememberWatch(ctx, path, at); err != nil {
		slog.Debug("📺 could not save the TV's watch position", "path", path, "err", err)
	}
}

func (s *Server) tvStatus(w http.ResponseWriter, r *http.Request) {
	writePolledJSON(w, r, s.screen(r.Context()))
}

// tvPlay plays a list on the TV, or on a device of the network when the
// request names one. "tv" names the TV. A request that names nothing goes
// where something plays already, so that what is picked next follows it.
func (s *Server) tvPlay(w http.ResponseWriter, r *http.Request) {
	var req struct {
		tv.PlayRequest
		Device string `json:"device"`
	}
	if err := readJSON(r, 4<<20, &req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "The TV did not understand that"})
		return
	}
	device := req.Device
	if now, live := s.Cast.Status(); live && device == "" {
		device = now.Device.ID
	}
	var err error
	if device != "" && device != "tv" {
		err = s.castPlay(r.Context(), device, req.PlayRequest)
	} else {
		s.Cast.Forget()
		if err = s.TV.Play(r.Context(), req.PlayRequest); err == nil {
			// It plays on the TV now, and not on a device as well.
			s.Cast.Stop(r.Context())
		}
	}
	if err != nil {
		s.tvRefused(w, err)
		return
	}
	writeJSON(w, http.StatusOK, s.screen(r.Context()))
}

func (s *Server) tvControl(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Action string          `json:"action"`
		Value  json.RawMessage `json:"value"`
	}
	if err := readJSON(r, 1<<16, &req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "The TV did not understand that"})
		return
	}
	var err error
	// The buttons steer what plays. The resolution is the TV's own.
	if s.Cast.Live() && req.Action != "resolution" {
		err = s.Cast.Control(r.Context(), req.Action, req.Value)
	} else {
		err = s.TV.Control(r.Context(), req.Action, req.Value)
	}
	if err != nil {
		s.tvRefused(w, err)
		return
	}
	writeJSON(w, http.StatusOK, s.screen(r.Context()))
}

func (s *Server) tvRefused(w http.ResponseWriter, err error) {
	status := http.StatusConflict
	if errors.Is(err, tv.ErrUnavailable) {
		status = http.StatusServiceUnavailable
	}
	message := "The TV could not do that"
	var problem tv.Problem
	var refusal cast.Problem
	if errors.As(err, &problem) {
		message = string(problem)
	} else if errors.As(err, &refusal) {
		message = string(refusal)
	}
	writeJSON(w, status, map[string]string{"error": message})
}

// setTVPictures chooses a folder on the device whose pictures the idle TV
// shows, and how they follow each other. An empty folder turns that off.
func (s *Server) setTVPictures(w http.ResponseWriter, r *http.Request) {
	var req tv.Slideshow
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<16)).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "The TV did not understand that"})
		return
	}
	if err := s.TV.SetSlideshow(r.Context(), req); err != nil {
		var problem tv.Problem
		if errors.As(err, &problem) {
			writeJSON(w, http.StatusConflict, map[string]string{"error": string(problem)})
			return
		}
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "The setting could not be saved"})
		return
	}
	writeJSON(w, http.StatusOK, s.screen(r.Context()))
}
