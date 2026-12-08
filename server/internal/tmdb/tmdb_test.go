package tmdb

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// pretend answers with the body that is listed for a path and its query.
func pretend(t *testing.T, answers map[string]string) (*Client, *[]string) {
	t.Helper()
	var asked []string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer a-token" || strings.Contains(r.URL.RawQuery, "a-token") {
			t.Errorf("%s was not asked with the token in its header", r.URL)
		}
		q := r.URL.Query()
		name := r.URL.Path
		for _, part := range []string{q.Get("query"), q.Get("year") + q.Get("first_air_date_year")} {
			if part != "" {
				name += " " + part
			}
		}
		asked = append(asked, name)
		body, ok := answers[name]
		if !ok && strings.HasPrefix(name, "/search/") {
			body, ok = `{"results":[]}`, true
		}
		if !ok {
			http.Error(w, `{"success":false}`, http.StatusNotFound)
			return
		}
		_, _ = w.Write([]byte(body))
	}))
	t.Cleanup(server.Close)
	c := New("a-token")
	c.Base = server.URL
	return c, &asked
}

func TestAFilmIsFoundByItsNameAndYear(t *testing.T) {
	c, _ := pretend(t, map[string]string{
		// A year leaves out every other, and finds a concert there.
		"/search/movie Fargo 1995": `{"results":[{"id":9,"title":"Danzig: [1995] Live at Fargo, ND","release_date":"1995-03-01","vote_count":2}]}`,
		"/search/movie Fargo": `{"results":[{"id":1,"title":"Fargo","release_date":"1996-03-08","vote_count":9674},{"id":2,"title":"Fargo","release_date":"2003-01-01","vote_count":8},
			{"id":3,"title":"Wells Fargo","release_date":"1937-01-01","vote_count":15}]}`,
		"/search/movie Wall E 2008": `{"results":[{"id":4,"title":"WALL·E","release_date":"2008-06-22","vote_count":21000},{"id":5,"title":"WALL·E's Treasures","release_date":"2008-06-22","vote_count":9}]}`,
		"/search/movie Birdman 2014": `{"results":[{"id":6,"title":"Birdman or (The Unexpected Virtue of Ignorance)","release_date":"2014-10-17","vote_count":14000},
			{"id":7,"title":"The Birdman","release_date":"2014-01-01","vote_count":4}]}`,
		"/search/movie Birdman":      `{"results":[]}`,
		"/search/movie Holiday clip": `{"results":[{"id":8,"title":"Mediterranean Holiday","release_date":"1962-01-01","vote_count":5}]}`,
		"/search/movie Amelie 2001":  `{"results":[{"id":10,"title":"Amélie","original_title":"Le Fabuleux Destin d'Amélie Poulain","release_date":"2001-04-25","vote_count":12900}]}`,
		"/search/movie Home 2015":    `{"results":[{"id":11,"title":"Home Alone","release_date":"1990-11-16","vote_count":13242},{"id":12,"title":"Home","release_date":"2015-03-18","vote_count":4391}]}`,
		"/movie/1":                   `{"id":1,"title":"Fargo","release_date":"1996-03-08","overview":" Crime in the snow. ","poster_path":"/p.jpg","vote_average":7.86,"vote_count":9674,"runtime":98,"genres":[{"id":80,"name":"Crime"},{"id":18,"name":"Drama"}],"external_ids":{"imdb_id":"tt0116282"},"recommendations":{"results":[{"id":77,"title":"Memento","release_date":"2000-10-11","genre_ids":[9648,53],"vote_count":15000,"vote_average":8.2,"poster_path":null}]}}`,
		"/movie/4":                   `{"id":4,"title":"WALL·E"}`, "/movie/6": `{"id":6,"title":"Birdman"}`, "/movie/10": `{"id":10,"title":"Amélie"}`, "/movie/12": `{"id":12,"title":"Home"}`,
	})
	ctx := context.Background()
	for name, want := range map[string]int{"Fargo 1995": 1, "Fargo 0": 1, "Wall E 2008": 4, "Birdman 2014": 6, "Amelie 2001": 10, "Home 2015": 12} {
		at := strings.LastIndexByte(name, ' ')
		year := 0
		if name[at+1:] != "0" {
			year = yearOf(name[at+1:])
		}
		got, err := c.FindMovie(ctx, name[:at], year)
		if err != nil || got.ID != want {
			t.Errorf("%s = %d %v, want %d", name, got.ID, err, want)
		}
	}
	for _, name := range []string{"Holiday clip", "IMG 2041", " "} {
		if got, err := c.FindMovie(ctx, name, 0); !errors.Is(err, ErrNone) {
			t.Errorf("%q = %+v %v, want none", name, got, err)
		}
	}
	fargo, _ := c.FindMovie(ctx, "Fargo", 1996)
	if fargo.About != "Crime in the snow." || fargo.IMDb != "tt0116282" || fargo.Minutes != 98 || strings.Join(fargo.Kinds, ", ") != "Crime, Drama" ||
		fargo.Picture(Poster) != "https://image.tmdb.org/t/p/w780/p.jpg" || Rating(fargo.Score, fargo.Votes) != "7.9" || fargo.Page() != "https://www.themoviedb.org/movie/1" {
		t.Errorf("fargo = %+v", fargo)
	}
	if len(fargo.Like) != 1 || fargo.Like[0].Name != "Memento" || fargo.Like[0].Year != 2000 || fargo.Like[0].Picture(Card) != "" {
		t.Errorf("like it = %+v", fargo.Like)
	}
}

func TestAShowIsAskedAboutOnceForItsEpisodes(t *testing.T) {
	c, asked := pretend(t, map[string]string{
		"/search/tv Bobs Burgers":      `{"results":[{"id":5,"name":"Bob's Burgers","first_air_date":"2011-01-09","vote_count":1179}]}`,
		"/tv/5":                        `{"id":5,"name":"Bob's Burgers","first_air_date":"2011-01-09","external_ids":{"imdb_id":"tt1561755"},"seasons":[{"season_number":0},{"season_number":1,"air_date":"2011-01-09","poster_path":"/s1.jpg"},{"season_number":2,"air_date":null,"poster_path":null}]}`,
		"/tv/5/season/1/episode/1":     `{"name":"Human Flesh","overview":"A bad week.","runtime":22,"still_path":"/still.jpg","vote_average":7.5,"vote_count":80,"external_ids":{"imdb_id":"tt1628077"}}`,
		"/tv/5/season/1/episode/2":     `{"name":"Episode 2","vote_average":10,"vote_count":1}`,
		"/search/tv Doctor Who 1963":   `{"results":[{"id":6,"name":"Doctor Who","first_air_date":"1963-11-23","vote_count":733}]}`,
		"/tv/6":                        `{"id":6,"name":"Doctor Who"}`,
		"/search/tv Law and Order SVU": `{"results":[{"id":7,"name":"Law & Order: Special Victims Unit","first_air_date":"1999-09-20","vote_count":4439}]}`,
		"/tv/7":                        `{"id":7,"name":"Law & Order: Special Victims Unit"}`,
	})
	ctx := context.Background()
	for range 3 {
		// The year of an episode is not the year of the show.
		show, err := c.FindShow(ctx, "Bobs Burgers", 0)
		if err != nil || show.Name != "Bob's Burgers" || show.IMDb != "tt1561755" || len(show.Seasons) != 2 || show.Seasons[0].Picture(Poster) == "" || show.Seasons[1].Picture(Poster) != "" {
			t.Fatalf("show = %+v %v", show, err)
		}
	}
	if len(*asked) != 2 {
		t.Errorf("asked %q", *asked)
	}
	one, err := c.Episode(ctx, 5, 1, 1)
	if err != nil || one.Name != "Human Flesh" || one.IMDb != "tt1628077" || one.Minutes != 22 || one.Picture() == "" {
		t.Errorf("episode = %+v %v", one, err)
	}
	// One that has no name yet, and one vote.
	if two, err := c.Episode(ctx, 5, 1, 2); err != nil || two.Name != "" || Rating(two.Score, two.Votes) != "" {
		t.Errorf("episode = %+v %v", two, err)
	}
	if _, err := c.Episode(ctx, 5, 9, 9); !errors.Is(err, ErrNone) {
		t.Errorf("an episode there is not: %v", err)
	}
	if who, err := c.FindShow(ctx, "Doctor Who", 1963); err != nil || who.ID != 6 {
		t.Errorf("who = %+v %v", who, err)
	}
	if svu, err := c.FindShow(ctx, "Law and Order SVU", 2010); err != nil || svu.ID != 7 {
		t.Errorf("svu = %+v %v", svu, err)
	}
}

func TestAServiceThatIsAwayIsNotOneThatKnowsNothing(t *testing.T) {
	status, asked := http.StatusTooManyRequests, 0
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		asked++
		if status == http.StatusTooManyRequests && asked == 2 {
			_, _ = w.Write([]byte(`{"results":[]}`))
			return
		}
		w.WriteHeader(status)
	}))
	defer server.Close()
	c := New("a-token")
	c.Base = server.URL
	// Told to wait, it asks again.
	if _, err := c.FindMovie(context.Background(), "Heat", 0); !errors.Is(err, ErrNone) || asked != 2 {
		t.Errorf("after waiting: %v, asked %d times", err, asked)
	}
	for _, status = range []int{http.StatusUnauthorized, http.StatusServiceUnavailable} {
		if _, err := c.FindMovie(context.Background(), "Heat", 0); !errors.Is(err, ErrAway) || errors.Is(err, ErrNone) {
			t.Errorf("%d: %v", status, err)
		}
	}
	if New("") != nil {
		t.Error("there is a client without a token")
	}
}
