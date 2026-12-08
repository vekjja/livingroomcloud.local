package httpapi

import (
	"net/http"
	"path/filepath"
	"testing"
	"time"

	"livingroom.cloud/server/internal/suggest"
	"livingroom.cloud/server/internal/videos"
)

func TestWhatWasWatchedIsListedByTitle(t *testing.T) {
	at := func(minutes int) time.Time { return time.Date(2026, 12, 8, 12, minutes, 0, 0, time.UTC) }
	episode := func(season, number int, path string) videos.Item {
		return videos.Item{Path: path, Title: "The Office", Season: season, Episode: number, IMDbID: "tt" + path}
	}
	items := []videos.Item{
		{Path: "alien", Title: "Alien", Year: 1979, IMDbID: "tt0078748"},
		{Path: "heat", Title: "Heat", Year: 1995},
		{Path: "never", Title: "Never", Year: 2000},
		{Path: "nameless"},
		episode(1, 1, "o1"), episode(2, 2, "o3"), episode(2, 1, "o2"),
	}
	marks := map[string]videos.WatchMark{"heat": {Seconds: 60, At: at(5)}, "o2": {Seconds: 5, At: at(9)}, "nameless": {Seconds: 5, At: at(1)}}
	done := map[string]time.Time{"alien": at(7), "o1": at(1)}

	got := watchedIn(items, marks, done)
	want := []suggest.Watched{
		{About: suggest.About{Kind: suggest.Show, Title: "The Office"}, At: at(9), Season: 2},
		{About: suggest.About{Kind: suggest.Movie, Title: "Alien", Year: 1979, IMDb: "tt0078748"}, At: at(7), Done: true},
		{About: suggest.About{Kind: suggest.Movie, Title: "Heat", Year: 1995}, At: at(5)},
	}
	if len(got) != len(want) {
		t.Fatalf("watched = %+v", got)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Errorf("%d: %+v, want %+v", i, got[i], want[i])
		}
	}
	// With the last episode there is watched, the show is through.
	done["o3"] = at(10)
	if got := watchedIn(items, marks, done); !got[0].Done || got[0].At != at(10) {
		t.Errorf("a show that is through: %+v", got[0])
	}
}

func TestSuggestionsWithoutAnythingWatched(t *testing.T) {
	s, base := testServer(t)
	s.Suggest = suggest.Open(filepath.Join(t.TempDir(), "suggestions.json"))
	s.Suggest.Watched, s.Suggest.Listened = s.watchedTitles, s.Music.Listened
	for _, path := range []string{"videos", "music"} {
		var got suggest.Result
		if res := getJSON(t, base+"/api/suggestions/"+path, &got); res.StatusCode != http.StatusOK || got.Items == nil || got.Asking {
			t.Errorf("%s: %d %+v", path, res.StatusCode, got)
		}
	}
	for _, query := range []string{"", "?kind=movie", "?kind=song&title=x"} {
		if res, _ := send(t, http.MethodGet, base+"/api/suggestions/similar"+query, "", ""); res.StatusCode != http.StatusBadRequest {
			t.Errorf("similar%s answered %d", query, res.StatusCode)
		}
	}
	// A device that is set not to suggest anything asks nobody.
	s.Suggest = nil
	var got suggest.Result
	if res := getJSON(t, base+"/api/suggestions/similar?kind=movie&title=Alien", &got); res.StatusCode != http.StatusOK || len(got.Items) != 0 {
		t.Errorf("similar: %d %+v", res.StatusCode, got)
	}
	if res, _ := send(t, http.MethodPost, base+"/api/suggestions/dismiss", "", `{"key":"movie:alien:1979"}`); res.StatusCode != http.StatusOK {
		t.Errorf("dismiss answered %d", res.StatusCode)
	}
}
