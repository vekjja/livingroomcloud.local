// Package suggest finds what to watch and to listen to next. It starts from
// what the household watched and played, asks public services what is like
// it, and remembers the answers.
//
//   - The Movie Database says which films and shows are like one, with a
//     poster and a few words about each, and which seasons of a show there
//     are. It needs a token, and without one only music is suggested.
//   - Deezer says which artists are like one, and what their albums are.
//
// They are told the names of things and nothing else, one at a time, and each
// is asked about the same thing once a month at most.
package suggest

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"livingroom.cloud/server/internal/music"
	"livingroom.cloud/server/internal/tmdb"
)

// The kinds of things there are suggestions from and for.
const (
	Movie  = "movie"
	Show   = "show"
	Season = "season"
	Artist = "artist"
	Album  = "album"
)

const (
	// An answer is good for this long. One that found nothing is too.
	goodFor = 30 * 24 * time.Hour
	// When a service cannot be reached, or says to slow down, the ones that
	// know about films and shows, or about music, are left alone for this long.
	leaveAloneFor = 15 * time.Minute
	// This many things are started from, the latest first. Older ones say
	// little about what somebody wants now.
	mostVideos  = 12
	mostArtists = 8
	// This many suggestions are given. The dashboard shows fewer. It knows
	// which of them are on the device, and shows those in one place and the
	// others in another.
	mostGiven     = 60
	mostAnswers   = 400
	mostSeen      = 1000
	mostDismissed = 1000
)

// pace is the pause between two questions about music.
var pace = time.Second

// Item is one thing that is suggested.
type Item struct {
	// Key names it, for saying that it is not wanted.
	Key   string `json:"key"`
	Kind  string `json:"kind"`
	Title string `json:"title"`
	// Artist is who an album is by.
	Artist string `json:"artist,omitempty"`
	Year   int    `json:"year,omitempty"`
	// Season is the number of the season of a show.
	Season int    `json:"season,omitempty"`
	About  string `json:"about,omitempty"`
	// Art is the address of a picture, and Link of a page about it.
	Art  string `json:"art,omitempty"`
	Link string `json:"link,omitempty"`
	// Because is what was watched or played that led to it.
	Because string `json:"because,omitempty"`

	// How fit it is, from what it was found by.
	score float64
}

// About names one thing that suggestions are found from.
type About struct {
	Kind  string
	Title string
	Year  int
	// IMDb is the film's number there, when that is known. An episode's is
	// not the show's, so a show has none.
	IMDb string
}

// Watched is a film or a show somebody watched or started.
type Watched struct {
	About
	At time.Time
	// Done says it was watched to its end, or for a show, the last episode
	// there is on the device was.
	Done bool
	// Season is the last season of a show that is on the device.
	Season int
}

// seen is a film or a show that was watched. It is kept after the file has
// gone, so that it is not suggested then.
type seen struct {
	Kind  string `json:"kind"`
	Title string `json:"title"`
	Year  int    `json:"year,omitempty"`
}

// answer is what the services said about one thing.
type answer struct {
	// Asked is when, in milliseconds.
	Asked int64 `json:"asked"`
	// Like is what is like it, the most alike first.
	Like []Found `json:"like,omitempty"`
	// Own is the other albums of an artist.
	Own []Found `json:"own,omitempty"`
	// Seasons is how many seasons of a show have been shown.
	Seasons int    `json:"seasons,omitempty"`
	Art     string `json:"art,omitempty"`
}

// Found is one thing a service named.
type Found struct {
	Title string `json:"title"`
	Year  int    `json:"year,omitempty"`
	About string `json:"about,omitempty"`
	Art   string `json:"art,omitempty"`
	Link  string `json:"link,omitempty"`
	// Fit is how well it goes with what was asked about.
	Fit float64 `json:"fit"`
	// Album is the one to start with of an artist.
	Album *Found `json:"album,omitempty"`
}

// kept is what is written down.
type kept struct {
	Answers   map[string]answer `json:"answers"`
	Dismissed []string          `json:"dismissed"`
	Seen      []seen            `json:"seen"`
}

// Finder gives the suggestions.
type Finder struct {
	// Watched lists what was watched, the latest first, and Listened the
	// artists that were played, the one played most first.
	Watched  func(ctx context.Context) []Watched
	Listened func() []music.Listened
	// Titles is who is asked about films and shows. Nil leaves them out.
	Titles *tmdb.Client

	file string

	mu         sync.Mutex
	kept       kept
	filling    map[string]bool
	leaveUntil map[string]time.Time
	// asking lets one question out at a time.
	asking sync.Mutex
}

// Open reads what was found before from file, where it is kept.
func Open(file string) *Finder {
	f := &Finder{file: file, filling: map[string]bool{}, leaveUntil: map[string]time.Time{}}
	if b, err := os.ReadFile(file); err == nil {
		_ = json.Unmarshal(b, &f.kept)
	}
	if f.kept.Answers == nil {
		f.kept.Answers = map[string]answer{}
	}
	return f
}

// save writes down what is kept. f.mu is held.
func (f *Finder) save() {
	if over := len(f.kept.Answers) - mostAnswers; over > 0 {
		names := make([]string, 0, len(f.kept.Answers))
		for name := range f.kept.Answers {
			names = append(names, name)
		}
		slices.SortFunc(names, func(a, b string) int { return cmp.Compare(f.kept.Answers[a].Asked, f.kept.Answers[b].Asked) })
		for _, name := range names[:over] {
			delete(f.kept.Answers, name)
		}
	}
	b, err := json.Marshal(f.kept)
	if err == nil {
		err = os.MkdirAll(filepath.Dir(f.file), 0o755)
	}
	if err == nil {
		err = os.WriteFile(f.file+".tmp", b, 0o644)
	}
	if err == nil {
		err = os.Rename(f.file+".tmp", f.file)
	}
	if err != nil {
		slog.Warn("✨ could not keep the suggestions", "err", err)
	}
}

// name is what a thing goes by when it is compared. Two films of one name
// are told apart by their year.
func name(kind, title string, year int) string {
	plain := kind + ":" + music.Plain(title)
	if kind == Movie && year > 0 {
		return plain + ":" + strconv.Itoa(year)
	}
	return plain
}

// same reports whether a name in names is of this film, whose year may be
// the next or the one before in another list.
func same(names map[string]bool, kind, title string, year int) bool {
	if names[name(kind, title, year)] || names[name(kind, title, 0)] {
		return true
	}
	return kind == Movie && year > 0 && (names[name(kind, title, year-1)] || names[name(kind, title, year+1)])
}

func (a About) name() string { return name(a.Kind, a.Title, a.Year) }

// field is what a kind of thing belongs to, by who is asked about it.
func field(kind string) string {
	if kind == Artist {
		return "music"
	}
	return "videos"
}

// known answers with what was found about a thing, and whether that is still
// good.
func (f *Finder) known(about About) (answer, bool) {
	f.mu.Lock()
	defer f.mu.Unlock()
	found, ok := f.kept.Answers[about.name()]
	return found, ok && time.Since(time.UnixMilli(found.Asked)) < goodFor
}

// errAway means a service could not be asked now. It is not the same as the
// service knowing nothing.
var errAway = errors.New("could not be asked")

// ask puts the questions there are about a thing and keeps the answer.
func (f *Finder) ask(ctx context.Context, about About) (answer, error) {
	f.asking.Lock()
	defer f.asking.Unlock()
	// Somebody else may have asked the same meanwhile.
	if found, good := f.known(about); good {
		return found, nil
	}
	f.mu.Lock()
	resting := time.Now().Before(f.leaveUntil[field(about.Kind)])
	f.mu.Unlock()
	if resting {
		return answer{}, errAway
	}
	if field(about.Kind) == "videos" && f.Titles == nil {
		return answer{}, errAway
	}
	var found answer
	var err error
	switch about.Kind {
	case Movie:
		found, err = f.likeMovie(ctx, about)
	case Show:
		found, err = f.likeShow(ctx, about)
	case Artist:
		found, err = likeArtist(ctx, about)
	default:
		return answer{}, errors.New("nothing is like that")
	}
	if err != nil {
		// Somebody who left the page is no reason to leave it alone.
		if ctx.Err() == nil {
			slog.Warn("✨ could not look for something similar", "kind", about.Kind, "err", err)
			f.mu.Lock()
			f.leaveUntil[field(about.Kind)] = time.Now().Add(leaveAloneFor)
			f.mu.Unlock()
		}
		return answer{}, errAway
	}
	found.Asked = time.Now().UnixMilli()
	f.mu.Lock()
	f.kept.Answers[about.name()] = found
	f.save()
	f.mu.Unlock()
	return found, nil
}

// fill asks about the things nothing good is known of yet, one after the
// other, and leaves the caller to go on meanwhile. Each answer is there for
// whoever asks next. It answers whether anything is being asked.
func (f *Finder) fill(things []About) bool {
	if len(things) == 0 || field(things[0].Kind) == "videos" && f.Titles == nil {
		return false
	}
	what := field(things[0].Kind)
	var wanted []About
	for _, about := range things {
		if _, good := f.known(about); !good {
			wanted = append(wanted, about)
		}
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.filling[what] {
		return true
	}
	if len(wanted) == 0 || time.Now().Before(f.leaveUntil[what]) {
		return false
	}
	f.filling[what] = true
	go func() {
		defer func() {
			f.mu.Lock()
			f.filling[what] = false
			f.mu.Unlock()
		}()
		for _, about := range wanted {
			ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
			_, err := f.ask(ctx, about)
			cancel()
			if err != nil {
				return
			}
			if what == "music" {
				rest(context.Background(), pace)
			}
		}
		slog.Info("✨ looked for something similar", "to", len(wanted), "kind", what)
	}()
	return true
}

// Wait returns once nothing is being asked. Tests use it.
func (f *Finder) Wait() {
	for {
		f.mu.Lock()
		busy := false
		for _, on := range f.filling {
			busy = busy || on
		}
		f.mu.Unlock()
		if !busy {
			return
		}
		time.Sleep(5 * time.Millisecond)
	}
}

// Result is what the dashboard is given. Asking says more is on its way.
type Result struct {
	Items  []Item `json:"items"`
	Asking bool   `json:"asking"`
}

// pile gathers suggestions. One that several things lead to counts for each,
// and is there because of the one that counted most.
type pile struct {
	items map[string]*Item
	most  map[string]float64
}

func newPile() pile { return pile{items: map[string]*Item{}, most: map[string]float64{}} }

func (p pile) add(item Item, score float64) {
	if item.Title == "" || score <= 0 {
		return
	}
	had := p.items[item.Key]
	if had == nil {
		had = &item
		p.items[item.Key] = had
	}
	had.score += score
	if score > p.most[item.Key] {
		p.most[item.Key] = score
		had.Because = item.Because
	}
}

// best is the fittest of them, without the ones somebody did not want.
func (f *Finder) best(p pile) []Item {
	f.mu.Lock()
	unwanted := make(map[string]bool, len(f.kept.Dismissed))
	for _, key := range f.kept.Dismissed {
		unwanted[key] = true
	}
	f.mu.Unlock()
	out := make([]Item, 0, len(p.items))
	for _, item := range p.items {
		if !unwanted[item.Key] {
			out = append(out, *item)
		}
	}
	slices.SortFunc(out, func(a, b Item) int {
		return cmp.Or(cmp.Compare(b.score, a.score), cmp.Compare(a.Key, b.Key))
	})
	if len(out) > mostGiven {
		out = out[:mostGiven]
	}
	return out
}

// inOrder is what a place in an answer divides the fit of a thing by. Artists
// come with the most alike first. The order of films and shows says less.
func inOrder(kind string, rank int) float64 {
	if kind == Artist {
		return float64(rank + 4)
	}
	return float64(rank + 14)
}

func itemOf(kind string, found Found, because string) Item {
	return Item{
		Key: name(kind, found.Title, found.Year), Kind: kind, Title: found.Title, Year: found.Year,
		About: found.About, Art: found.Art, Link: found.Link, Because: because,
	}
}

func albumOf(artist string, found Found, because string) Item {
	return Item{
		Key: Album + ":" + music.Plain(artist) + ":" + music.Plain(found.Title), Kind: Album, Title: found.Title, Artist: artist,
		Year: found.Year, Art: found.Art, Link: found.Link, Because: because,
	}
}

// remember keeps the names of what was watched, also for when it is no
// longer on the device. It answers with all of them.
func (f *Finder) remember(watched []Watched) map[string]bool {
	f.mu.Lock()
	defer f.mu.Unlock()
	names := make(map[string]bool, len(f.kept.Seen)+len(watched))
	for _, was := range f.kept.Seen {
		names[name(was.Kind, was.Title, was.Year)] = true
	}
	more := false
	for _, was := range watched {
		if !names[was.name()] {
			names[was.name()], more = true, true
			f.kept.Seen = append(f.kept.Seen, seen{Kind: was.Kind, Title: was.Title, Year: was.Year})
		}
	}
	if over := len(f.kept.Seen) - mostSeen; over > 0 {
		f.kept.Seen = slices.Clone(f.kept.Seen[over:])
	}
	if more {
		f.save()
	}
	return names
}

// Videos suggests films and shows, and the next season of a show that is
// being watched.
func (f *Finder) Videos(ctx context.Context) Result {
	watched := f.Watched(ctx)
	names := f.remember(watched)
	from := watched[:min(mostVideos, len(watched))]
	things := make([]About, 0, len(from))
	for _, was := range from {
		things = append(things, was.About)
	}
	asking := f.fill(things)

	p := newPile()
	weight := 1.0
	for _, was := range from {
		found, _ := f.known(was.About)
		if next := was.Season + 1; was.Kind == Show && was.Season > 0 && next <= found.Seasons {
			// Somebody who is through what there is wants this most.
			score := weight
			if was.Done {
				score += 2
			}
			p.add(Item{
				Key: name(Season, was.Title, 0) + ":" + strconv.Itoa(next), Kind: Season, Title: was.Title,
				Season: next, Art: found.Art, Because: was.Title,
			}, score)
		}
		for rank, like := range found.Like {
			if !same(names, was.Kind, like.Title, like.Year) {
				p.add(itemOf(was.Kind, like, was.Title), weight*like.Fit/inOrder(was.Kind, rank))
			}
		}
		weight *= 0.82
	}
	return Result{Items: f.best(p), Asking: asking}
}

// Music suggests artists like the ones that are played, an album of each to
// start with, and albums of the ones that are played.
func (f *Finder) Music(context.Context) Result {
	listened := f.Listened()
	from := listened[:min(mostArtists, len(listened))]
	things := make([]About, 0, len(from))
	for _, artist := range from {
		things = append(things, About{Kind: Artist, Title: artist.Artist})
	}
	asking := f.fill(things)

	heard := map[string]bool{}
	for _, artist := range listened {
		heard[music.Plain(artist.Artist)] = true
	}
	p := newPile()
	for i, artist := range from {
		found, _ := f.known(things[i])
		weight := artist.Weight / from[0].Weight
		for rank, like := range found.Like {
			if heard[music.Plain(like.Title)] {
				continue
			}
			score := weight * like.Fit / inOrder(Artist, rank)
			p.add(itemOf(Artist, like, artist.Artist), score)
			if like.Album != nil {
				p.add(albumOf(like.Title, *like.Album, artist.Artist), score)
			}
		}
		for rank, own := range found.Own {
			p.add(albumOf(artist.Artist, own, artist.Artist), weight*own.Fit/float64(rank+5))
		}
	}
	return Result{Items: f.best(p), Asking: asking}
}

// Like suggests what is like one film, show or artist. What is not known yet
// is asked now, so this can take a few seconds.
func (f *Finder) Like(ctx context.Context, about About) Result {
	found, good := f.known(about)
	if !good {
		if fresh, err := f.ask(ctx, about); err == nil {
			found = fresh
		}
	}
	p := newPile()
	self := map[string]bool{about.name(): true}
	for rank, like := range found.Like {
		if same(self, about.Kind, like.Title, like.Year) {
			continue
		}
		p.add(itemOf(about.Kind, like, about.Title), like.Fit/inOrder(about.Kind, rank))
	}
	for rank, own := range found.Own {
		p.add(albumOf(about.Title, own, about.Title), own.Fit/float64(rank+5))
	}
	return Result{Items: f.best(p)}
}

// Dismiss takes a suggestion away for good.
func (f *Finder) Dismiss(key string) {
	key = strings.TrimSpace(key)
	f.mu.Lock()
	defer f.mu.Unlock()
	if key == "" || len(key) > 400 || slices.Contains(f.kept.Dismissed, key) {
		return
	}
	f.kept.Dismissed = append(f.kept.Dismissed, key)
	if over := len(f.kept.Dismissed) - mostDismissed; over > 0 {
		f.kept.Dismissed = slices.Clone(f.kept.Dismissed[over:])
	}
	f.save()
}
