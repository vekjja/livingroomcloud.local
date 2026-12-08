package httpapi

import (
	"cmp"
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"

	"livingroom.cloud/server/internal/suggest"
	"livingroom.cloud/server/internal/videos"
)

// watchedTitles is the films and shows somebody watched or started, the
// latest first. A show is one of them, whichever episodes were watched.
func (s *Server) watchedTitles(ctx context.Context) []suggest.Watched {
	marks, err := s.Videos.WatchAll(ctx)
	if err != nil {
		slog.Debug("✨ could not read the resume positions", "err", err)
	}
	done, err := s.Videos.WatchedAll(ctx)
	if err != nil {
		slog.Debug("✨ could not read which videos were watched", "err", err)
	}
	return watchedIn(s.Videos.Items(), marks, done)
}

func watchedIn(items []videos.Item, marks map[string]videos.WatchMark, done map[string]time.Time) []suggest.Watched {
	titles := map[string]*suggest.Watched{}
	// The last episode there is of each show.
	last := map[string]videos.Item{}
	for _, item := range items {
		title := strings.TrimSpace(item.Title)
		if title == "" {
			continue
		}
		about := suggest.About{Kind: suggest.Movie, Title: title, Year: item.Year, IMDb: item.IMDbID}
		key := strings.ToLower(title) + "\x00" + strconv.Itoa(item.Year)
		if item.Season > 0 {
			// The number an episode has at IMDb is not the show's.
			about = suggest.About{Kind: suggest.Show, Title: title, Year: item.Year}
			key = strings.ToLower(title)
			if was := last[key]; item.Season > was.Season || (item.Season == was.Season && item.Episode > was.Episode) {
				last[key] = item
			}
		}
		at := marks[item.Path].At
		finished, through := done[item.Path]
		if finished.After(at) {
			at = finished
		}
		if at.IsZero() {
			continue
		}
		if titles[key] == nil {
			titles[key] = &suggest.Watched{About: about}
		}
		if at.After(titles[key].At) {
			titles[key].At = at
		}
		titles[key].Done = titles[key].Done || (about.Kind == suggest.Movie && through)
	}
	out := make([]suggest.Watched, 0, len(titles))
	for key, title := range titles {
		if title.Kind == suggest.Show {
			title.Season = last[key].Season
			_, title.Done = done[last[key].Path]
		}
		out = append(out, *title)
	}
	slices.SortFunc(out, func(a, b suggest.Watched) int {
		return cmp.Or(b.At.Compare(a.At), cmp.Compare(a.Title, b.Title))
	})
	return out
}

// suggestions answers with what to watch or to play next. Looking for them
// goes on in the background the first time, and the answer says so. Without
// suggestions on this device the list is empty.
func (s *Server) suggestions(find func(*suggest.Finder, context.Context) suggest.Result) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		result := suggest.Result{Items: []suggest.Item{}}
		if s.Suggest != nil {
			result = find(s.Suggest, r.Context())
		}
		writePolledJSON(w, r, result)
	}
}

// similar answers with what is like one film, show or artist.
func (s *Server) similar(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	about := suggest.About{Kind: q.Get("kind"), Title: strings.TrimSpace(q.Get("title")), IMDb: q.Get("imdb")}
	about.Year, _ = strconv.Atoi(q.Get("year"))
	known := about.Kind == suggest.Movie || about.Kind == suggest.Show || about.Kind == suggest.Artist
	if !known || about.Title == "" || len(about.Title) > 300 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Similar to what?"})
		return
	}
	result := suggest.Result{Items: []suggest.Item{}}
	if s.Suggest != nil {
		result = s.Suggest.Like(r.Context(), about)
	}
	writeJSON(w, http.StatusOK, result)
}

// dismissSuggestion takes a suggestion away for good.
func (s *Server) dismissSuggestion(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Key string `json:"key"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<16)).Decode(&body); err != nil || body.Key == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Could not understand that"})
		return
	}
	if s.Suggest != nil {
		s.Suggest.Dismiss(body.Key)
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) suggestRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/suggestions/videos", s.authed(s.suggestions((*suggest.Finder).Videos)))
	mux.HandleFunc("GET /api/suggestions/music", s.authed(s.suggestions((*suggest.Finder).Music)))
	mux.HandleFunc("GET /api/suggestions/similar", s.authed(s.similar))
	mux.HandleFunc("POST /api/suggestions/dismiss", s.authed(s.dismissSuggestion))
}
