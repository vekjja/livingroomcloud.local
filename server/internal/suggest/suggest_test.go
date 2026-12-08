package suggest

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"

	"livingroom.cloud/server/internal/music"
	"livingroom.cloud/server/internal/tmdb"
)

// services stands in for everything that is asked. It knows a few films, two
// shows and two artists, and counts the questions.
type services struct {
	t      *testing.T
	mu     sync.Mutex
	asked  map[string]int
	titles *tmdb.Client
	// down has every question refused.
	down bool
	// busy has the next question told to wait.
	busy bool
}

func title(id int, name, date string, votes int, genres ...int) map[string]any {
	out := map[string]any{"id": id, "overview": name + " is good.", "poster_path": fmt.Sprintf("/%d.jpg", id), "vote_count": votes, "vote_average": 7.5, "genre_ids": genres}
	if id < 100 {
		out["title"], out["release_date"] = name, date
	} else {
		out["name"], out["first_air_date"] = name, date
	}
	return out
}

func results(titles ...map[string]any) map[string]any { return map[string]any{"results": titles} }

// What The Movie Database calls a few kinds of film.
const (
	horror, scifi, comedy = 27, 878, 35
)

func (s *services) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	s.mu.Lock()
	name := r.URL.Path + " " + q.Get("query") + q.Get("q")
	s.asked[name]++
	down, busy := s.down, s.busy
	s.busy = false
	s.mu.Unlock()
	if down {
		http.Error(w, "away", http.StatusServiceUnavailable)
		return
	}
	if busy {
		http.Error(w, "slow down", http.StatusTooManyRequests)
		return
	}
	if r.Header.Get("User-Agent") != userAgent {
		s.t.Errorf("%s was asked as %q", name, r.Header.Get("User-Agent"))
	}
	send := func(v any) { _ = json.NewEncoder(w).Encode(v) }
	// with is a title with the rest of its page.
	with := func(title map[string]any, more map[string]any) map[string]any {
		genres := []any{}
		for _, id := range title["genre_ids"].([]int) {
			genres = append(genres, map[string]any{"id": id, "name": "A kind"})
		}
		title["genres"] = genres
		for key, value := range more {
			title[key] = value
		}
		return title
	}
	alien := title(1, "Alien", "1979-05-25", 17000, horror, scifi)
	office := title(100, "The Office", "2005-03-24", 5800, comedy)
	switch {
	case r.URL.Path == "/titles/find/tt0078748":
		send(map[string]any{"movie_results": []any{alien}})
	case r.URL.Path == "/titles/movie/1":
		send(with(alien, map[string]any{"recommendations": results(
			title(2, "Night of the Blood Beast", "1958-01-01", 12, horror, scifi), title(3, "Aliens", "1986-07-18", 11000, horror, scifi),
			title(4, "Blade Runner 2049", "2017-10-04", 16000, scifi), title(5, "Mean Girls", "2004-04-30", 9000, comedy),
		)}))
	case r.URL.Path == "/titles/search/tv" && q.Get("query") == "The Office":
		send(results(office))
	case r.URL.Path == "/titles/tv/100":
		send(with(office, map[string]any{
			"seasons": []any{
				map[string]any{"season_number": 1, "air_date": "2005-03-24"}, map[string]any{"season_number": 2, "air_date": "2005-09-20"},
				map[string]any{"season_number": 3, "air_date": "2999-01-01"}, map[string]any{"season_number": 4, "air_date": nil},
			},
			"recommendations": results(title(101, "Parks and Recreation", "2009-04-09", 1500, comedy)),
		}))
	case strings.HasPrefix(r.URL.Path, "/titles/search/"):
		send(results())
	case strings.HasPrefix(r.URL.Path, "/titles/"):
		http.NotFound(w, r)
	case r.URL.Path == "/deezer/search/artist" && q.Get("q") == "Low":
		send(map[string]any{"data": []any{
			map[string]any{"id": 9, "name": "Low Roar", "nb_fan": 99999}, map[string]any{"id": 7, "name": "LOW", "nb_fan": 10}, map[string]any{"id": 1, "name": "Low", "nb_fan": 5000},
		}})
	case r.URL.Path == "/deezer/artist/1/related":
		send(map[string]any{"data": []any{
			map[string]any{"id": 2, "name": "Codeine", "nb_fan": 900, "picture_medium": "https://pictures/codeine.jpg"}, map[string]any{"id": 3, "name": "Red House Painters", "nb_fan": 800},
		}})
	case strings.HasSuffix(r.URL.Path, "/albums"):
		album := func(title, released string, fans int) any {
			return map[string]any{"title": title, "release_date": released, "fans": fans, "record_type": "album"}
		}
		send(map[string]any{"data": map[string][]any{
			"/deezer/artist/1/albums": {album("Trust (Deluxe Edition)", "2020-01-01", 900), album("Trust", "2002-09-24", 500), album("Live at the Opera", "2010-01-01", 9000),
				map[string]any{"title": "A Single", "record_type": "single", "fans": 99999}},
			"/deezer/artist/2/albums": {album("Frigid Stars", "1990-08-01", 90)},
			"/deezer/artist/3/albums": {},
		}[r.URL.Path]})
	default:
		send(map[string]any{"data": []any{}})
	}
}

func (s *services) questions() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	n := 0
	for _, times := range s.asked {
		n += times
	}
	return n
}

func pretend(t *testing.T) *services {
	t.Helper()
	s := &services{t: t, asked: map[string]int{}}
	server := httptest.NewServer(s)
	s.titles = tmdb.New("a-token")
	s.titles.Base = server.URL + "/titles"
	was, wasPace := deezer, pace
	deezer, pace = server.URL+"/deezer", 0
	t.Cleanup(func() {
		server.Close()
		deezer, pace = was, wasPace
	})
	return s
}

// open is a finder that asks them.
func (s *services) open(file string) *Finder {
	f := Open(file)
	f.Titles = s.titles
	return f
}

func named(items []Item) []string {
	out := []string{}
	for _, item := range items {
		name := item.Title
		if item.Artist != "" {
			name = item.Artist + " - " + name
		}
		if item.Year > 0 {
			name += fmt.Sprintf(" (%d)", item.Year)
		}
		if item.Season > 0 {
			name += fmt.Sprintf(" S%d", item.Season)
		}
		out = append(out, name)
	}
	return out
}

func at(minutes int) time.Time {
	return time.Date(2026, 12, 8, 12, 0, 0, 0, time.UTC).Add(-time.Duration(minutes) * time.Minute)
}

func TestVideosAreSuggestedFromWhatWasWatched(t *testing.T) {
	s := pretend(t)
	file := filepath.Join(t.TempDir(), "kept", "suggestions.json")
	f := s.open(file)
	watched := []Watched{
		{About: About{Kind: Movie, Title: "Alien", Year: 1979, IMDb: "tt0078748"}, At: at(1), Done: true},
		{About: About{Kind: Show, Title: "The Office"}, At: at(2), Season: 1, Done: true},
	}
	f.Watched = func(context.Context) []Watched { return watched }

	// The first answer is empty, and says that more is on its way.
	if first := f.Videos(context.Background()); !first.Asking || len(first.Items) != 0 || first.Items == nil {
		t.Fatalf("first = %+v", first)
	}
	f.Wait()
	got := f.Videos(context.Background())
	// The season that is missing comes first. What nobody has heard of is left
	// out, and a film of another kind is last.
	if want := []string{"The Office S2", "Aliens (1986)", "Blade Runner 2049 (2017)", "Parks and Recreation (2009)", "Mean Girls (2004)"}; got.Asking || !reflect.DeepEqual(named(got.Items), want) {
		t.Fatalf("items = %q, asking %v, want %q", named(got.Items), got.Asking, want)
	}
	aliens := got.Items[1]
	if aliens.Because != "Alien" || aliens.Art != "https://image.tmdb.org/t/p/w342/3.jpg" || aliens.About != "Aliens is good." || aliens.Link != "https://www.themoviedb.org/movie/3" {
		t.Fatalf("aliens = %+v", aliens)
	}

	// Nothing is asked twice, also not after a restart.
	asked := s.questions()
	f = s.open(file)
	f.Watched = func(context.Context) []Watched { return watched }
	if again := f.Videos(context.Background()); again.Asking || len(again.Items) != 5 || s.questions() != asked {
		t.Fatalf("after a restart: %+v, %d questions more", named(again.Items), s.questions()-asked)
	}

	// One that is not wanted is gone for good, and so is one that has been
	// watched, also when it is no longer on the device.
	f.Dismiss(got.Items[4].Key)
	watched = append([]Watched{{About: About{Kind: Movie, Title: "ALIENS", Year: 1987}, At: at(0)}}, watched...)
	f.Videos(context.Background())
	f.Wait()
	watched = watched[1:]
	if want := []string{"The Office S2", "Blade Runner 2049 (2017)", "Parks and Recreation (2009)"}; !reflect.DeepEqual(named(f.Videos(context.Background()).Items), want) {
		t.Fatalf("items = %q, want %q", named(f.Videos(context.Background()).Items), want)
	}
}

func TestMusicIsSuggestedFromWhatWasPlayed(t *testing.T) {
	s := pretend(t)
	f := s.open(filepath.Join(t.TempDir(), "suggestions.json"))
	listened := []music.Listened{{Artist: "Low", Weight: 4}, {Artist: "Nobody Knows Them", Weight: 1}}
	f.Listened = func() []music.Listened { return listened }
	f.Music(context.Background())
	f.Wait()
	got := f.Music(context.Background())
	want := map[string]string{
		"Codeine": "Low", "Codeine - Frigid Stars (1990)": "Low", "Red House Painters": "Low", "Low - Trust (2002)": "Low",
	}
	for i, name := range named(got.Items) {
		if want[name] != got.Items[i].Because {
			t.Errorf("%s because of %q", name, got.Items[i].Because)
		}
		delete(want, name)
	}
	if len(want) != 0 || got.Asking {
		t.Fatalf("items = %q, without %v", named(got.Items), want)
	}
	// An artist that is played is not a discovery.
	listened = append(listened, music.Listened{Artist: "codeine", Weight: 0.1})
	for _, item := range f.Music(context.Background()).Items {
		if item.Title == "Codeine" || item.Artist == "Codeine" {
			t.Errorf("%+v is suggested to somebody who plays it", item)
		}
	}
	f.Wait()
}

func TestWhatIsLikeOneThing(t *testing.T) {
	s := pretend(t)
	f := s.open(filepath.Join(t.TempDir(), "suggestions.json"))
	s.busy = true
	// Told to wait, it asks again.
	if got := named(f.Like(context.Background(), About{Kind: Movie, Title: "Alien", Year: 1979, IMDb: "tt0078748"}).Items); !reflect.DeepEqual(got, []string{"Aliens (1986)", "Blade Runner 2049 (2017)", "Mean Girls (2004)"}) {
		t.Fatalf("like Alien: %q", got)
	}
	if got := f.Like(context.Background(), About{Kind: Movie, Title: "No Such Film"}); len(got.Items) != 0 || got.Items == nil {
		t.Fatalf("like nothing: %+v", got)
	}
	// Services that are away are left alone, the others are not.
	s.mu.Lock()
	s.down = true
	s.mu.Unlock()
	f.Like(context.Background(), About{Kind: Show, Title: "The Office"})
	asked := s.questions()
	f.Like(context.Background(), About{Kind: Show, Title: "Another"})
	if s.questions() != asked {
		t.Error("a service that is away was asked again at once")
	}
	s.mu.Lock()
	s.down = false
	s.mu.Unlock()
	if got := named(f.Like(context.Background(), About{Kind: Artist, Title: "Low"}).Items); len(got) != 3 {
		t.Fatalf("like Low: %q", got)
	}
}
