// Package auth checks the dashboard's sign-in and issues bearer tokens.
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

// ErrInvalid is a wrong username or password.
var ErrInvalid = errors.New("invalid credentials")

// LockedError is returned while a client has to wait before the next try.
type LockedError struct {
	Wait time.Duration
}

func (e *LockedError) Error() string { return "too many sign-in attempts" }

type tokenRec struct {
	exp  time.Time
	cred [32]byte
}

type missRec struct {
	misses int
	last   time.Time
	until  time.Time
}

// Service checks credentials from the live config and remembers tokens.
type Service struct {
	creds  func() (enabled bool, username, password string)
	now    func() time.Time
	mu     sync.Mutex
	tokens map[string]tokenRec
	misses map[string]*missRec
}

// New binds the service to the current credentials.
func New(creds func() (bool, string, string)) *Service {
	return &Service{
		creds:  creds,
		now:    time.Now,
		tokens: map[string]tokenRec{},
		misses: map[string]*missRec{},
	}
}

// Enabled reports whether the dashboard asks for a sign-in.
func (s *Service) Enabled() bool {
	enabled, _, _ := s.creds()
	return enabled
}

// Login checks a sign-in from client, which is the address it came from.
// With sign-in turned off it accepts anything and returns an empty token,
// which tells the dashboard it does not need to store one. A client that
// keeps getting it wrong gets a LockedError and is not checked at all
// until the wait is over.
func (s *Service) Login(client, username, password string) (string, error) {
	enabled, sum, user, pass := s.current()
	if !enabled {
		return "", nil
	}
	now := s.now()
	s.mu.Lock()
	if rec := s.misses[client]; rec != nil && now.Before(rec.until) {
		wait := rec.until.Sub(now)
		s.mu.Unlock()
		return "", &LockedError{Wait: wait}
	}
	s.mu.Unlock()

	// A sign-in without a password cannot succeed: turning sign-in on
	// requires one. It is not a guess either, so it is not held against
	// the client.
	if password == "" {
		return "", ErrInvalid
	}
	if !same(username, user) || !same(password, pass) {
		if wait := s.miss(client, now); wait > 0 {
			return "", &LockedError{Wait: wait}
		}
		return "", ErrInvalid
	}
	buf := make([]byte, 32)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	token := hex.EncodeToString(buf)
	s.mu.Lock()
	delete(s.misses, client)
	for old, rec := range s.tokens {
		if now.After(rec.exp) {
			delete(s.tokens, old)
		}
	}
	s.tokens[token] = tokenRec{exp: now.Add(tokenLife), cred: sum}
	s.mu.Unlock()
	return token, nil
}

// miss records a wrong sign-in and returns how long the client is locked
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

// Valid reports whether token may call protected routes.
// Changing the password invalidates tokens issued earlier.
func (s *Service) Valid(token string) bool {
	enabled, sum, _, _ := s.current()
	if !enabled {
		return true
	}
	if token == "" {
		return false
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	rec, ok := s.tokens[token]
	if !ok || s.now().After(rec.exp) || rec.cred != sum {
		delete(s.tokens, token)
		return false
	}
	return true
}

func (s *Service) current() (enabled bool, sum [32]byte, username, password string) {
	enabled, username, password = s.creds()
	flag := "0"
	if enabled {
		flag = "1"
	}
	sum = sha256.Sum256([]byte(flag + "\n" + username + "\n" + password))
	return enabled, sum, username, password
}

func same(a, b string) bool {
	ha := sha256.Sum256([]byte(a))
	hb := sha256.Sum256([]byte(b))
	return subtle.ConstantTimeCompare(ha[:], hb[:]) == 1
}
