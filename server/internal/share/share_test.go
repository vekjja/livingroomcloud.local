package share

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"livingroom.cloud/server/internal/auth"
)

type shelf struct {
	*Book
	t    *testing.T
	file string
	at   time.Time
}

func open(t *testing.T) *shelf {
	s := &shelf{t: t, file: filepath.Join(t.TempDir(), "shares.json"), at: time.Date(2026, 12, 11, 20, 0, 0, 0, time.UTC)}
	s.restart()
	return s
}

func (s *shelf) restart() {
	s.t.Helper()
	book, err := Open(s.file)
	if err != nil {
		s.t.Fatal(err)
	}
	book.now = func() time.Time { return s.at }
	s.Book = book
}

func (s *shelf) make(ask Ask) Link {
	s.t.Helper()
	if ask.Kind == "" {
		ask.Kind, ask.Path = Video, "/Videos/Film.mp4"
	}
	link, err := s.Make(ask)
	if err != nil {
		s.t.Fatal(err)
	}
	return link
}

func (s *shelf) enter(link Link, password, have string) string {
	s.t.Helper()
	key, got, err := s.Enter(link.Token, password, have, "somebody")
	if err != nil || got.ID != link.ID {
		s.t.Fatalf("opening the link: %v", err)
	}
	return key
}

// watch starts what a pass is for, and answers with the context of it.
func (s *shelf) watch(key string) (context.Context, func()) {
	s.t.Helper()
	ctx, _, done, err := s.Visit(context.Background(), key)
	if err != nil {
		s.t.Fatalf("watching: %v", err)
	}
	return ctx, done
}

func (s *shelf) refuses(what string, err, want error) {
	s.t.Helper()
	if !errors.Is(err, want) {
		s.t.Fatalf("%s: %v, want %v", what, err, want)
	}
}

func entered(b *Book, token, password, have string) error {
	_, _, err := b.Enter(token, password, have, "somebody")
	return err
}

func visited(b *Book, key string) error {
	_, _, done, err := b.Visit(context.Background(), key)
	if err == nil {
		done()
	}
	return err
}

func TestALinkOpensWhatItIsFor(t *testing.T) {
	s := open(t)
	film := s.make(Ask{Life: 24 * time.Hour})
	song := s.make(Ask{Kind: Song, Path: "/Music/Song.mp3"})
	if !ValidToken(film.Token) || film.Token == song.Token || ValidToken("api") || ValidToken(strings.Repeat(".", 22)) {
		t.Fatalf("tokens %q and %q", film.Token, song.Token)
	}
	key := s.enter(film, "", "")
	if got, err := s.Look(key); err != nil || got.Path != "/Videos/Film.mp4" {
		t.Fatalf("the pass is for %+v, %v", got, err)
	}
	s.refuses("a token that is not one", entered(s.Book, "nope", "", ""), ErrGone)
	s.refuses("a pass that is not one", visited(s.Book, "nope"), ErrGone)
	s.refuses("no pass", visited(s.Book, ""), ErrGone)
	// A pass for one link does not open another.
	if other := s.enter(song, "", key); other == key {
		t.Fatal("a pass for the film opened the song")
	}

	// It is kept in a file that only the server reads.
	s.restart()
	if list := s.List(); len(list) != 2 || list[0].ID != song.ID || list[1].ID != film.ID {
		t.Fatalf("after a restart: %+v", list)
	}
	info, err := os.Stat(s.file)
	if err != nil || info.Mode().Perm() != 0o600 {
		t.Fatalf("the file is %v, %v", info.Mode(), err)
	}

	s.at = s.at.Add(25 * time.Hour)
	s.refuses("a link that ended", entered(s.Book, film.Token, "", ""), ErrGone)
	s.enter(song, "", "")
	if list := s.List(); len(list) != 1 {
		t.Fatalf("a link that ended is listed: %+v", list)
	}
}

func TestWhoIsWatchingWhenALinkEndsMayFinish(t *testing.T) {
	s := open(t)
	link := s.make(Ask{Life: time.Hour})
	key := s.enter(link, "", "")
	s.at = s.at.Add(2 * time.Hour)
	s.Sweep()
	s.refuses("somebody new", entered(s.Book, link.Token, "", ""), ErrGone)
	if err := visited(s.Book, key); err != nil {
		t.Fatalf("somebody who was watching: %v", err)
	}
	if !s.Any() {
		t.Fatal("no link is out while somebody watches with one")
	}
	s.at = s.at.Add(13 * time.Hour)
	s.Sweep()
	if s.Any() {
		t.Fatal("a link that ended is still there")
	}
}

func TestAPasswordIsAskedFor(t *testing.T) {
	s := open(t)
	link := s.make(Ask{Password: "popcorn"})
	s.refuses("without it", entered(s.Book, link.Token, "", ""), ErrPassword)
	s.refuses("a wrong one", entered(s.Book, link.Token, "peanuts", ""), auth.ErrInvalid)
	if _, ok := s.Peek(link.Token); ok {
		t.Fatal("a link with a password says what it is before it is given")
	}
	key := s.enter(link, "popcorn", "")
	// The page is loaded again.
	if again := s.enter(link, "", key); again != key {
		t.Fatal("the password is asked for again")
	}
	body, _ := os.ReadFile(s.file)
	if strings.Contains(string(body), "popcorn") {
		t.Fatal("the password is in the file")
	}

	// Guessing is slowed down, for whoever guesses.
	var err error
	for i := 0; i < 10; i++ {
		_, _, err = s.Enter(link.Token, "guess", "", "guesser")
	}
	var locked *auth.LockedError
	if !errors.As(err, &locked) {
		t.Fatalf("ten guesses: %v", err)
	}
	s.enter(link, "popcorn", "")
}

func TestALinkThatPlaysOnce(t *testing.T) {
	s := open(t)
	link := s.make(Ask{Once: true, Life: 24 * time.Hour})
	// Opening the page does not use it.
	first, second := s.enter(link, "", ""), s.enter(link, "", "")
	if _, ok := s.Peek(link.Token); !ok {
		t.Fatal("a link nobody has started shows no preview")
	}
	_, done := s.watch(first)
	done()
	// From here it is the first one's.
	s.refuses("somebody who opened it before", visited(s.Book, second), ErrGone)
	s.refuses("somebody new", entered(s.Book, link.Token, "", ""), ErrGone)
	if _, ok := s.Peek(link.Token); ok {
		t.Fatal("a link that was started shows a preview")
	}
	// Who may go on, load the page again, and do so after a restart.
	s.enter(link, "", first)
	s.restart()
	s.enter(link, "", first)
	_, done = s.watch(first)
	done()
	if list := s.List(); len(list) != 1 || list[0].Claim == nil || list[0].Started != 1 {
		t.Fatalf("while it is watched: %+v", list)
	}
	// To the end.
	s.Ended(second)
	if !s.Any() {
		t.Fatal("somebody else could end it")
	}
	s.Ended(first)
	s.refuses("after the end", visited(s.Book, first), ErrGone)
	if s.Any() {
		t.Fatal("it is still there after the end")
	}
}

func TestALinkThatPlaysOnceIsOverAfterAWhile(t *testing.T) {
	s := open(t)
	link := s.make(Ask{Once: true})
	key := s.enter(link, "", "")
	_, done := s.watch(key)
	done()
	s.at = s.at.Add(11 * time.Hour)
	if err := visited(s.Book, key); err != nil {
		t.Fatalf("after eleven hours: %v", err)
	}
	s.at = s.at.Add(2 * time.Hour)
	s.refuses("after thirteen hours", visited(s.Book, key), ErrGone)
	s.Sweep()
	if s.Any() {
		t.Fatal("it is still there")
	}
}

func TestPlayingToTheEndDoesNotEndAnyOtherLink(t *testing.T) {
	s := open(t)
	link := s.make(Ask{})
	key := s.enter(link, "", "")
	_, done := s.watch(key)
	done()
	s.Ended(key)
	if err := visited(s.Book, key); err != nil {
		t.Fatalf("watching it again: %v", err)
	}
}

func TestRemovingALinkStopsWhoIsWatching(t *testing.T) {
	s := open(t)
	told := 0
	s.Changed = func() { told++ }
	link, other := s.make(Ask{}), s.make(Ask{})
	key := s.enter(link, "", "")
	ctx, done := s.watch(key)
	defer done()
	otherCtx, otherDone := s.watch(s.enter(other, "", ""))
	defer otherDone()
	if s.Remove("nope") || !s.Remove(link.ID) {
		t.Fatal("removing a link")
	}
	if ctx.Err() == nil || otherCtx.Err() != nil {
		t.Fatalf("after removing one: %v, and the other %v", ctx.Err(), otherCtx.Err())
	}
	s.refuses("the pass", visited(s.Book, key), ErrGone)
	if told != 3 {
		t.Fatalf("told of %d changes, want 3", told)
	}
}

func TestOnlySoManyWatchAtOnce(t *testing.T) {
	s := open(t)
	link := s.make(Ask{})
	var leave func()
	for i := 0; i < maxVisitors; i++ {
		key := s.enter(link, "", "")
		_, done := s.watch(key)
		// The same one seeking is not one more.
		_, again := s.watch(key)
		again()
		leave = done
	}
	late := s.enter(link, "", "")
	s.refuses("one too many", visited(s.Book, late), ErrBusy)
	leave()
	if err := visited(s.Book, late); err != nil {
		t.Fatalf("after one left: %v", err)
	}
}

func TestALinkFollowsItsFile(t *testing.T) {
	s := open(t)
	link := s.make(Ask{})
	key := s.enter(link, "", "")
	s.Moved("/Videos/Other.mp4", "/Videos/Wrong.mp4")
	s.Moved("/Videos/Film.mp4", "/Videos/The Film (2026).mp4")
	s.restart()
	key = s.enter(link, "", key)
	if got, _ := s.Look(key); got.Path != "/Videos/The Film (2026).mp4" {
		t.Fatalf("the link is for %q", got.Path)
	}
}
