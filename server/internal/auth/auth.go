// Package auth issues bearer tokens for the dashboard.
package auth

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"sync"
	"time"
)

type tokenRec struct {
	exp  time.Time
	cred [32]byte
}

// Service checks credentials from the live config and remembers tokens.
type Service struct {
	creds  func() (enabled bool, username, password string)
	mu     sync.Mutex
	tokens map[string]tokenRec
}

// New binds the service to the current credentials.
func New(creds func() (bool, string, string)) *Service {
	return &Service{
		creds:  creds,
		tokens: map[string]tokenRec{},
	}
}

// Login accepts any credentials when auth is disabled.
// The empty token tells the dashboard it does not need to store one.
func (s *Service) Login(username, password string) (token string, ok bool) {
	enabled, sum, user, pass := s.current()
	if !enabled {
		return "", true
	}
	if !same(username, user) || !same(password, pass) {
		return "", false
	}
	buf := make([]byte, 32)
	if _, err := rand.Read(buf); err != nil {
		return "", false
	}
	token = hex.EncodeToString(buf)
	s.mu.Lock()
	s.tokens[token] = tokenRec{exp: time.Now().Add(24 * time.Hour), cred: sum}
	s.mu.Unlock()
	return token, true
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
	if !ok || time.Now().After(rec.exp) || rec.cred != sum {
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
