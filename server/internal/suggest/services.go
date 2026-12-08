package suggest

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"livingroom.cloud/server/internal/music"
	"livingroom.cloud/server/internal/tmdb"
)

// Where the questions about music go. Tests point it at a local server.
var deezer = "https://api.deezer.com"

// Services ask programs to say who they are.
const userAgent = "LivingRoomCloud (+https://livingroom.cloud)"

// mostPatience is how long a service that says to wait is waited for.
const mostPatience = 30 * time.Second

// rest waits, or until nobody wants the answer any more.
func rest(ctx context.Context, long time.Duration) {
	timer := time.NewTimer(long)
	defer timer.Stop()
	select {
	case <-ctx.Done():
	case <-timer.C:
	}
}

// get asks one question. That there is no such thing is an answer, and
// leaves `into` as it was. Anything else that goes wrong is errAway.
func get(ctx context.Context, address string, query url.Values, into any) error {
	if len(query) > 0 {
		address += "?" + query.Encode()
	}
	for again := false; ; again = true {
		status, wait, err := getOnce(ctx, address, into)
		if status != http.StatusTooManyRequests || again || wait > mostPatience {
			return err
		}
		rest(ctx, max(wait, 5*pace))
	}
}

func getOnce(ctx context.Context, address string, into any) (status int, wait time.Duration, err error) {
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, address, nil)
	if err != nil {
		return 0, 0, err
	}
	req.Header.Set("User-Agent", userAgent)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return 0, 0, errAway
	}
	defer res.Body.Close()
	if res.StatusCode == http.StatusNotFound {
		return res.StatusCode, 0, nil
	}
	body, err := io.ReadAll(io.LimitReader(res.Body, 4<<20))
	if err != nil || res.StatusCode != http.StatusOK {
		seconds, _ := strconv.Atoi(res.Header.Get("Retry-After"))
		return res.StatusCode, time.Duration(seconds) * time.Second, fmt.Errorf("%w: it answered %d", errAway, res.StatusCode)
	}
	if json.Unmarshal(body, into) != nil {
		return res.StatusCode, 0, errAway
	}
	return res.StatusCode, 0, nil
}

// titleOf is a film or a show as it is kept. shared is how many of its kinds
// what was asked about is of too, and better the more people know it and like
// it: a guess nobody has heard of is a poor one.
func titleOf(title tmdb.Title, page string, shared int) Found {
	fit := 4 * math.Pow(math.Log10(float64(title.Votes+1))/3, 1.5) * math.Pow(title.Score/7, 2) * (0.6 + 0.2*float64(min(shared, 3)))
	if title.Votes < fewVotes {
		fit = 0
	}
	return Found{Title: title.Name, Year: title.Year, About: title.About, Art: title.Picture(tmdb.Card), Link: page, Fit: fit}
}

// fewVotes is what a film or a show has that hardly anybody has seen.
const fewVotes = 30

func (f *Finder) likeMovie(ctx context.Context, about About) (answer, error) {
	movie, err := f.Titles.MovieByIMDb(ctx, about.IMDb)
	if errors.Is(err, tmdb.ErrNone) {
		movie, err = f.Titles.FindMovie(ctx, about.Title, about.Year)
	}
	if err != nil {
		return answer{}, unlessNone(err)
	}
	out := answer{Art: movie.Picture(tmdb.Card)}
	for _, other := range movie.Like {
		out.Like = append(out.Like, titleOf(other, other.Page(), tmdb.Shared(movie.Genres, other.Genres)))
	}
	return out, nil
}

func (f *Finder) likeShow(ctx context.Context, about About) (answer, error) {
	show, err := f.Titles.FindShow(ctx, about.Title, about.Year)
	if err != nil {
		return answer{}, unlessNone(err)
	}
	out := answer{Art: show.Picture(tmdb.Card)}
	today := time.Now().Format(time.DateOnly)
	for _, season := range show.Seasons {
		// The seasons that were made by year have numbers like 2024.
		if season.Starts != "" && season.Starts <= today && season.Number < 1000 {
			out.Seasons = max(out.Seasons, season.Number)
		}
	}
	for _, other := range show.Like {
		out.Like = append(out.Like, titleOf(other, other.ShowPage(), tmdb.Shared(show.Genres, other.Genres)))
	}
	return out, nil
}

// unlessNone makes an answer of there being no such thing. Anything else that
// went wrong is errAway.
func unlessNone(err error) error {
	if errors.Is(err, tmdb.ErrNone) {
		return nil
	}
	return fmt.Errorf("%w: %v", errAway, err)
}

// What Deezer says about an artist and an album.
type deezerArtist struct {
	ID      int64  `json:"id"`
	Name    string `json:"name"`
	Link    string `json:"link"`
	Picture string `json:"picture_medium"`
	Fans    int    `json:"nb_fan"`
}

type deezerAlbum struct {
	Title    string `json:"title"`
	Link     string `json:"link"`
	Cover    string `json:"cover_medium"`
	Fans     int    `json:"fans"`
	Released string `json:"release_date"`
	Kind     string `json:"record_type"`
}

// askDeezer reads a list from Deezer, which says that something went wrong
// with a 200 and an error.
func askDeezer[T any](ctx context.Context, path string, query url.Values) ([]T, error) {
	var got struct {
		Data  []T `json:"data"`
		Error struct {
			Code int `json:"code"`
		} `json:"error"`
	}
	if err := get(ctx, deezer+path, query, &got); err != nil {
		return nil, err
	}
	// 800 is that there is no such thing.
	if got.Error.Code != 0 && got.Error.Code != 800 {
		return nil, fmt.Errorf("%w: Deezer says %d", errAway, got.Error.Code)
	}
	return got.Data, nil
}

// An edition of an album is the album: "OK Computer (Remastered)", "Abbey
// Road - Super Deluxe Edition".
var edition = regexp.MustCompile(`(?i)\s*[-–(\[][^-–(\[]*\b(deluxe|remaster(ed)?|edition|version|anniversary|expanded|bonus|reissue|explicit)\b.*$`)

// Not the albums to start with.
var besides = regexp.MustCompile(`(?i)\b(live|greatest hits|best of|remix(es|ed)?|karaoke|instrumentals?|acoustic|sessions?|demos?|b-?sides|rarities|soundtrack|collection|anthology|essential)\b`)

// albumsOf is the albums of an artist, the best known first, each once.
func albumsOf(ctx context.Context, artist deezerArtist) ([]Found, error) {
	albums, err := askDeezer[deezerAlbum](ctx, fmt.Sprintf("/artist/%d/albums", artist.ID), url.Values{"limit": {"100"}})
	if err != nil {
		return nil, err
	}
	slices.SortStableFunc(albums, func(a, b deezerAlbum) int { return b.Fans - a.Fans })
	var out []Found
	had := map[string]int{}
	for _, album := range albums {
		title := strings.TrimSpace(edition.ReplaceAllString(album.Title, ""))
		if album.Kind != "album" || title == "" || besides.MatchString(title) {
			continue
		}
		released, _ := strconv.Atoi(album.Released[:min(4, len(album.Released))])
		if at, ok := had[music.Plain(title)]; ok {
			// The year it came out, not the year of the edition.
			if released > 0 && (out[at].Year == 0 || released < out[at].Year) {
				out[at].Year = released
			}
			continue
		}
		had[music.Plain(title)] = len(out)
		out = append(out, Found{Title: title, Year: released, Art: album.Cover, Link: album.Link, Fit: math.Max(0.2, math.Log10(float64(album.Fans+10))/4)})
	}
	return out, nil
}

// How many of the artists like one are looked at for an album to start with,
// and how many albums of the artist are kept.
const (
	withAlbum = 12
	ownAlbums = 12
)

func likeArtist(ctx context.Context, about About) (answer, error) {
	named, err := askDeezer[deezerArtist](ctx, "/search/artist", url.Values{"q": {about.Title}, "limit": {"10"}})
	if err != nil {
		return answer{}, err
	}
	var artist deezerArtist
	for _, one := range named {
		if music.Plain(one.Name) == music.Plain(about.Title) && (artist.ID == 0 || one.Fans > artist.Fans) {
			artist = one
		}
	}
	if artist.ID == 0 {
		return answer{}, nil
	}
	out := answer{Art: artist.Picture}
	if out.Own, err = albumsOf(ctx, artist); err != nil {
		return answer{}, err
	}
	out.Own = out.Own[:min(ownAlbums, len(out.Own))]
	related, err := askDeezer[deezerArtist](ctx, fmt.Sprintf("/artist/%d/related", artist.ID), url.Values{"limit": {"30"}})
	if err != nil {
		return answer{}, err
	}
	for i, other := range related {
		found := Found{Title: other.Name, Art: other.Picture, Link: other.Link, Fit: math.Max(0.3, math.Log10(float64(other.Fans+10))/5)}
		if i < withAlbum {
			rest(ctx, pace/4)
			albums, err := albumsOf(ctx, other)
			if err != nil {
				return answer{}, err
			}
			if len(albums) > 0 {
				found.Album = &albums[0]
			}
		}
		out.Like = append(out.Like, found)
	}
	return out, nil
}
