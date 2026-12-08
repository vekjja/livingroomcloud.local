// Package tmdb asks The Movie Database about films and shows: what one is
// called, what it is about, its pictures and its seasons, and what is like it.
//
// It is told the names of films and shows and nothing else. Everything here
// needs a token, which is free for a device at home.
package tmdb

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"
)

// The address of the service, and of its pictures.
const (
	service  = "https://api.themoviedb.org/3"
	pictures = "https://image.tmdb.org/t/p/"
	pages    = "https://www.themoviedb.org/"
)

// The widths pictures come in that are asked for: one to keep beside a video,
// one for a card in a row, and one for a frame of an episode.
const (
	Poster = "w780"
	Card   = "w342"
	Still  = "original"
)

const userAgent = "LivingRoomCloud (+https://livingroom.cloud)"

const (
	// A show is remembered this long, so a season of new episodes asks about
	// it once.
	showsFor  = time.Hour
	mostShows = 50
	// mostPatience is how long the service is waited for when it says to.
	mostPatience = 30 * time.Second
	// A film with a name other than the one asked for has to be one that
	// people have heard of. Anything else is a guess.
	knownVotes = 50
	// Fewer votes than this say nothing about how good something is.
	enoughVotes = 5
)

var (
	// ErrNone means there is no such film, show or episode.
	ErrNone = errors.New("The Movie Database has nothing by that name")
	// ErrAway means it could not be asked now.
	ErrAway = errors.New("The Movie Database could not be asked")
)

// Client asks the questions. The zero value does not work: use New.
type Client struct {
	// Base is where the questions go. Tests point it at a local server.
	Base  string
	token string

	mu    sync.Mutex
	shows map[string]heldShow
}

type heldShow struct {
	show  Show
	until time.Time
}

// New makes a client from a read access token. Without one there is nobody
// to ask, and the answer is nil.
func New(token string) *Client {
	if token == "" {
		return nil
	}
	return &Client{Base: service, token: token, shows: map[string]heldShow{}}
}

// Title is a film or a show in a list.
type Title struct {
	ID     int
	Name   string
	Year   int
	About  string
	Genres []int
	// Score is what people give it out of ten, and Votes how many did.
	Score float64
	Votes int

	original string
	poster   string
}

// Movie is all that is asked about a film.
type Movie struct {
	Title
	IMDb    string
	Minutes int
	Kinds   []string
	Like    []Title
}

// Show is all that is asked about a show.
type Show struct {
	Title
	IMDb    string
	Kinds   []string
	Seasons []Season
	Like    []Title
}

// Season is one season of a show. Starts is the day it was first shown, as in
// 2014-04-15, and "" when that is not known.
type Season struct {
	Number int
	Starts string
	poster string
}

// Episode is one episode of a show.
type Episode struct {
	Name    string
	About   string
	IMDb    string
	Minutes int
	Score   float64
	Votes   int
	still   string
}

func picture(path, width string) string {
	if path == "" {
		return ""
	}
	return pictures + width + path
}

// Picture is the address of its poster, or "".
func (t Title) Picture(width string) string { return picture(t.poster, width) }

// Picture is the address of its poster, or "".
func (s Season) Picture(width string) string { return picture(s.poster, width) }

// Picture is the address of a frame from it, or "".
func (e Episode) Picture() string { return picture(e.still, Still) }

// Page is the address of the page on a film, and ShowPage on a show.
func (m Title) Page() string     { return pages + "movie/" + strconv.Itoa(m.ID) }
func (m Title) ShowPage() string { return pages + "tv/" + strconv.Itoa(m.ID) }

// Rating is a score as it is shown, or "" when too few people gave one.
func Rating(score float64, votes int) string {
	if votes < enoughVotes || score <= 0 {
		return ""
	}
	return strconv.FormatFloat(score, 'f', 1, 64)
}

// listed is a film or a show as the service writes it. A film has a title and
// a release date, and a show has a name and a first air date.
type listed struct {
	ID            int     `json:"id"`
	Title         string  `json:"title"`
	Name          string  `json:"name"`
	OriginalTitle string  `json:"original_title"`
	OriginalName  string  `json:"original_name"`
	Released      string  `json:"release_date"`
	FirstAired    string  `json:"first_air_date"`
	Overview      string  `json:"overview"`
	Poster        string  `json:"poster_path"`
	Score         float64 `json:"vote_average"`
	Votes         int     `json:"vote_count"`
	Genres        []int   `json:"genre_ids"`
}

func (l listed) title() Title {
	return Title{
		ID: l.ID, Name: l.Title + l.Name, original: l.OriginalTitle + l.OriginalName, Year: yearOf(l.Released + l.FirstAired),
		About: strings.TrimSpace(l.Overview), poster: l.Poster, Score: l.Score, Votes: l.Votes, Genres: l.Genres,
	}
}

type list struct {
	Results []listed `json:"results"`
}

func (l list) titles() []Title {
	out := make([]Title, 0, len(l.Results))
	for _, one := range l.Results {
		if one.ID != 0 && one.Title+one.Name != "" {
			out = append(out, one.title())
		}
	}
	return out
}

// detailed is what the page on a film or a show says beyond that.
type detailed struct {
	listed
	Kinds []struct {
		ID   int    `json:"id"`
		Name string `json:"name"`
	} `json:"genres"`
	Minutes int `json:"runtime"`
	Numbers struct {
		IMDb string `json:"imdb_id"`
	} `json:"external_ids"`
	Seasons []struct {
		Number int    `json:"season_number"`
		Starts string `json:"air_date"`
		Poster string `json:"poster_path"`
	} `json:"seasons"`
	Like list `json:"recommendations"`
}

func (d detailed) about() (Title, []string) {
	title := d.title()
	var kinds []string
	for _, kind := range d.Kinds {
		title.Genres = append(title.Genres, kind.ID)
		kinds = append(kinds, kind.Name)
	}
	return title, kinds
}

// The parts of a page that come with it in one answer.
var parts = url.Values{"append_to_response": {"external_ids,recommendations"}}

// FindMovie looks a film up by its name. A year of zero is any. The year in
// the name of a file is often that of a festival, so one next to it will do.
func (c *Client) FindMovie(ctx context.Context, name string, year int) (Movie, error) {
	id, err := c.search(ctx, "/search/movie", "year", name, year, true)
	if err != nil {
		return Movie{}, err
	}
	return c.movie(ctx, id)
}

// MovieByIMDb looks a film up by its number at IMDb.
func (c *Client) MovieByIMDb(ctx context.Context, number string) (Movie, error) {
	if !strings.HasPrefix(number, "tt") {
		return Movie{}, ErrNone
	}
	var found struct {
		Movies []listed `json:"movie_results"`
	}
	if err := c.get(ctx, "/find/"+url.PathEscape(number), url.Values{"external_source": {"imdb_id"}}, &found); err != nil {
		return Movie{}, err
	}
	if len(found.Movies) == 0 {
		return Movie{}, ErrNone
	}
	return c.movie(ctx, found.Movies[0].ID)
}

func (c *Client) movie(ctx context.Context, id int) (Movie, error) {
	var got detailed
	if err := c.get(ctx, "/movie/"+strconv.Itoa(id), parts, &got); err != nil {
		return Movie{}, err
	}
	title, kinds := got.about()
	return Movie{Title: title, IMDb: got.Numbers.IMDb, Minutes: got.Minutes, Kinds: kinds, Like: got.Like.titles()}, nil
}

// FindShow looks a show up by its name. The year only chooses between shows
// of one name, as the one in the name of a file can be that of the episode.
func (c *Client) FindShow(ctx context.Context, name string, year int) (Show, error) {
	key := Plain(name) + ":" + strconv.Itoa(year)
	c.mu.Lock()
	held, ok := c.shows[key]
	c.mu.Unlock()
	if ok && time.Now().Before(held.until) {
		return held.show, nil
	}
	id, err := c.search(ctx, "/search/tv", "first_air_date_year", name, year, false)
	if err != nil {
		return Show{}, err
	}
	var got detailed
	if err := c.get(ctx, "/tv/"+strconv.Itoa(id), parts, &got); err != nil {
		return Show{}, err
	}
	title, kinds := got.about()
	show := Show{Title: title, IMDb: got.Numbers.IMDb, Kinds: kinds, Like: got.Like.titles()}
	for _, season := range got.Seasons {
		// Season 0 is the specials.
		if season.Number > 0 {
			show.Seasons = append(show.Seasons, Season{Number: season.Number, Starts: season.Starts, poster: season.Poster})
		}
	}
	c.mu.Lock()
	if len(c.shows) >= mostShows {
		clear(c.shows)
	}
	c.shows[key] = heldShow{show: show, until: time.Now().Add(showsFor)}
	c.mu.Unlock()
	return show, nil
}

// Episode asks about one episode of a show.
func (c *Client) Episode(ctx context.Context, show, season, number int) (Episode, error) {
	var got struct {
		Name     string  `json:"name"`
		Overview string  `json:"overview"`
		Minutes  int     `json:"runtime"`
		Still    string  `json:"still_path"`
		Score    float64 `json:"vote_average"`
		Votes    int     `json:"vote_count"`
		Numbers  struct {
			IMDb string `json:"imdb_id"`
		} `json:"external_ids"`
	}
	path := fmt.Sprintf("/tv/%d/season/%d/episode/%d", show, season, number)
	if err := c.get(ctx, path, url.Values{"append_to_response": {"external_ids"}}, &got); err != nil {
		return Episode{}, err
	}
	out := Episode{Name: got.Name, About: strings.TrimSpace(got.Overview), IMDb: got.Numbers.IMDb, Minutes: got.Minutes, Score: got.Score, Votes: got.Votes, still: got.Still}
	// An episode nobody has named yet is called by its number.
	if out.Name == fmt.Sprintf("Episode %d", number) {
		out.Name = ""
	}
	return out, nil
}

// search finds the number of the film or the show that a name means. The
// service finds names that differ in punctuation and the other names there
// are for something. It leaves out every other year when it is given one, so
// it is asked again without when that did not find it.
func (c *Client) search(ctx context.Context, path, yearIs, name string, year int, movie bool) (int, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return 0, ErrNone
	}
	years := []int{year, 0}
	if year <= 0 {
		years = []int{0}
	}
	var found []Title
	for _, with := range years {
		query := url.Values{"query": {name}}
		if with > 0 {
			query.Set(yearIs, strconv.Itoa(with))
		}
		var got list
		if err := c.get(ctx, path, query, &got); err != nil {
			return 0, err
		}
		found = append(found, got.titles()...)
		if best, sure := choose(found, name, year, movie); sure || with <= 0 && best != 0 {
			return best, nil
		}
	}
	return 0, ErrNone
}

// choose picks what was meant from what was found: the same name counts
// most, then the year, and then how many people know it. sure says that the
// name is the same and the year is right.
func choose(found []Title, name string, year int, movie bool) (id int, sure bool) {
	plain := Plain(name)
	most := math.Inf(-1)
	for at, one := range found {
		same := Plain(one.Name) == plain || Plain(one.original) == plain
		apart := one.Year - year
		apart = max(apart, -apart)
		near := year > 0 && one.Year > 0 && apart <= 1
		// What is neither called that nor from then has to be well known, and
		// a film from another time is another film.
		if !same && !near && (one.Votes < knownVotes || movie && year > 0) {
			continue
		}
		score := math.Log10(float64(one.Votes+1)) + 1/float64(at+1)
		if same {
			score += 4
		}
		switch {
		case near:
			score += 3 - float64(apart)
		case movie && year > 0:
			score -= 3
		}
		if score > most {
			most, id, sure = score, one.ID, same && near
		}
	}
	return id, sure
}

// Plain is a name as it is compared: without capitals, accents or
// punctuation.
func Plain(name string) string {
	var out strings.Builder
	for _, r := range strings.ToLower(name) {
		switch {
		case r == '&':
			out.WriteString("and")
		case accents[r] != 0:
			out.WriteRune(accents[r])
		case unicode.IsLetter(r) || unicode.IsDigit(r):
			out.WriteRune(r)
		}
	}
	return out.String()
}

// accents is the letters a name is often written without the accents of.
var accents = func() map[rune]rune {
	out := map[rune]rune{}
	for plain, all := range map[rune]string{
		'a': "àáâãäå", 'c': "ç", 'e': "èéêë", 'i': "ìíîï", 'n': "ñ", 'o': "òóôõöø", 'u': "ùúûü", 'y': "ýÿ",
	} {
		for _, r := range all {
			out[r] = plain
		}
	}
	return out
}()

func yearOf(date string) int {
	if len(date) < 4 {
		return 0
	}
	year, _ := strconv.Atoi(date[:4])
	return year
}

// Shared is how many of the kinds of one thing another is of too.
func Shared(a, b []int) int {
	n := 0
	for _, kind := range a {
		if slices.Contains(b, kind) {
			n++
		}
	}
	return n
}

// get asks one question. A service that says to slow down is asked once more
// after the time it wants.
func (c *Client) get(ctx context.Context, path string, query url.Values, into any) error {
	for again := false; ; again = true {
		status, wait, err := c.getOnce(ctx, path, query, into)
		if status != http.StatusTooManyRequests || again || wait > mostPatience {
			return err
		}
		select {
		case <-ctx.Done():
			return ErrAway
		case <-time.After(max(wait, time.Second)):
		}
	}
}

func (c *Client) getOnce(ctx context.Context, path string, query url.Values, into any) (status int, wait time.Duration, err error) {
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	address := c.Base + path
	if len(query) > 0 {
		address += "?" + query.Encode()
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, address, nil)
	if err != nil {
		return 0, 0, ErrAway
	}
	req.Header.Set("Authorization", "Bearer "+c.token)
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", userAgent)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return 0, 0, ErrAway
	}
	defer res.Body.Close()
	switch res.StatusCode {
	case http.StatusOK:
	case http.StatusNotFound:
		return res.StatusCode, 0, ErrNone
	case http.StatusUnauthorized:
		return res.StatusCode, 0, fmt.Errorf("%w: it does not take the token", ErrAway)
	default:
		seconds, _ := strconv.Atoi(res.Header.Get("Retry-After"))
		return res.StatusCode, time.Duration(seconds) * time.Second, fmt.Errorf("%w: it answered %d", ErrAway, res.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(res.Body, 4<<20))
	if err != nil || json.Unmarshal(body, into) != nil {
		return res.StatusCode, 0, ErrAway
	}
	return res.StatusCode, 0, nil
}
