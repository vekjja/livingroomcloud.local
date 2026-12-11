// Package share keeps the links that let somebody without an account watch
// one video or listen to one song.
//
// Whoever opens a link gives its token, and its password when it has one,
// and is answered with a pass. Every request for the video or the song itself
// carries the pass, which is good for what that link is for and nothing else.
package share

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"log/slog"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"livingroom.cloud/server/internal/auth"
)

// What a link is for.
const (
	Video = "video"
	Song  = "song"
)

const (
	// passLife is how long somebody who opened a link may go on with it. It
	// is enough for a long film with a long dinner in the middle.
	passLife = 12 * time.Hour
	// maxPasses is how many may be out for one link, and maxLinks how many
	// links there may be.
	maxPasses = 200
	maxLinks  = 200
	// maxVisitors is how many may watch or listen at once, over all links. A
	// link that gets around must not take all of the home's upload.
	maxVisitors = 3
	// ShortestPassword is in letters.
	ShortestPassword = 4
)

var (
	// ErrGone is a link that does not open anything: it ended, was removed or
	// used, or never was. They are not told apart.
	ErrGone = errors.New("the link does not open anything")
	// ErrPassword is a link that has a password, which was not given.
	ErrPassword = errors.New("the link has a password")
	// ErrBusy is that there are visitors enough.
	ErrBusy = errors.New("too many are watching")
	// ErrFull is that there are links enough.
	ErrFull = errors.New("there are too many links")
)

// Link is one video or song that is shared.
type Link struct {
	// ID names the link for the owner, and Token opens it.
	ID    string `json:"id"`
	Token string `json:"token"`
	Kind  string `json:"kind"`
	// Path is the video's or the song's in its library.
	Path string `json:"path"`
	// Hash is of the password, and empty without one.
	Hash string `json:"hash,omitempty"`
	// Once has it play a single time.
	Once bool      `json:"once,omitempty"`
	Made time.Time `json:"made"`
	// Ends is when it stops opening. A link with none does not.
	Ends time.Time `json:"ends,omitzero"`
	// Started counts those who started it.
	Started int `json:"started,omitempty"`
	// Claim is whose it is, for one that plays once and was started.
	Claim *Claim `json:"claim,omitempty"`
}

// Claim is the browser that a link that plays once belongs to.
type Claim struct {
	// Pass is a hash of the pass that browser has.
	Pass string    `json:"pass"`
	At   time.Time `json:"at"`
}

// Ask is a link to be made.
type Ask struct {
	Kind, Path, Password string
	Once                 bool
	// Life is how long it opens for. Zero is until it is removed.
	Life time.Duration
}

// Book is the links there are.
type Book struct {
	file string
	now  func() time.Time
	// Changed is told when a link is made or ends. It must not wait.
	Changed func()

	mu    sync.Mutex
	links []*Link
	gates map[string]*auth.Gate
	// passes is who has opened a link, by pass.
	passes map[string]*pass
	// visits is what is being sent now, by pass.
	visits map[string]map[*visit]bool
}

type pass struct {
	link    string
	until   time.Time
	started bool
}

type visit struct{ end context.CancelFunc }

// Open reads the links from a file, which need not be there yet.
func Open(file string) (*Book, error) {
	b := &Book{file: file, now: time.Now, gates: map[string]*auth.Gate{}, passes: map[string]*pass{}, visits: map[string]map[*visit]bool{}}
	body, err := os.ReadFile(file)
	if errors.Is(err, os.ErrNotExist) {
		return b, nil
	}
	if err == nil {
		err = json.Unmarshal(body, &b.links)
	}
	return b, err
}

// save is called with mu held.
func (b *Book) save() error {
	body, err := json.MarshalIndent(b.links, "", "  ")
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(b.file), 0o755); err != nil {
		return err
	}
	tmp := b.file + ".tmp"
	// Whoever reads this can open every link.
	if err := os.WriteFile(tmp, append(body, '\n'), 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, b.file)
}

func (b *Book) keep() {
	if err := b.save(); err != nil {
		slog.Error("🔗 could not save the shared links", "err", err)
	}
}

func (b *Book) tell() {
	if b.Changed != nil {
		b.Changed()
	}
}

// Make makes a link.
func (b *Book) Make(ask Ask) (Link, error) {
	link := Link{ID: hex.EncodeToString(random(6)), Token: base64.RawURLEncoding.EncodeToString(random(16)), Kind: ask.Kind, Path: ask.Path, Once: ask.Once}
	if ask.Password != "" {
		var err error
		if link.Hash, err = auth.HashPassword(ask.Password); err != nil {
			return Link{}, err
		}
	}
	b.mu.Lock()
	b.sweep()
	if len(b.links) >= maxLinks {
		b.mu.Unlock()
		return Link{}, ErrFull
	}
	link.Made = b.now().UTC().Truncate(time.Second)
	if ask.Life > 0 {
		link.Ends = link.Made.Add(ask.Life)
	}
	kept := link
	b.links = append(b.links, &kept)
	if err := b.save(); err != nil {
		b.links = b.links[:len(b.links)-1]
		b.mu.Unlock()
		return Link{}, err
	}
	b.mu.Unlock()
	b.tell()
	return link, nil
}

// List is the links that open something, the newest first.
func (b *Book) List() []Link {
	b.mu.Lock()
	defer b.mu.Unlock()
	out := []Link{}
	for _, link := range b.links {
		if b.opens(link) {
			out = append(out, *link)
		}
	}
	slices.Reverse(out)
	return out
}

// Any reports whether somebody could be using a link.
func (b *Book) Any() bool {
	b.mu.Lock()
	defer b.mu.Unlock()
	return len(b.links) > 0
}

// Remove ends a link, and what is being watched with it.
func (b *Book) Remove(id string) bool {
	return b.drop(func(link *Link) bool { return link.ID == id })
}

// RemoveAll ends every link.
func (b *Book) RemoveAll() { b.drop(func(*Link) bool { return true }) }

// Sweep takes out the links that are over.
func (b *Book) Sweep() {
	b.mu.Lock()
	swept := b.sweep()
	b.mu.Unlock()
	if swept {
		b.tell()
	}
}

func (b *Book) drop(which func(*Link) bool) bool {
	b.mu.Lock()
	dropped := b.cut(which)
	if dropped {
		b.keep()
	}
	b.mu.Unlock()
	if dropped {
		b.tell()
	}
	return dropped
}

// cut takes links out, with the passes for them. mu is held.
func (b *Book) cut(which func(*Link) bool) bool {
	before := len(b.links)
	b.links = slices.DeleteFunc(b.links, func(link *Link) bool {
		if !which(link) {
			return false
		}
		delete(b.gates, link.ID)
		for key, p := range b.passes {
			if p.link == link.ID {
				delete(b.passes, key)
				for v := range b.visits[key] {
					v.end()
				}
			}
		}
		return true
	})
	return len(b.links) != before
}

// sweep is Sweep with mu held.
func (b *Book) sweep() bool {
	now := b.now()
	for key, p := range b.passes {
		if now.After(p.until) && len(b.visits[key]) == 0 {
			delete(b.passes, key)
		}
	}
	// Whoever opened a link just before it ended may go on to the end.
	swept := b.cut(func(link *Link) bool {
		if link.Claim != nil {
			return now.After(link.Claim.At.Add(passLife))
		}
		return !link.Ends.IsZero() && now.After(link.Ends.Add(passLife))
	})
	if swept {
		b.keep()
	}
	return swept
}

// opens reports whether a link can be opened by somebody new. mu is held.
func (b *Book) opens(link *Link) bool {
	now := b.now()
	if link.Claim != nil {
		return now.Before(link.Claim.At.Add(passLife))
	}
	return link.Ends.IsZero() || now.Before(link.Ends)
}

func (b *Book) byID(id string) *Link {
	for _, link := range b.links {
		if link.ID == id {
			return link
		}
	}
	return nil
}

// byToken compares every token in full, so that how long it takes says
// nothing about how much of one was right.
func (b *Book) byToken(token string) *Link {
	var found *Link
	for _, link := range b.links {
		if subtle.ConstantTimeCompare([]byte(link.Token), []byte(token)) == 1 {
			found = link
		}
	}
	return found
}

// Peek is the link with a token, for what is told of it before it is opened:
// one that has a password tells nothing.
func (b *Book) Peek(token string) (Link, bool) {
	b.mu.Lock()
	defer b.mu.Unlock()
	link := b.byToken(token)
	if link == nil || link.Hash != "" || link.Claim != nil || !b.opens(link) {
		return Link{}, false
	}
	return *link, true
}

// Locked reports whether a token is for a link that has a password.
func (b *Book) Locked(token string) bool {
	b.mu.Lock()
	defer b.mu.Unlock()
	link := b.byToken(token)
	return link != nil && link.Hash != "" && b.opens(link)
}

// Enter opens a link, and answers with a pass. have is the pass this browser
// was given before, which saves it giving the password again. client is who
// is asking, which guesses at a password are counted by.
func (b *Book) Enter(token, password, have, client string) (string, Link, error) {
	b.mu.Lock()
	link := b.byToken(token)
	if link == nil {
		b.mu.Unlock()
		return "", Link{}, ErrGone
	}
	if id, ok := b.holds(have); ok && id == link.ID {
		defer b.mu.Unlock()
		return have, *link, nil
	}
	if link.Claim != nil || !b.opens(link) {
		b.mu.Unlock()
		return "", Link{}, ErrGone
	}
	id, hash := link.ID, link.Hash
	gate := b.gates[id]
	if gate == nil {
		gate = auth.NewGate(func() string { return hash })
		b.gates[id] = gate
	}
	b.mu.Unlock()

	// Checking a password takes a while, and nobody else should wait for it.
	if hash != "" {
		if password == "" {
			return "", Link{}, ErrPassword
		}
		if err := gate.Check(client, password); err != nil {
			return "", Link{}, err
		}
	}

	b.mu.Lock()
	defer b.mu.Unlock()
	// It may have been removed, or started by somebody, in the meantime.
	if link = b.byID(id); link == nil || link.Claim != nil {
		return "", Link{}, ErrGone
	}
	var mine []string
	for key, p := range b.passes {
		if p.link == id {
			mine = append(mine, key)
		}
	}
	if len(mine) >= maxPasses {
		slices.SortFunc(mine, func(x, y string) int { return b.passes[x].until.Compare(b.passes[y].until) })
		for _, key := range mine[:len(mine)-maxPasses+1] {
			delete(b.passes, key)
		}
	}
	key := hex.EncodeToString(random(24))
	b.passes[key] = &pass{link: id, until: b.now().Add(passLife)}
	return key, *link, nil
}

// holds is the link a pass is for. mu is held.
func (b *Book) holds(key string) (string, bool) {
	now := b.now()
	p := b.passes[key]
	if p == nil {
		// After a restart, a link that plays once still knows its browser.
		for _, link := range b.links {
			if key != "" && link.Claim != nil && link.Claim.Pass == hashOf(key) {
				p = &pass{link: link.ID, until: link.Claim.At.Add(passLife), started: true}
				b.passes[key] = p
			}
		}
	}
	if p == nil || now.After(p.until) {
		return "", false
	}
	link := b.byID(p.link)
	// Somebody else was first.
	if link == nil || (link.Claim != nil && link.Claim.Pass != hashOf(key)) {
		return "", false
	}
	if link.Claim == nil {
		p.until = now.Add(passLife)
	}
	return link.ID, true
}

// Look is the link a pass is for.
func (b *Book) Look(key string) (Link, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	id, ok := b.holds(key)
	if !ok {
		return Link{}, ErrGone
	}
	return *b.byID(id), nil
}

// Visit is Look for what is about to send the video or the song. The context
// it answers with ends when the link does, and done has to be called when it
// has been sent. A link that plays once is that browser's from then on.
func (b *Book) Visit(ctx context.Context, key string) (_ context.Context, _ Link, done func(), _ error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	id, ok := b.holds(key)
	if !ok {
		return nil, Link{}, nil, ErrGone
	}
	if len(b.visits[key]) == 0 && len(b.visits) >= maxVisitors {
		return nil, Link{}, nil, ErrBusy
	}
	link := b.byID(id)
	if p := b.passes[key]; !p.started {
		p.started = true
		link.Started++
		if link.Once {
			link.Claim = &Claim{Pass: hashOf(key), At: b.now().UTC().Truncate(time.Second)}
			p.until = link.Claim.At.Add(passLife)
		}
		b.keep()
	}
	ctx, end := context.WithCancel(ctx)
	v := &visit{end}
	if b.visits[key] == nil {
		b.visits[key] = map[*visit]bool{}
	}
	b.visits[key][v] = true
	return ctx, *link, func() {
		end()
		b.mu.Lock()
		defer b.mu.Unlock()
		if delete(b.visits[key], v); len(b.visits[key]) == 0 {
			delete(b.visits, key)
		}
	}, nil
}

// Ended is told that what a link is for played to its end. One that plays
// once is over then.
func (b *Book) Ended(key string) {
	b.mu.Lock()
	id, ok := b.holds(key)
	b.mu.Unlock()
	if ok {
		b.drop(func(link *Link) bool { return link.ID == id && link.Claim != nil })
	}
}

// Moved has the links to a file follow it to a new path.
func (b *Book) Moved(from, to string) {
	b.mu.Lock()
	defer b.mu.Unlock()
	moved := false
	for _, link := range b.links {
		if link.Path == from {
			link.Path, moved = to, true
		}
	}
	if moved {
		b.keep()
	}
}

func hashOf(key string) string {
	sum := sha256.Sum256([]byte(key))
	return hex.EncodeToString(sum[:])
}

func random(n int) []byte {
	buf := make([]byte, n)
	// It never fails: it ends the program when there is no randomness.
	_, _ = rand.Read(buf)
	return buf
}

// ValidToken reports whether a token is one this package could have made.
func ValidToken(token string) bool {
	return len(token) == 22 && strings.Trim(token, "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_") == ""
}
