package videos

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"livingroom.cloud/server/internal/tmdb"
)

// pretendTitles is The Movie Database with a film and a show of one name.
func pretendTitles(t *testing.T) *tmdb.Client {
	t.Helper()
	answers := map[string]string{
		"/search/movie": `{"results":[{"id":1,"title":"Fargo","release_date":"1996-03-08","vote_count":9674}]}`,
		"/movie/1": `{"id":1,"title":"Fargo","release_date":"1996-03-08","overview":"A crime gone wrong.","poster_path":"/movie.jpg","vote_average":7.9,"vote_count":9674,
			"runtime":98,"genres":[{"id":80,"name":"Crime"},{"id":18,"name":"Drama"}],"external_ids":{"imdb_id":"tt0116282"}}`,
		"/search/tv": `{"results":[{"id":2,"name":"Fargo","first_air_date":"2014-04-15","vote_count":3575}]}`,
		"/tv/2": `{"id":2,"name":"Fargo","first_air_date":"2014-04-15","overview":"Crime stories in Minnesota.","poster_path":"/show.jpg","vote_average":8.3,"vote_count":3575,
			"genres":[{"id":80,"name":"Crime"}],"external_ids":{"imdb_id":"tt2802850"},"seasons":[{"season_number":1,"poster_path":"/s1.jpg"},{"season_number":2,"poster_path":null}]}`,
		"/tv/2/season/1/episode/1": `{"name":"The Crocodile's Dilemma","overview":"A drifter arrives.","runtime":70,"still_path":"/still.jpg","vote_average":8.6,"vote_count":153,"external_ids":{"imdb_id":"tt3097534"}}`,
	}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if body, ok := answers[r.URL.Path]; ok {
			_, _ = w.Write([]byte(body))
			return
		}
		http.NotFound(w, r)
	}))
	t.Cleanup(server.Close)
	db := tmdb.New("a-token")
	db.Base = server.URL
	return db
}

func TestAFilmAndAShowOfOneNameAreKeptApart(t *testing.T) {
	find := lookupIn(pretendTitles(t))
	ctx := context.Background()

	film, ok := find(ctx, "Fargo", 1995, 0, 0)
	if !ok || film.IMDbID != "tt0116282" || film.Year != 1996 || film.Plot != "A crime gone wrong." || film.Genre != "Crime, Drama" || film.Runtime != "98 min" || film.Rating != "7.9" ||
		film.Poster != "https://image.tmdb.org/t/p/w780/movie.jpg" || film.Show != (ShowInfo{}) {
		t.Errorf("film = %+v %v", film, ok)
	}

	// An episode has a number, a plot and a rating of its own.
	episode, ok := find(ctx, "Fargo", 2014, 1, 1)
	if !ok || episode.EpisodeTitle != "The Crocodile's Dilemma" || episode.IMDbID != "tt3097534" || episode.Plot != "A drifter arrives." || episode.Runtime != "70 min" || episode.Rating != "8.6" ||
		episode.Poster != "https://image.tmdb.org/t/p/original/still.jpg" || episode.ShowPoster != "https://image.tmdb.org/t/p/w780/show.jpg" {
		t.Errorf("episode = %+v %v", episode, ok)
	}
	if want := (ShowInfo{IMDbID: "tt2802850", Rating: "8.3", Plot: "Crime stories in Minnesota."}); episode.Show != want {
		t.Errorf("show = %+v", episode.Show)
	}

	// The show is known when the episode is not, and has none of its numbers.
	other, ok := find(ctx, "Fargo", 0, 7, 7)
	if !ok || other.Title != "Fargo" || other.IMDbID != "" || other.Plot != "" || other.Show.IMDbID != "tt2802850" {
		t.Errorf("an episode there is not = %+v %v", other, ok)
	}

	if art, ok := seasonArtIn(pretendTitles(t))(ctx, "Fargo", 0); !ok || len(art) != 1 || art[1] != "https://image.tmdb.org/t/p/w780/s1.jpg" {
		t.Errorf("season posters = %v %v", art, ok)
	}
}

func TestWhatIsKnownIsAskedForAgain(t *testing.T) {
	now := time.Now()
	whole := Record{Rating: "8", Plot: "It ends.", IMDbID: "tt1"}
	for _, c := range []struct {
		name string
		rec  Record
		days int
		due  bool
	}{
		{"known", whole, 30, false},
		{"known for months", whole, 151, true},
		{"missing something", Record{Rating: "8", IMDbID: "tt1"}, 2, false},
		{"missing something for a week", Record{Rating: "8", IMDbID: "tt1"}, 8, true},
	} {
		c.rec.LookedUp = now.AddDate(0, 0, -c.days)
		if got := c.rec.due(now); got != c.due {
			t.Errorf("%s: due = %v", c.name, got)
		}
	}
	// One from before this was written down.
	if !whole.due(now) {
		t.Error("what was never asked for is not due")
	}
}

func TestAFilmThatIsDueAgainKeepsItsNameAndGetsTheRest(t *testing.T) {
	var saved Record
	old := Record{Path: "/Videos/a.mp4", Title: "The one in the snow", Year: 1996, IMDbID: "tt0116282", Rating: "8.1", Plot: "From before.", LookedUp: time.Now().AddDate(-1, 0, 0)}
	lib := New(t.TempDir(), "/Videos", t.TempDir())
	lib.Catalog = recordList{rows: map[string]Record{old.Path: old}, save: func(rec Record) { saved = rec }}
	lib.entries[old.Path] = &entry{Item: Item{Path: old.Path, Title: old.Title, Year: old.Year, Status: Ready}}
	lib.Find = func(_ context.Context, title string, _, _, _ int) (MovieInfo, bool) {
		t.Errorf("it was looked for as %q", title)
		return MovieInfo{}, false
	}
	lib.FindNumber = func(_ context.Context, number string) (MovieInfo, bool) {
		return MovieInfo{Title: "Fargo", Year: 1997, IMDbID: number, Rating: "7.9", Plot: "A crime gone wrong."}, true
	}
	if !lib.catalogOne(context.Background()) {
		t.Fatal("it was not due")
	}
	if saved.Title != old.Title || saved.Year != old.Year || saved.Rating != "7.9" || saved.Plot != "A crime gone wrong." || time.Since(saved.LookedUp) > time.Minute {
		t.Errorf("saved %+v", saved)
	}
	if item := lib.Items()[0]; item.Title != old.Title || item.Rating != "7.9" {
		t.Errorf("listed %+v", item)
	}
}

func TestAnEpisodeJoinsTheShowUnderTheNameItHasHere(t *testing.T) {
	lib := New(t.TempDir(), "/Videos", t.TempDir())
	add := func(path, title, show string) *entry {
		e := &entry{Item: Item{Path: path, Title: title, Season: 1, Status: Ready}, show: ShowInfo{IMDbID: show}}
		lib.entries[path] = e
		return e
	}
	add("a", "The Office US", "tt0386676")
	add("b", "Law and Order", "")
	fresh := add("c", "", "")
	for _, c := range []struct{ title, show, want string }{
		{"The Office", "tt0386676", "The Office US"},
		// The other show of that name is another show.
		{"The Office", "tt0290978", "The Office"},
		{"Law & Order", "tt0098844", "Law and Order"},
	} {
		rel := release{Title: c.title, Season: 2}
		if lib.joinShow(fresh, c.show, &rel); rel.Title != c.want {
			t.Errorf("%s %s is called %q, want %q", c.title, c.show, rel.Title, c.want)
		}
	}
	// What is known about a show is on its first episode only.
	add("d", "The Office US", "tt0386676")
	with := 0
	for _, item := range lib.Items() {
		if item.Show != nil {
			with++
			if item.Path != "a" || item.Show.IMDbID != "tt0386676" {
				t.Errorf("%s has %+v", item.Path, item.Show)
			}
		}
	}
	if with != 1 {
		t.Errorf("%d episodes have what is known about their show", with)
	}
}
