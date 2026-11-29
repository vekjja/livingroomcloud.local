package videos

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestOMDBYear(t *testing.T) {
	if omdbYear("1999–2002") != 1999 || omdbYear("1999") != 1999 || omdbYear("N/A") != 0 {
		t.Fatalf("years: %d %d %d", omdbYear("1999–2002"), omdbYear("1999"), omdbYear("N/A"))
	}
}

func TestOMDBDropsAYearThatDoesNotMatch(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("type") == "series" {
			_, _ = w.Write([]byte(`{"Response":"True","Type":"series","Title":"Enter the Void","Year":"2010–","imdbID":"tt0000001","Poster":"https://example.test/show.jpg"}`))
			return
		}
		if r.URL.Query().Get("y") == "2009" {
			_, _ = w.Write([]byte(`{"Response":"False","Error":"Movie not found!"}`))
			return
		}
		_, _ = w.Write([]byte(`{"Response":"True","Type":"movie","Title":"Enter the Void","Year":"2010","imdbID":"tt1191111","imdbRating":"7.2","Plot":"A drug dealer floats through Tokyo.","Poster":"https://example.test/poster.jpg"}`))
	}))
	defer srv.Close()
	previous := omdbEndpoint
	omdbEndpoint = srv.URL
	t.Cleanup(func() { omdbEndpoint = previous })

	info, ok := omdbLookup("test-key")(context.Background(), "Enter the Void", 2009, 0, 0)
	if !ok || info.Title != "Enter the Void" || info.Year != 2010 || info.IMDbID != "tt1191111" {
		t.Fatalf("info = %+v ok=%v", info, ok)
	}
	if info.Plot == "" || info.Poster == "" {
		t.Fatalf("missing plot or poster: %+v", info)
	}
}

func TestOMDBRestoresAnApostropheDroppedFromTheFilename(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/singlesearch/shows") {
			_, _ = w.Write([]byte(`{"name":"Bob's Burgers","image":{"original":"https://example.test/show.jpg"}}`))
			return
		}
		q := r.URL.Query()
		if q.Get("t") == "Bobs Burgers" || q.Get("type") != "series" {
			_, _ = w.Write([]byte(`{"Response":"False","Error":"Movie not found!"}`))
			return
		}
		_, _ = w.Write([]byte(`{"Response":"True","Type":"series","Title":"Bob's Burgers","Year":"2011–","imdbID":"tt1561755","Poster":"https://example.test/poster.jpg"}`))
	}))
	defer srv.Close()
	previousOMDB := omdbEndpoint
	previousTV := tvmazeEndpoint
	omdbEndpoint = srv.URL
	tvmazeEndpoint = srv.URL
	t.Cleanup(func() {
		omdbEndpoint = previousOMDB
		tvmazeEndpoint = previousTV
	})

	info, ok := omdbLookup("test-key")(context.Background(), "Bobs Burgers", 0, 14, 0)
	if !ok || info.Title != "Bob's Burgers" || info.IMDbID != "tt1561755" || info.ShowPoster == "" {
		t.Fatalf("info = %+v ok=%v", info, ok)
	}
}

func TestOMDBKeepsASeriesApartFromAMovieWithTheSameName(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/singlesearch/shows") {
			t.Errorf("a series OMDb hit should not ask TVMaze")
			return
		}
		q := r.URL.Query()
		if q.Get("Season") == "1" && q.Get("Episode") == "1" {
			_, _ = w.Write([]byte(`{"Response":"True","Type":"episode","Title":"The Crocodile's Dilemma","Year":"2014","imdbID":"tt3097534","Plot":"A drifter arrives.","Poster":"https://example.test/episode.jpg"}`))
			return
		}
		if q.Get("type") != "series" {
			_, _ = w.Write([]byte(`{"Response":"True","Type":"movie","Title":"Fargo","Year":"1996","imdbID":"tt0116282","Plot":"A crime gone wrong.","Poster":"https://example.test/movie.jpg"}`))
			return
		}
		_, _ = w.Write([]byte(`{"Response":"True","Type":"series","Title":"Fargo","Year":"2014–","imdbID":"tt2802850","Plot":"Crime stories in Minnesota.","Poster":"https://example.test/show.jpg"}`))
	}))
	defer srv.Close()
	previousOMDB := omdbEndpoint
	previousTV := tvmazeEndpoint
	omdbEndpoint = srv.URL
	tvmazeEndpoint = srv.URL
	t.Cleanup(func() {
		omdbEndpoint = previousOMDB
		tvmazeEndpoint = previousTV
	})

	info, ok := omdbLookup("test-key")(context.Background(), "Fargo", 2014, 1, 1)
	if !ok || info.IMDbID != "tt3097534" || info.ShowPoster != "https://example.test/show.jpg" || info.Poster != "https://example.test/episode.jpg" {
		t.Fatalf("series info = %+v ok=%v", info, ok)
	}
}

func TestOMDBKeepsAMovieApartFromASeriesWithTheSameName(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/singlesearch/shows") {
			t.Errorf("a movie lookup should not ask TVMaze")
			_, _ = w.Write([]byte(`{"name":"Fargo","image":{"original":"https://example.test/show.jpg"}}`))
			return
		}
		q := r.URL.Query()
		if q.Get("type") != "movie" {
			_, _ = w.Write([]byte(`{"Response":"True","Type":"series","Title":"Fargo","Year":"2014–","imdbID":"tt2802850","Plot":"Crime stories in Minnesota.","Poster":"https://example.test/show.jpg"}`))
			return
		}
		if q.Get("y") == "1995" {
			_, _ = w.Write([]byte(`{"Response":"False","Error":"Movie not found!"}`))
			return
		}
		_, _ = w.Write([]byte(`{"Response":"True","Type":"movie","Title":"Fargo","Year":"1996","imdbID":"tt0116282","Plot":"A crime gone wrong.","Poster":"https://example.test/movie.jpg"}`))
	}))
	defer srv.Close()
	previousOMDB := omdbEndpoint
	previousTV := tvmazeEndpoint
	omdbEndpoint = srv.URL
	tvmazeEndpoint = srv.URL
	t.Cleanup(func() {
		omdbEndpoint = previousOMDB
		tvmazeEndpoint = previousTV
	})

	info, ok := omdbLookup("test-key")(context.Background(), "Fargo", 1995, 0, 0)
	if !ok || info.IMDbID != "tt0116282" || info.Year != 1996 || info.Poster != "https://example.test/movie.jpg" || info.ShowPoster != info.Poster {
		t.Fatalf("movie info = %+v ok=%v", info, ok)
	}
}

func TestOMDBLooksUpASeriesEpisode(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		if q.Get("Season") == "1" && q.Get("Episode") == "1" {
			_, _ = w.Write([]byte(`{"Response":"True","Title":"A Night at the Katz Motel","Year":"1999","imdbID":"tt0757091","imdbRating":"8.2","Plot":"Katz runs a motel.","Runtime":"11 min","Genre":"Animation","Poster":"N/A"}`))
			return
		}
		_, _ = w.Write([]byte(`{"Response":"True","Title":"Courage the Cowardly Dog","Year":"1999–2002","imdbID":"tt0220880","imdbRating":"8.2","Plot":"A dog gets scared.","Genre":"Animation","Runtime":"30 min","Poster":"https://example.test/poster.jpg"}`))
	}))
	defer srv.Close()
	previous := omdbEndpoint
	omdbEndpoint = srv.URL
	t.Cleanup(func() { omdbEndpoint = previous })

	info, ok := omdbLookup("test-key")(context.Background(), "Courage the Cowardly Dog", 0, 1, 1)
	if !ok {
		t.Fatal("lookup failed")
	}
	if info.Title != "Courage the Cowardly Dog" || info.Year != 1999 || info.EpisodeTitle != "A Night at the Katz Motel" {
		t.Fatalf("info = %+v", info)
	}
	if info.IMDbID != "tt0757091" || info.Rating != "8.2" || info.Plot != "Katz runs a motel." || info.Poster != "https://example.test/poster.jpg" {
		t.Fatalf("episode details = %+v", info)
	}
}
