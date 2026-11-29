package videos

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestOMDBYear(t *testing.T) {
	if omdbYear("1999–2002") != 1999 || omdbYear("1999") != 1999 || omdbYear("N/A") != 0 {
		t.Fatalf("years: %d %d %d", omdbYear("1999–2002"), omdbYear("1999"), omdbYear("N/A"))
	}
}

func TestOMDBDropsAYearThatDoesNotMatch(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("y") == "2009" {
			_, _ = w.Write([]byte(`{"Response":"False","Error":"Movie not found!"}`))
			return
		}
		_, _ = w.Write([]byte(`{"Response":"True","Title":"Enter the Void","Year":"2010","imdbID":"tt1191111","imdbRating":"7.2","Plot":"A drug dealer floats through Tokyo.","Poster":"https://example.test/poster.jpg"}`))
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
