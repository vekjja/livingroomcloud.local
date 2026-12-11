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

// The three roles. Admin may do everything. Viewer may watch and listen.
// Downloader may do what a viewer does, and also search for videos,
// download them, see what is downloading, and ask for a conversion.
const (
	Admin      = "admin"
	Downloader = "downloader"
	Viewer     = "viewer"
)

// reach orders the roles. Anything that is not a known role counts as
// Viewer, so an unknown role never gives more.
func reach(role string) int {
	switch role {
	case Admin:
		return 2
	case Downloader:
		return 1
	}
	return 0
}

// Lesser is the role with less reach of the two.
func Lesser(a, b string) string {
	least := min(reach(a), reach(b))
	for _, role := range []string{Admin, Downloader} {
		if reach(role) == least {
			return role
		}
	}
	return Viewer
}

// Can reports whether role may do what need may.
func Can(role, need string) bool {
	return reach(role) >= reach(need)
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

// ErrInvalid is a password that is none of the device's.
var ErrInvalid = errors.New("invalid credentials")

// LockedError is returned while a client has to wait before the next try.
type LockedError struct {
	Wait time.Duration
}

func (e *LockedError) Error() string { return "too many sign-in attempts" }

// Passwords is what the device is set to: whether a password is required,
// and the password for each role. An empty downloader or viewer password
// means there is none.
type Passwords struct {
	Required   bool
	Admin      string
	Downloader string
	Viewer     string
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
	misses lockout
}

// New binds the service to the current passwords.
func New(creds func() Passwords) *Service {
	return &Service{
		creds:  creds,
		now:    time.Now,
		tokens: map[string]tokenRec{},
		misses: lockout{},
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
	wait := s.misses.wait(client, now)
	s.mu.Unlock()
	if wait > 0 {
		return "", "", &LockedError{Wait: wait}
	}

	// An empty password cannot succeed: requiring a password needs one. It
	// is not a guess either, so it is not held against the client.
	if password == "" {
		return "", "", ErrInvalid
	}
	role := ""
	switch {
	case same(password, p.Admin):
		role = Admin
	case p.Downloader != "" && same(password, p.Downloader):
		role = Downloader
	case p.Viewer != "" && same(password, p.Viewer):
		role = Viewer
	default:
		s.mu.Lock()
		wait := s.misses.miss(client, now)
		s.mu.Unlock()
		if wait > 0 {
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

// lockout is the wrong passwords of each client.
type lockout map[string]*missRec

// wait is how long the client still has to wait before its next try.
func (l lockout) wait(client string, now time.Time) time.Duration {
	if rec := l[client]; rec != nil && now.Before(rec.until) {
		return rec.until.Sub(now)
	}
	return 0
}

// miss records a wrong password and returns how long the client is locked
// out, which is zero for the first few.
func (l lockout) miss(client string, now time.Time) time.Duration {
	rec := l[client]
	if rec == nil || now.Sub(rec.last) > forgetAfter {
		if len(l) >= maxClients {
			l.forgetOldest(now)
		}
		rec = &missRec{}
		l[client] = rec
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

func (l lockout) forgetOldest(now time.Time) {
	for client, rec := range l {
		if now.Sub(rec.last) > forgetAfter {
			delete(l, client)
		}
	}
	for len(l) >= maxClients {
		oldest, at := "", now
		for client, rec := range l {
			if !rec.last.After(at) {
				oldest, at = client, rec.last
			}
		}
		delete(l, oldest)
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

// credential is the fingerprint of the password for a role. Removing a
// role's password changes it, so the tokens issued for it end with it.
func credential(p Passwords, role string) [32]byte {
	password := p.Admin
	switch role {
	case Downloader:
		password = p.Downloader
	case Viewer:
		password = p.Viewer
	}
	return sha256.Sum256([]byte(role + "\n" + password))
}

func same(a, b string) bool {
	ha := sha256.Sum256([]byte(a))
	hb := sha256.Sum256([]byte(b))
	return subtle.ConstantTimeCompare(ha[:], hb[:]) == 1
}
