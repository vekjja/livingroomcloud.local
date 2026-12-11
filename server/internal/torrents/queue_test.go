package torrents

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"sort"
	"strings"
	"sync"
	"testing"
)

// fakeQueue is a qBittorrent with a queue of downloads: it starts, stops,
// tags and orders them as it is asked to, and downloads one at a time.
type fakeQueue struct {
	t        *testing.T
	mu       sync.Mutex
	torrents []*fakeDownload
}

type fakeDownload struct {
	hash, tags, state string
	progress          float64
}

func newQueue(t *testing.T, torrents ...*fakeDownload) (*fakeQueue, *Client) {
	q := &fakeQueue{t: t, torrents: torrents}
	for _, d := range torrents {
		if d.state == "" {
			d.state = "stoppedDL"
		}
	}
	srv := httptest.NewServer(http.HandlerFunc(q.serve))
	t.Cleanup(srv.Close)
	return q, New(srv.URL, "admin", "secret")
}

func (q *fakeQueue) serve(w http.ResponseWriter, r *http.Request) {
	q.mu.Lock()
	defer q.mu.Unlock()
	_ = r.ParseForm()
	hashes, tags := r.PostForm.Get("hashes"), strings.Split(r.PostForm.Get("tags"), ",")
	named := func(d *fakeDownload) bool {
		return hashes == "all" || slices.Contains(strings.Split(hashes, "|"), d.hash)
	}
	each := func(do func(*fakeDownload)) {
		for _, d := range q.torrents {
			if named(d) {
				do(d)
			}
		}
	}
	switch strings.TrimPrefix(r.URL.Path, "/api/v2/torrents/") {
	case "/api/v2/auth/login":
		http.SetCookie(w, &http.Cookie{Name: "SID", Value: "1"})
	case "info":
		var out []map[string]any
		for i, d := range q.torrents {
			out = append(out, map[string]any{"hash": d.hash, "name": d.hash, "state": d.state, "tags": d.tags, "progress": d.progress, "size": 100, "priority": i + 1})
		}
		_ = json.NewEncoder(w).Encode(out)
		return
	case "files":
		_, _ = io.WriteString(w, `[{"index":0,"name":"a.mkv","size":100,"progress":0,"priority":1}]`)
		return
	case "start":
		each(func(d *fakeDownload) { d.state = "queuedDL" })
	case "stop":
		each(func(d *fakeDownload) { d.state = "stoppedDL" })
	case "addTags":
		each(func(d *fakeDownload) { d.tags = withoutTags(d.tags + "," + strings.Join(tags, ",")) })
	case "removeTags":
		each(func(d *fakeDownload) { d.tags = withoutTags(d.tags, tags...) })
	case "topPrio":
		sort.SliceStable(q.torrents, func(i, j int) bool { return named(q.torrents[i]) && !named(q.torrents[j]) })
	case "delete":
		q.torrents = slices.DeleteFunc(q.torrents, named)
	}
	// The first that was started has the one place there is.
	busy := false
	for _, d := range q.torrents {
		if d.state == "downloading" || d.state == "queuedDL" {
			d.state = map[bool]string{false: "downloading", true: "queuedDL"}[busy]
			busy = true
		}
	}
	_, _ = io.WriteString(w, "Ok.")
}

// finish has a download arrive.
func (q *fakeQueue) finish(hash string) {
	q.mu.Lock()
	defer q.mu.Unlock()
	for _, d := range q.torrents {
		if d.hash == hash {
			d.progress, d.state = 1, "uploading"
		}
	}
}

// shows checks the line after a look at it: "*" is the one that runs, "-" one
// that is paused and "x" one that was stopped. It looks a few times, as the
// dashboard does, and what is running must not change.
func (q *fakeQueue) shows(c *Client, want, when string) {
	q.t.Helper()
	for look := 0; look < 3; look++ {
		items, err := c.Downloads(context.Background())
		if err != nil {
			q.t.Fatal(err)
		}
		var got []string
		for _, item := range items {
			mark := ""
			switch {
			case item.Active:
				mark = "*"
			case item.Paused:
				mark = "-"
			case item.Stopped:
				mark = "x"
			}
			got = append(got, mark+item.Hash)
		}
		if line := strings.Join(got, " "); line != want {
			q.t.Fatalf("%s, look %d: the line is %q, want %q", when, look+1, line, want)
		}
		q.mu.Lock()
		for _, d := range q.torrents {
			if (d.state == "downloading" || d.state == "queuedDL") && !strings.Contains(" "+want+" ", " *"+d.hash+" ") {
				q.t.Errorf("%s: %s is %s in qBittorrent, and must not be", when, d.hash, d.state)
			}
		}
		q.mu.Unlock()
	}
}

func must(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}

// A line as an older version could leave it: one download stopped with no
// word of who did it, which once kept every other from starting.
func TestOneDownloadThatStoppedDoesNotHoldTheOthers(t *testing.T) {
	q, c := newQueue(t,
		&fakeDownload{hash: "film", tags: "parked"},
		&fakeDownload{hash: "show", tags: "parked"},
		&fakeDownload{hash: "season", tags: "ready-19", progress: 0.2},
		&fakeDownload{hash: "song", tags: "parked, chosen"},
	)
	q.shows(c, "*film show season song", "at first")
	q.finish("film")
	q.shows(c, "*show season song", "when the film is there")
	q.finish("show")
	q.shows(c, "*season song", "when the show is there")
	q.finish("season")
	q.shows(c, "*song", "when the season is there")
	for _, d := range q.torrents {
		if hasTag(d.tags, "parked") || hasTag(d.tags, "chosen") {
			t.Errorf("%s still has the tags %q", d.hash, d.tags)
		}
	}
}

// Nobody has to be looking for the next one to start.
func TestTheNextDownloadStartsWithNobodyLooking(t *testing.T) {
	q, c := newQueue(t, &fakeDownload{hash: "a", state: "downloading"}, &fakeDownload{hash: "b"})
	q.finish("a")
	must(t, c.Settle(context.Background()))
	if len(q.torrents) != 1 || q.torrents[0].state != "downloading" {
		t.Fatalf("after settling: %+v", q.torrents[0])
	}
}

func TestPausingWhatRunsHoldsTheQueue(t *testing.T) {
	ctx := context.Background()
	q, c := newQueue(t, &fakeDownload{hash: "a"}, &fakeDownload{hash: "b"}, &fakeDownload{hash: "c"})
	q.shows(c, "*a b c", "at first")
	must(t, c.Pause(ctx, "a"))
	q.shows(c, "-a b c", "paused")
	// A restart remembers it.
	c = New(c.host, "admin", "secret")
	q.shows(c, "-a b c", "paused, after a restart")
	must(t, c.Resume(ctx, "a"))
	q.shows(c, "*a b c", "resumed")

	// Starting another lets the queue go on from there. The one that was
	// paused stays paused, and is passed over.
	must(t, c.Pause(ctx, "a"))
	must(t, c.Resume(ctx, "c"))
	q.shows(c, "*c -a b", "another started")
	q.finish("c")
	q.shows(c, "-a *b", "when that one is there")
	q.finish("b")
	q.shows(c, "-a", "when only the paused one is left")
}

func TestPausingOneThatWaitsLeavesTheOthersGoing(t *testing.T) {
	q, c := newQueue(t, &fakeDownload{hash: "a"}, &fakeDownload{hash: "b"}, &fakeDownload{hash: "c"})
	q.shows(c, "*a b c", "at first")
	must(t, c.Pause(context.Background(), "b"))
	q.shows(c, "*a -b c", "paused")
	q.finish("a")
	q.shows(c, "-b *c", "when the first is there")
}

func TestStoppingOrDeletingWhatIsPausedLetsTheQueueGoOn(t *testing.T) {
	ctx := context.Background()
	q, c := newQueue(t, &fakeDownload{hash: "a"}, &fakeDownload{hash: "b"}, &fakeDownload{hash: "c"})
	q.shows(c, "*a b c", "at first")
	must(t, c.Pause(ctx, "a"))
	must(t, c.Stop(ctx, "a"))
	q.shows(c, "xa *b c", "the paused one stopped")
	must(t, c.Pause(ctx, "b"))
	must(t, c.Remove(ctx, "b"))
	q.shows(c, "xa *c", "the paused one deleted")
	must(t, c.Resume(ctx, "a"))
	q.shows(c, "*a c", "the stopped one started again")
}

func TestTheFirstInLineIsTheOneThatRuns(t *testing.T) {
	ctx := context.Background()
	q, c := newQueue(t, &fakeDownload{hash: "a"}, &fakeDownload{hash: "b"}, &fakeDownload{hash: "c"})
	q.shows(c, "*a b c", "at first")
	must(t, c.MoveBefore(ctx, "c", "a"))
	q.shows(c, "*c a b", "the last dragged to the front")
	must(t, c.MoveBefore(ctx, "c", ""))
	q.shows(c, "*a b c", "the first dragged to the end")
	must(t, c.Prioritize(ctx, "b", "up"))
	q.shows(c, "*b a c", "the second moved up")
	must(t, c.Prioritize(ctx, "c", "up"))
	q.shows(c, "*b c a", "the last moved up by one")
	must(t, c.Prioritize(ctx, "a", "top"))
	q.shows(c, "*a b c", "the last moved to the top")

	// One that is paused and put first is started by that.
	must(t, c.Pause(ctx, "b"))
	must(t, c.MoveBefore(ctx, "b", "a"))
	q.shows(c, "*b a c", "a paused one dragged to the front")
}

func TestADownloadThatWentWrongIsPassedOver(t *testing.T) {
	q, c := newQueue(t, &fakeDownload{hash: "a", state: "missingFiles", progress: 0.5}, &fakeDownload{hash: "b"})
	q.shows(c, "a *b", "at first")
	must(t, c.Resume(context.Background(), "a"))
	q.shows(c, "*a b", "tried again by hand")
}

func TestADownloadThatIsCheckedIsLeftToIt(t *testing.T) {
	q, c := newQueue(t, &fakeDownload{hash: "a"}, &fakeDownload{hash: "b", state: "checkingDL", progress: 0.5})
	if _, err := c.Downloads(context.Background()); err != nil {
		t.Fatal(err)
	}
	if q.torrents[0].state != "downloading" || q.torrents[1].state != "checkingDL" {
		t.Fatalf("a is %s and b %s", q.torrents[0].state, q.torrents[1].state)
	}
}

// Two dashboards look while somebody presses buttons: what was pressed last
// is what stays.
func TestLookingDoesNotUndoWhatIsPressed(t *testing.T) {
	ctx := context.Background()
	q, c := newQueue(t, &fakeDownload{hash: "a"}, &fakeDownload{hash: "b"}, &fakeDownload{hash: "c"})
	done := make(chan struct{})
	var looking sync.WaitGroup
	for i := 0; i < 4; i++ {
		looking.Add(1)
		go func() {
			defer looking.Done()
			for {
				select {
				case <-done:
					return
				default:
					_, _ = c.Downloads(ctx)
				}
			}
		}()
	}
	for i := 0; i < 10; i++ {
		must(t, c.Resume(ctx, []string{"b", "c", "a"}[i%3]))
	}
	must(t, c.Pause(ctx, "b"))
	close(done)
	looking.Wait()
	q.shows(c, "-b a c", "after all that")
}
