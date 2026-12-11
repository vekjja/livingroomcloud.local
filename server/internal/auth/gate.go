package auth

import (
	"crypto/pbkdf2"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"fmt"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	// passLife is how long somebody who gave the password is remembered
	// after they were last seen. It is as long as the terminal keeps a shell
	// that nobody watches.
	passLife = 15 * time.Minute
	// More passes than this are not kept. The ones that end first go first.
	maxPasses = 64
	// A password longer than this is nobody's.
	longestPassword = 512
)

// hashRounds is the work of checking one password: a fraction of a second on
// the smallest device.
const hashRounds = 300_000

// Gate is a door behind the sign-in, with a password of its own: the
// terminal's. Giving the password is answered with a pass, which a page that
// lost its connection comes back with, so that it does not ask again.
//
// Only a hash of the password is kept. Nothing needs the password itself, and
// the settings it is kept among can end up in a backup.
type Gate struct {
	hash func() string
	now  func() time.Time
	// mu is held while a password is checked, which is what lets only one
	// guess be made at a time: a hundred made at once would otherwise all be
	// checked before the first was counted.
	mu     sync.Mutex
	misses lockout
	passes map[string]passRec
}

type passRec struct {
	exp time.Time
	// hash is the password it was given for. Another password ends it.
	hash string
}

// NewGate binds a gate to the hash of its password, which is empty while it
// has none.
func NewGate(hash func() string) *Gate {
	return &Gate{hash: hash, now: time.Now, misses: lockout{}, passes: map[string]passRec{}}
}

// Closed reports whether the gate asks for a password.
func (g *Gate) Closed() bool { return g.hash() != "" }

// Check compares a password with the gate's. Guesses are counted by client,
// apart from those at the sign-in: a client that keeps getting it wrong gets
// a LockedError, and is not checked again until the wait is over.
func (g *Gate) Check(client, password string) error {
	g.mu.Lock()
	defer g.mu.Unlock()
	return g.check(client, password)
}

func (g *Gate) check(client, password string) error {
	now := g.now()
	if wait := g.misses.wait(client, now); wait > 0 {
		return &LockedError{Wait: wait}
	}
	if password == "" {
		return ErrInvalid
	}
	if !matches(g.hash(), password) {
		if wait := g.misses.miss(client, now); wait > 0 {
			return &LockedError{Wait: wait}
		}
		return ErrInvalid
	}
	delete(g.misses, client)
	return nil
}

// Enter checks a password as Check does, and answers with a pass.
func (g *Gate) Enter(client, password string) (string, error) {
	g.mu.Lock()
	defer g.mu.Unlock()
	if err := g.check(client, password); err != nil {
		return "", err
	}
	buf := make([]byte, 32)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	now := g.now()
	for pass, rec := range g.passes {
		if now.After(rec.exp) {
			delete(g.passes, pass)
		}
	}
	for len(g.passes) >= maxPasses {
		first, at := "", time.Time{}
		for pass, rec := range g.passes {
			if first == "" || rec.exp.Before(at) {
				first, at = pass, rec.exp
			}
		}
		delete(g.passes, first)
	}
	pass := hex.EncodeToString(buf)
	g.passes[pass] = passRec{exp: now.Add(passLife), hash: g.hash()}
	return pass, nil
}

// Valid reports whether a pass still gets its holder in, and keeps it good
// for a while longer.
func (g *Gate) Valid(pass string) bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	rec, ok := g.passes[pass]
	if !ok {
		return false
	}
	now := g.now()
	if now.After(rec.exp) || rec.hash != g.hash() {
		delete(g.passes, pass)
		return false
	}
	rec.exp = now.Add(passLife)
	g.passes[pass] = rec
	return true
}

// HashPassword makes what is kept of a gate's password.
func HashPassword(password string) (string, error) {
	salt := make([]byte, 16)
	if _, err := rand.Read(salt); err != nil {
		return "", err
	}
	key, err := pbkdf2.Key(sha256.New, password, salt, hashRounds, sha256.Size)
	if err != nil {
		return "", err
	}
	b64 := base64.RawStdEncoding
	return fmt.Sprintf("pbkdf2-sha256$%d$%s$%s", hashRounds, b64.EncodeToString(salt), b64.EncodeToString(key)), nil
}

func matches(hash, password string) bool {
	if len(password) > longestPassword {
		return false
	}
	parts := strings.Split(hash, "$")
	if len(parts) != 4 || parts[0] != "pbkdf2-sha256" {
		return false
	}
	rounds, err := strconv.Atoi(parts[1])
	if err != nil || rounds < 1 || rounds > 10*hashRounds {
		return false
	}
	b64 := base64.RawStdEncoding
	salt, err := b64.DecodeString(parts[2])
	if err != nil {
		return false
	}
	want, err := b64.DecodeString(parts[3])
	if err != nil || len(want) != sha256.Size {
		return false
	}
	got, err := pbkdf2.Key(sha256.New, password, salt, rounds, len(want))
	return err == nil && subtle.ConstantTimeCompare(got, want) == 1
}
