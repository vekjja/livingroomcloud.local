package suggest

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"path/filepath"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"

	"livingroom.cloud/server/internal/music"
)

// services stands in for everything that is asked. It knows a few films, two
// shows and two artists, and counts the questions.
type services struct {
	t     *testing.T
	mu    sync.Mutex
	asked map[string]int
	// down has every question refused.
	down bool
	// busy has the next question told to wait.
	busy bool
}

func film(title, description, extract string, views int) map[string]any {
	return map[string]any{
		"title": title, "description": description, "extract": extract,
		"thumbnail": map[string]any{"source": "https://pictures/" + title + ".jpg?utm=x"},
		"pageviews": map[string]any{"2026-12-01": views, "2026-12-02": nil},
	}
}

var articles = map[string]map[string]any{
	"Alien (film)":                    film("Alien (film)", "1979 film by Ridley Scott", "Alien is a 1979 science fiction horror film. It is good.", 90000),
	"Aliens (film)":                   film("Aliens (film)", "1986 film by James Cameron", "Aliens is a 1986 science fiction action film. A sequel.", 60000),
	"Blade Runner 2049":               film("Blade Runner 2049", "Film by Denis Villeneuve", "Blade Runner 2049 is a 2017 science fiction film.", 80000),
	"Mean Girls":                      film("Mean Girls", "2004 film", "Mean Girls is a 2004 teen comedy film.", 80000),
	"Night of the Blood Beast":        film("Night of the Blood Beast", "1958 film", "A 1958 science fiction horror film.", 100),
	"Alien (franchise)":               film("Alien (franchise)", "Franchise", "Science fiction.", 90000),
	"List of Alien films":             film("List of Alien films", "", "Science fiction.", 90000),
	"The Office (American TV series)": film("The Office (American TV series)", "American mockumentary sitcom", "The Office is an American sitcom.", 90000),
	"Parks and Recreation":            film("Parks and Recreation", "American political satire sitcom (2009–2015)", "A sitcom set in 1990.", 90000),
}

func (s *services) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	s.mu.Lock()
	name := r.URL.Path + " " + q.Get("gsrsearch") + q.Get("srsearch") + q.Get("titles") + q.Get("ids") + q.Get("q") + q.Get("gsroffset")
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
	list := func(titles ...string) {
		pages := []map[string]any{}
		for i, title := range titles {
			page := map[string]any{"index": i + 1}
			for key, value := range articles[title] {
				page[key] = value
			}
			// They do not come in order.
			pages = append([]map[string]any{page}, pages...)
		}
		send(map[string]any{"query": map[string]any{"pages": pages}})
	}
	search := q.Get("gsrsearch")
	switch {
	case r.URL.Path == "/wikidata" && q.Get("srsearch") == "haswbstatement:P345=tt0078748":
		send(map[string]any{"query": map[string]any{"search": []any{map[string]any{"title": "Q1"}}}})
	case r.URL.Path == "/wikidata" && q.Get("ids") == "Q1":
		send(map[string]any{"entities": map[string]any{"Q1": map[string]any{"sitelinks": map[string]any{"enwiki": map[string]any{"title": "Alien (film)"}}}}})
	case r.URL.Path == "/wikidata":
		send(map[string]any{"query": map[string]any{"search": []any{}}})
	case q.Get("titles") != "":
		list(q.Get("titles"))
	case q.Get("gsroffset") == "20":
		send(map[string]any{"batchcomplete": true})
	case search == `morelikethis:"Alien (film)" hastemplate:"Infobox film"`:
		list("Alien (franchise)", "Night of the Blood Beast", "Mean Girls", "Aliens (film)", "List of Alien films", "Blade Runner 2049")
	case search == `intitle:"The Office" hastemplate:"Infobox television"`:
		list("Parks and Recreation", "The Office (American TV series)")
	case search == `morelikethis:"The Office (American TV series)" hastemplate:"Infobox television"`:
		list("Parks and Recreation")
	case r.URL.Path == "/tvmaze/singlesearch/shows" && q.Get("q") == "The Office":
		send(map[string]any{"image": map[string]any{"original": "https://pictures/office.jpg"}, "externals": map[string]any{"imdb": nil}, "_embedded": map[string]any{"seasons": []any{
			map[string]any{"number": 1, "premiereDate": "2005-03-24"}, map[string]any{"number": 2, "premiereDate": "2005-09-20"},
			map[string]any{"number": 3, "premiereDate": "2999-01-01"}, map[string]any{"number": 4, "premiereDate": nil},
		}}})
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
	case strings.HasPrefix(r.URL.Path, "/tvmaze/"):
		http.NotFound(w, r)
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
	was := []string{wikipedia, wikidata, tvmaze, deezer}
	wasPace := pace
	wikipedia, wikidata, tvmaze, deezer = server.URL+"/wikipedia", server.URL+"/wikidata", server.URL+"/tvmaze", server.URL+"/deezer"
	pace = 0
	t.Cleanup(func() {
		server.Close()
		wikipedia, wikidata, tvmaze, deezer = was[0], was[1], was[2], was[3]
		pace = wasPace
	})
	return s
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
	f := Open(file)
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
	// The season that is missing comes first. What nobody has heard of, what
	// is no film, and a list are left out, and a film of another kind is last.
	if want := []string{"The Office S2", "Parks and Recreation (2009)", "Aliens (1986)", "Blade Runner 2049 (2017)", "Mean Girls (2004)"}; got.Asking || !reflect.DeepEqual(named(got.Items), want) {
		t.Fatalf("items = %q, asking %v, want %q", named(got.Items), got.Asking, want)
	}
	aliens := got.Items[2]
	if aliens.Because != "Alien" || aliens.Art != "https://pictures/Aliens (film).jpg" || !strings.HasPrefix(aliens.About, "Aliens is a 1986") || aliens.Link != "https://en.wikipedia.org/wiki/"+url.PathEscape("Aliens_(film)") {
		t.Fatalf("aliens = %+v", aliens)
	}

	// Nothing is asked twice, also not after a restart.
	asked := s.questions()
	f = Open(file)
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
	if want := []string{"The Office S2", "Parks and Recreation (2009)", "Blade Runner 2049 (2017)"}; !reflect.DeepEqual(named(f.Videos(context.Background()).Items), want) {
		t.Fatalf("items = %q, want %q", named(f.Videos(context.Background()).Items), want)
	}
}

func TestMusicIsSuggestedFromWhatWasPlayed(t *testing.T) {
	pretend(t)
	f := Open(filepath.Join(t.TempDir(), "suggestions.json"))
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
	f := Open(filepath.Join(t.TempDir(), "suggestions.json"))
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
