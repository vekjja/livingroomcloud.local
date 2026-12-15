package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"slices"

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

// musicLyrics answers with the words of a song, which may be none.
func (s *Server) musicLyrics(w http.ResponseWriter, r *http.Request) {
	path := r.URL.Query().Get("path")
	lyrics, err := s.Music.Lyrics(r.Context(), path)
	switch {
	case errors.Is(err, os.ErrNotExist):
		http.NotFound(w, r)
	case err != nil:
		slog.Warn("🎤 could not look for the lyrics", "path", path, "err", err)
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "Could not look for the lyrics just now"})
	default:
		writeJSON(w, http.StatusOK, lyrics)
	}
}

// musicChange is every change to the music and what is kept about it. They
// all read a small request and answer whether it was done.
func musicChange[T any](act func(ctx context.Context, req T) (any, error)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var req T
		if err := json.NewDecoder(io.LimitReader(r.Body, 4<<20)).Decode(&req); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Could not understand that"})
			return
		}
		done, err := act(r.Context(), req)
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

// nameRequest puts right what songs are called.
type nameRequest struct {
	Songs  []string `json:"songs"`
	Title  string   `json:"title"`
	Artist string   `json:"artist"`
	Album  string   `json:"album"`
	Year   int      `json:"year"`
}

// deleteMusic deletes songs: one, or all of an album or an artist. A song
// that belongs to a download that is under way is the download's.
func (s *Server) deleteMusic(ctx context.Context, songs []string) (any, error) {
	if s.Torrents != nil {
		if held, err := s.Torrents.UnfinishedPaths(ctx); err == nil {
			for _, path := range songs {
				if slices.Contains(held, filepath.Clean(path)) {
					return nil, music.Problem("Some of it is still downloading. Delete it once that is done, or delete the download")
				}
			}
		}
	}
	deleted, err := s.Music.Delete(songs)
	return map[string]any{"deleted": deleted}, err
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
	mux.HandleFunc("GET /api/music/lyrics", s.authed(s.musicLyrics))
	change := func(path string, handler http.HandlerFunc) {
		mux.HandleFunc("POST /api/music/"+path, s.authed(handler))
	}
	change("like", musicChange(func(_ context.Context, req songRequest) (any, error) {
		return nil, s.Music.Like(req.Path, req.Liked)
	}))
	change("played", musicChange(func(_ context.Context, req songRequest) (any, error) {
		return nil, s.Music.NotePlayed(req.Path)
	}))
	change("playlists", musicChange(func(_ context.Context, req playlistRequest) (any, error) {
		made, err := s.Music.NewPlaylist(req.Name, req.Songs)
		return map[string]any{"playlist": made}, err
	}))
	change("playlists/rename", musicChange(func(_ context.Context, req playlistRequest) (any, error) {
		return nil, s.Music.RenamePlaylist(req.ID, req.Name)
	}))
	change("playlists/delete", musicChange(func(_ context.Context, req playlistRequest) (any, error) {
		return nil, s.Music.DeletePlaylist(req.ID)
	}))
	change("playlists/add", musicChange(func(_ context.Context, req playlistRequest) (any, error) {
		added, err := s.Music.AddToPlaylist(req.ID, req.Songs)
		return map[string]any{"added": added}, err
	}))
	change("playlists/arrange", musicChange(func(_ context.Context, req playlistRequest) (any, error) {
		return nil, s.Music.ArrangePlaylist(req.ID, req.Songs)
	}))
	// The songs themselves are an admin's, as the videos are.
	mux.HandleFunc("POST /api/music/rename", s.admin(musicChange(func(_ context.Context, req nameRequest) (any, error) {
		return nil, s.Music.Rename(req.Songs, music.Edit{Title: req.Title, Artist: req.Artist, Album: req.Album, Year: req.Year})
	})))
	mux.HandleFunc("POST /api/music/delete", s.admin(musicChange(func(ctx context.Context, req nameRequest) (any, error) {
		return s.deleteMusic(ctx, req.Songs)
	})))
	change("playlists/remove", musicChange(func(_ context.Context, req playlistRequest) (any, error) {
		return nil, s.Music.RemoveFromPlaylist(req.ID, req.Song)
	}))
}
