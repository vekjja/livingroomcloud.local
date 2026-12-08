package httpapi

import (
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"

	"livingroom.cloud/server/internal/music"
)

// listMusic answers with every song. The dashboard asks every few seconds,
// and is told when nothing has changed.
func (s *Server) listMusic(w http.ResponseWriter, r *http.Request) {
	writePolledJSON(w, r, s.Music.Status())
}

// keptMusic answers with what was made of the songs: the liked ones, the
// playlists and what was played last. It is apart from the songs, so that
// liking one does not send the whole list again.
func (s *Server) keptMusic(w http.ResponseWriter, r *http.Request) {
	writePolledJSON(w, r, s.Music.Kept())
}

// musicCover sends the cover of a song, or with size=small the little one a
// list shows. A cover is named after what is in the picture, so the one
// behind a name never changes.
func (s *Server) musicCover(w http.ResponseWriter, r *http.Request) {
	find := s.Music.Cover
	if r.URL.Query().Get("size") == "small" {
		find = s.Music.Thumb
	}
	file, err := find(r.URL.Query().Get("id"))
	if err != nil {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Cache-Control", "private, max-age=31536000, immutable")
	http.ServeFile(w, r, file)
}

// musicChange is every change to the liked songs and the playlists. They
// all read a small request and answer whether it was done.
func musicChange[T any](s *Server, act func(req T) (any, error)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var req T
		if err := json.NewDecoder(io.LimitReader(r.Body, 4<<20)).Decode(&req); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Could not understand that"})
			return
		}
		done, err := act(req)
		var problem music.Problem
		switch {
		case errors.As(err, &problem):
			writeJSON(w, http.StatusConflict, map[string]string{"error": string(problem)})
		case err != nil:
			slog.Warn("🎵 music change failed", "path", r.URL.Path, "err", err)
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "Could not save that"})
		case done != nil:
			writeJSON(w, http.StatusOK, done)
		default:
			writeJSON(w, http.StatusOK, map[string]any{"ok": true})
		}
	}
}

type songRequest struct {
	Path  string `json:"path"`
	Liked bool   `json:"liked"`
}

type playlistRequest struct {
	ID    string   `json:"id"`
	Name  string   `json:"name"`
	Song  string   `json:"song"`
	Songs []string `json:"songs"`
}

func (s *Server) musicRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/music", s.authed(s.listMusic))
	mux.HandleFunc("GET /api/music/kept", s.authed(s.keptMusic))
	mux.HandleFunc("GET /api/music/cover", s.authed(s.musicCover))
	change := func(path string, handler http.HandlerFunc) {
		mux.HandleFunc("POST /api/music/"+path, s.authed(handler))
	}
	change("like", musicChange(s, func(req songRequest) (any, error) {
		return nil, s.Music.Like(req.Path, req.Liked)
	}))
	change("played", musicChange(s, func(req songRequest) (any, error) {
		return nil, s.Music.NotePlayed(req.Path)
	}))
	change("playlists", musicChange(s, func(req playlistRequest) (any, error) {
		made, err := s.Music.NewPlaylist(req.Name, req.Songs)
		return map[string]any{"playlist": made}, err
	}))
	change("playlists/rename", musicChange(s, func(req playlistRequest) (any, error) {
		return nil, s.Music.RenamePlaylist(req.ID, req.Name)
	}))
	change("playlists/delete", musicChange(s, func(req playlistRequest) (any, error) {
		return nil, s.Music.DeletePlaylist(req.ID)
	}))
	change("playlists/add", musicChange(s, func(req playlistRequest) (any, error) {
		added, err := s.Music.AddToPlaylist(req.ID, req.Songs)
		return map[string]any{"added": added}, err
	}))
	change("playlists/remove", musicChange(s, func(req playlistRequest) (any, error) {
		return nil, s.Music.RemoveFromPlaylist(req.ID, req.Song)
	}))
}
