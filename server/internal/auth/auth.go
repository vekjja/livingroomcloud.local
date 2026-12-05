// Package auth checks the dashboard's password and issues bearer tokens.
//
// There are two passwords. The admin password lets a person do everything.
// The viewer password, which is optional, lets a person watch and listen:
// the server turns away what changes the device, its files, or its
// settings. A token carries the role of the password it was issued for.
package auth

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"errors"
	"sync"
	"time"
)

// The two roles. Admin may do everything; Viewer may watch and listen.
const (
	Admin  = "admin"
	Viewer = "viewer"
)

// Lesser is the role with less reach of the two. Anything that is not
// Admin counts as Viewer, so an unknown role never gives more.
func Lesser(a, b string) string {
	if a == Admin && b == Admin {
		return Admin
	}
	return Viewer
}

const (
	tokenLife = 24 * time.Hour

	// A person mistypes a password a few times. A program guessing one
	// does not stop, so each further miss doubles the wait.
	freeMisses = 5
	firstLock  = 30 * time.Second
	longLock   = 15 * time.Minute
	// A client that stays quiet this long starts again with a clean record.
	forgetAfter = 30 * time.Minute
	// More clients than this cannot be remembered. The oldest go first.
	maxClients = 2048
)

// ErrInvalid is a password that is neither of the two.
var ErrInvalid = errors.New("invalid credentials")

// LockedError is returned while a client has to wait before the next try.
type LockedError struct {
	Wait time.Duration
}

func (e *LockedError) Error() string { return "too many sign-in attempts" }

// Passwords is what the device is set to: whether a password is required,
// and the two passwords. An empty viewer password means there is none.
type Passwords struct {
	Required bool
	Admin    string
	Viewer   string
}

type tokenRec struct {
	exp  time.Time
	role string
	// cred is the password the token was issued for, as it was then. A
	// changed password ends the tokens issued for the old one.
	cred [32]byte
}

type missRec struct {
	misses int
	last   time.Time
	until  time.Time
}

// Service checks passwords from the live config and remembers tokens.
type Service struct {
	creds  func() Passwords
	now    func() time.Time
	mu     sync.Mutex
	tokens map[string]tokenRec
	misses map[string]*missRec
}

// New binds the service to the current passwords.
func New(creds func() Passwords) *Service {
	return &Service{
		creds:  creds,
		now:    time.Now,
		tokens: map[string]tokenRec{},
		misses: map[string]*missRec{},
	}
}

// Enabled reports whether the dashboard asks for a password.
func (s *Service) Enabled() bool {
	return s.creds().Required
}

// Login checks a password from client, which is the address it came from,
// and answers with a token and the role it gives. With no password required
// it accepts anything as an admin and returns an empty token, which tells
// the dashboard it does not need to store one. A client that keeps getting
// it wrong gets a LockedError and is not checked at all until the wait is
// over.
func (s *Service) Login(client, password string) (string, string, error) {
	p := s.creds()
	if !p.Required {
		return "", Admin, nil
	}
	now := s.now()
	s.mu.Lock()
	if rec := s.misses[client]; rec != nil && now.Before(rec.until) {
		wait := rec.until.Sub(now)
		s.mu.Unlock()
		return "", "", &LockedError{Wait: wait}
	}
	s.mu.Unlock()

	// An empty password cannot succeed: requiring a password needs one. It
	// is not a guess either, so it is not held against the client.
	if password == "" {
		return "", "", ErrInvalid
	}
	role := ""
	switch {
	case same(password, p.Admin):
		role = Admin
	case p.Viewer != "" && same(password, p.Viewer):
		role = Viewer
	default:
		if wait := s.miss(client, now); wait > 0 {
			return "", "", &LockedError{Wait: wait}
		}
		return "", "", ErrInvalid
	}
	buf := make([]byte, 32)
	if _, err := rand.Read(buf); err != nil {
		return "", "", err
	}
	token := hex.EncodeToString(buf)
	s.mu.Lock()
	delete(s.misses, client)
	for old, rec := range s.tokens {
		if now.After(rec.exp) {
			delete(s.tokens, old)
		}
	}
	s.tokens[token] = tokenRec{exp: now.Add(tokenLife), role: role, cred: credential(p, role)}
	s.mu.Unlock()
	return token, role, nil
}

// miss records a wrong password and returns how long the client is locked
// out, which is zero for the first few.
func (s *Service) miss(client string, now time.Time) time.Duration {
	s.mu.Lock()
	defer s.mu.Unlock()
	rec := s.misses[client]
	if rec == nil || now.Sub(rec.last) > forgetAfter {
		if len(s.misses) >= maxClients {
			s.forgetOldest(now)
		}
		rec = &missRec{}
		s.misses[client] = rec
	}
	rec.misses++
	rec.last = now
	if rec.misses < freeMisses {
		return 0
	}
	wait := firstLock
	for i := freeMisses; i < rec.misses && wait < longLock; i++ {
		wait *= 2
	}
	if wait > longLock {
		wait = longLock
	}
	rec.until = now.Add(wait)
	return wait
}

func (s *Service) forgetOldest(now time.Time) {
	for client, rec := range s.misses {
		if now.Sub(rec.last) > forgetAfter {
			delete(s.misses, client)
		}
	}
	for len(s.misses) >= maxClients {
		oldest, at := "", now
		for client, rec := range s.misses {
			if !rec.last.After(at) {
				oldest, at = client, rec.last
			}
		}
		delete(s.misses, oldest)
	}
}

// Valid reports whether token may call protected routes, and with which
// role. With no password required, anyone is an admin. Changing a password
// ends the tokens issued for it, and only those.
func (s *Service) Valid(token string) (string, bool) {
	p := s.creds()
	if !p.Required {
		return Admin, true
	}
	if token == "" {
		return "", false
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	rec, ok := s.tokens[token]
	if !ok || s.now().After(rec.exp) || rec.cred != credential(p, rec.role) {
		delete(s.tokens, token)
		return "", false
	}
	return rec.role, true
}

// credential is the fingerprint of the password for a role. Removing the
// viewer password changes it, so viewer tokens end with it.
func credential(p Passwords, role string) [32]byte {
	password := p.Admin
	if role == Viewer {
		password = p.Viewer
	}
	return sha256.Sum256([]byte(role + "\n" + password))
}

func same(a, b string) bool {
	ha := sha256.Sum256([]byte(a))
	hb := sha256.Sum256([]byte(b))
	return subtle.ConstantTimeCompare(ha[:], hb[:]) == 1
}
