package videos

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"livingroom.cloud/server/internal/tmdb"
)

// MovieInfo is what The Movie Database knows about a film or an episode.
// Poster and ShowPoster are addresses; the library downloads the pictures
// next to the video. EpisodeTitle is set when the lookup was for one episode.
type MovieInfo struct {
	Title        string
	EpisodeTitle string
	Year         int
	IMDbID       string
	Rating       string
	Poster       string
	ShowPoster   string
	Plot         string
	Genre        string
	Runtime      string
	Show         ShowInfo
}

// ShowInfo is what is known about a show as a whole. An episode has a number
// at IMDb, a rating and a plot of its own.
type ShowInfo struct {
	IMDbID string `json:"imdbId,omitempty"`
	Rating string `json:"rating,omitempty"`
	Plot   string `json:"plot,omitempty"`
}

// Lookup finds cover art and the canonical title. Season and episode are
// zero for a movie. A false result means nothing was found, which is not an
// error: the file keeps its cleaned name.
type Lookup func(ctx context.Context, title string, year, season, episode int) (MovieInfo, bool)

// SeasonArt lists the address of the poster for each season of a show. A
// season with no picture is absent. The bool is false when the lookup itself
// failed.
type SeasonArt func(ctx context.Context, title string, year int) (map[int]string, bool)

const (
	// What is known about a video is asked for again after this long. The
	// Movie Database wants nothing to be kept for more than six months.
	lookAgainAfter = 150 * 24 * time.Hour
	// Something new is often added within days, so a video that is missing
	// its plot or rating is asked about sooner.
	lookForMoreAfter = 7 * 24 * time.Hour
	// Something that could not be found, or could not be asked, is tried
	// again after this long.
	tryAgainAfter = 6 * time.Hour
	// This many videos are looked up before the library looks for new files
	// again.
	lookupsInARow = 8
)

func minutes(n int) string {
	if n <= 0 {
		return ""
	}
	return fmt.Sprintf("%d min", n)
}

func aboutMovie(movie tmdb.Movie) MovieInfo {
	poster := movie.Picture(tmdb.Poster)
	return MovieInfo{
		Title: movie.Name, Year: movie.Year, IMDbID: movie.IMDb, Rating: tmdb.Rating(movie.Score, movie.Votes),
		Poster: poster, ShowPoster: poster, Plot: movie.About, Genre: strings.Join(movie.Kinds, ", "), Runtime: minutes(movie.Minutes),
	}
}

func lookupIn(db *tmdb.Client) Lookup {
	return func(ctx context.Context, title string, year, season, episode int) (MovieInfo, bool) {
		// A film and a show can share a name. The file's season decides which
		// one this is.
		if season <= 0 {
			movie, err := db.FindMovie(ctx, title, year)
			return aboutMovie(movie), err == nil
		}
		show, err := db.FindShow(ctx, title, year)
		if err != nil {
			return MovieInfo{}, false
		}
		poster := show.Picture(tmdb.Poster)
		info := MovieInfo{
			Title: show.Name, Year: show.Year, Poster: poster, ShowPoster: poster, Genre: strings.Join(show.Kinds, ", "),
			Show: ShowInfo{IMDbID: show.IMDb, Rating: tmdb.Rating(show.Score, show.Votes), Plot: show.About},
		}
		if episode <= 0 {
			return info, true
		}
		if season == Specials {
			season = 0
		}
		one, err := db.Episode(ctx, show.ID, season, episode)
		if err != nil {
			// The show is known. The episode may not be yet, and it can be
			// counted differently.
			return info, errors.Is(err, tmdb.ErrNone)
		}
		info.EpisodeTitle, info.IMDbID, info.Plot = one.Name, one.IMDb, one.About
		info.Rating, info.Runtime = tmdb.Rating(one.Score, one.Votes), minutes(one.Minutes)
		if still := one.Picture(); still != "" {
			info.Poster = still
		}
		return info, true
	}
}

// numberIn finds a film by its number at IMDb. One that is known by that is
// found whatever it is called here, and cannot be taken for another.
func numberIn(db *tmdb.Client) func(context.Context, string) (MovieInfo, bool) {
	return func(ctx context.Context, number string) (MovieInfo, bool) {
		movie, err := db.MovieByIMDb(ctx, number)
		return aboutMovie(movie), err == nil
	}
}

func seasonArtIn(db *tmdb.Client) SeasonArt {
	return func(ctx context.Context, title string, year int) (map[int]string, bool) {
		out := map[int]string{}
		show, err := db.FindShow(ctx, title, year)
		if err != nil {
			return out, errors.Is(err, tmdb.ErrNone)
		}
		for _, season := range show.Seasons {
			if art := season.Picture(tmdb.Poster); art != "" {
				number := season.Number
				if number == 0 {
					number = Specials
				}
				out[number] = art
			}
		}
		return out, true
	}
}

// take copies what a lookup found. What it did not know stays as it was.
func (rec *Record) take(info MovieInfo) {
	for _, pair := range []struct {
		to   *string
		from string
	}{
		{&rec.IMDbID, info.IMDbID}, {&rec.Rating, info.Rating}, {&rec.Plot, info.Plot}, {&rec.Genre, info.Genre}, {&rec.Runtime, info.Runtime},
		{&rec.Show.IMDbID, info.Show.IMDbID}, {&rec.Show.Rating, info.Show.Rating}, {&rec.Show.Plot, info.Show.Plot},
	} {
		if pair.from != "" {
			*pair.to = pair.from
		}
	}
	rec.LookedUp = time.Now()
}

// missing reports whether something is not known that people look for.
func (rec Record) missing() bool { return rec.Rating == "" || rec.Plot == "" || rec.IMDbID == "" }

// due reports whether the video should be asked about again.
func (rec Record) due(now time.Time) bool {
	wait := lookAgainAfter
	if rec.missing() {
		wait = lookForMoreAfter
	}
	return now.Sub(rec.LookedUp) > wait
}

// describe puts what the catalog has about a video on the video.
func (e *entry) describe(rec Record) {
	e.IMDbID, e.Rating, e.Plot, e.Genre, e.Runtime = rec.IMDbID, rec.Rating, rec.Plot, rec.Genre, rec.Runtime
	e.show, e.lookedUp = rec.Show, rec.LookedUp
}

// record is the catalog row of a video.
func (e *entry) record(path string) Record {
	return Record{
		Path: path, Title: e.Title, Year: e.Year,
		Season: e.Season, Episode: e.Episode, EpisodeTo: e.EpisodeTo, EpisodeTitle: e.EpisodeTitle,
		IMDbID: e.IMDbID, Rating: e.Rating, Poster: e.Poster, Plot: e.Plot, Genre: e.Genre, Runtime: e.Runtime,
		Show: e.show, LookedUp: e.lookedUp,
	}
}

// joinShow gives a new episode the name its show has in the library. show is
// the show's number at IMDb. The show may have been renamed here, or go by a name that is written slightly
// differently, and the episodes of one show belong together.
func (l *Library) joinShow(e *entry, show string, rel *release) {
	if rel.Season <= 0 || rel.Title == "" {
		return
	}
	plain := tmdb.Plain(rel.Title)
	name := ""
	l.mu.Lock()
	defer l.mu.Unlock()
	for _, other := range l.entries {
		if other == e || other.Status != Ready || other.Season <= 0 || other.Title == "" {
			continue
		}
		if show != "" && other.show.IMDbID == show || other.show.IMDbID == "" && tmdb.Plain(other.Title) == plain {
			if other.Title == rel.Title {
				return
			}
			name = other.Title
		}
	}
	if name != "" {
		rel.Title, e.Title = name, name
	}
}

// wasTried reports whether key was tried a short while ago. l.mu is held.
func (l *Library) wasTried(key string) bool {
	at, ok := l.tried[key]
	return ok && time.Since(at) < tryAgainAfter
}

func (l *Library) markTried(key string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.tried == nil {
		l.tried = map[string]time.Time{}
	}
	l.tried[key] = time.Now()
}

func downloadPoster(ctx context.Context, from, to string) error {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, from, nil)
	if err != nil {
		return err
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return fmt.Errorf("poster download returned %s", res.Status)
	}
	return writeFile(to, res.Body)
}

func writeFile(path string, r io.Reader) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	f, err := os.OpenFile(path, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o644)
	if err != nil {
		return err
	}
	_, copyErr := io.Copy(f, io.LimitReader(r, 20<<20))
	closeErr := f.Close()
	pictures.forget(path)
	if copyErr != nil {
		return copyErr
	}
	return closeErr
}
