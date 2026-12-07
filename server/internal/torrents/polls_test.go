package torrents

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"sync"
	"testing"
)

// counted is a qBittorrent that counts what it is asked. signedIn says
// whether it knows the session: when it does not, everything but a login
// is answered with 403, as the real one does.
type counted struct {
	mu       sync.Mutex
	asked    map[string]int
	signedIn bool
	torrents string
	plugins  map[int]string
	nextJob  int
}

func (q *counted) count(path string) int {
	q.mu.Lock()
	defer q.mu.Unlock()
	return q.asked[path]
}

func (q *counted) forget() {
	q.mu.Lock()
	q.asked = map[string]int{}
	q.mu.Unlock()
}

func (q *counted) serve(t *testing.T) *httptest.Server {
	q.asked = map[string]int{}
	q.plugins = map[int]string{}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		path := r.URL.Path[len("/api/v2/"):]
		q.mu.Lock()
		q.asked[path]++
		if path == "auth/login" {
			q.signedIn = true
			q.mu.Unlock()
			http.SetCookie(w, &http.Cookie{Name: "SID", Value: "1"})
			_, _ = io.WriteString(w, "Ok.")
			return
		}
		if !q.signedIn {
			q.mu.Unlock()
			http.Error(w, "Forbidden", http.StatusForbidden)
			return
		}
		defer q.mu.Unlock()
		switch path {
		case "app/setPreferences", "search/enablePlugin", "search/installPlugin", "search/stop":
			_, _ = io.WriteString(w, "Ok.")
		case "app/preferences":
			_, _ = io.WriteString(w, `{}`)
		case "torrents/info":
			_, _ = io.WriteString(w, q.torrents)
		case "search/plugins":
			_, _ = io.WriteString(w, `[{"name":"torrentscsv","enabled":true}]`)
		case "search/start":
			_ = r.ParseForm()
			q.nextJob++
			q.plugins[q.nextJob] = r.PostForm.Get("plugins")
			fmt.Fprintf(w, `{"id":%d}`, q.nextJob)
		case "search/results":
			id, _ := strconv.Atoi(r.URL.Query().Get("id"))
			fmt.Fprintf(w, `{"status":"Running","results":[{"fileName":"From %s","fileUrl":"magnet:?xt=urn:btih:%040d","fileSize":1,"nbSeeders":%d,"nbLeechers":0,"siteUrl":"x"}]}`, q.plugins[id], id, id)
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(srv.Close)
	return srv
}

const twoDownloads = `[
	{"hash":"aaa","name":"First","progress":0.4,"state":"downloading","size":10,"priority":1},
	{"hash":"bbb","name":"Second","progress":0,"state":"queuedDL","size":10,"priority":2}
]`

// The dashboard asks for the list every couple of seconds. While nothing
// changes, that is one question to qBittorrent, not a login and three.
func TestAPollOfTheListAsksQBittorrentOnce(t *testing.T) {
	q := &counted{torrents: twoDownloads}
	c := New(q.serve(t).URL, "admin", "secret")
	ctx := context.Background()
	first, err := c.Downloads(ctx)
	if err != nil || len(first) != 2 || first[0].Name != "First" || !first[0].Active || first[1].Name != "Second" {
		t.Fatalf("downloads = %+v %v", first, err)
	}
	if got := q.count("auth/login"); got != 1 {
		t.Fatalf("%d logins for the first list", got)
	}
	q.forget()
	const polls = 10
	for i := 0; i < polls; i++ {
		again, err := c.Downloads(ctx)
		if err != nil || len(again) != 2 || again[0].Hash != first[0].Hash || again[1].Hash != first[1].Hash {
			t.Fatalf("poll %d = %+v %v", i, again, err)
		}
	}
	if got := q.count("torrents/info"); got != polls {
		t.Errorf("%d polls read the torrents %d times", polls, got)
	}
	if got := q.count("auth/login"); got != 0 {
		t.Errorf("%d polls logged in %d times", polls, got)
	}
	if err := c.Settle(ctx); err != nil {
		t.Fatal(err)
	}
	if got := q.count("torrents/info"); got != polls+1 {
		t.Errorf("settling read the torrents %d times", got-polls)
	}
}

// When something is tidied, the answer must come from a list read after it.
func TestAPollReadsAgainAfterItChangedSomething(t *testing.T) {
	q := &counted{torrents: `[
		{"hash":"aaa","name":"Paused","progress":0.4,"state":"pausedDL","size":10,"priority":1},
		{"hash":"bbb","name":"Waiting","progress":0,"state":"queuedDL","size":10,"priority":2}
	]`}
	c := New(q.serve(t).URL, "admin", "secret")
	if _, err := c.Downloads(context.Background()); err != nil {
		t.Fatal(err)
	}
	// The waiting one was set aside for the paused one, which is a change.
	if got := q.count("torrents/addTags"); got != 1 {
		t.Fatalf("the waiting download was tagged %d times", got)
	}
	if got := q.count("torrents/info"); got != 2 {
		t.Errorf("the torrents were read %d times, want once before the change and once after", got)
	}
}

// qBittorrent forgets every session when it restarts. The next request is
// refused, and has to be made again after signing in, without waiting for
// the minute a login is trusted for.
func TestASessionThatQBittorrentForgotIsRenewed(t *testing.T) {
	q := &counted{torrents: twoDownloads}
	c := New(q.serve(t).URL, "admin", "secret")
	ctx := context.Background()
	if _, err := c.Downloads(ctx); err != nil {
		t.Fatal(err)
	}
	q.mu.Lock()
	q.signedIn = false
	q.mu.Unlock()
	q.forget()
	items, err := c.Downloads(ctx)
	if err != nil || len(items) != 2 {
		t.Fatalf("downloads after qBittorrent restarted = %+v %v", items, err)
	}
	if logins, reads := q.count("auth/login"), q.count("torrents/info"); logins != 1 || reads != 2 {
		t.Fatalf("%d logins and %d reads, want one login and the read made twice", logins, reads)
	}
}

// While a search runs the dashboard asks for its hits every second. Each
// index is read once for that, not once to see whether it is still running
// and again for its hits.
func TestASearchPollReadsEachIndexOnce(t *testing.T) {
	q := &counted{torrents: `[]`}
	c := New(q.serve(t).URL, "admin", "secret")
	ctx := context.Background()
	found, err := c.StartSearch(ctx, "show")
	if err != nil {
		t.Fatal(err)
	}
	// Every index is still running, so qBittorrent's five places are taken.
	if got := q.count("search/start"); got != searchSlots {
		t.Fatalf("%d indexes started, want %d", got, searchSlots)
	}
	if len(found.Results) != searchSlots || found.Status != "Running" {
		t.Fatalf("search = %+v", found)
	}
	if got := q.count("search/results"); got != searchSlots {
		t.Errorf("starting read the hits %d times for %d indexes", got, searchSlots)
	}
	q.forget()
	again, err := c.Results(ctx, found.ID)
	if err != nil || len(again.Results) != searchSlots || again.Status != "Running" {
		t.Fatalf("results = %+v %v", again, err)
	}
	if got := q.count("search/results"); got != searchSlots {
		t.Errorf("one poll read the hits %d times for %d indexes", got, searchSlots)
	}
	// Polls that overlap do not start an index twice.
	var wg sync.WaitGroup
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, _ = c.Results(ctx, found.ID)
		}()
	}
	wg.Wait()
	if got := q.count("search/start"); got != 0 {
		t.Errorf("%d more indexes started while all five places were taken", got)
	}
}
