package auth

import (
	"errors"
	"fmt"
	"testing"
	"time"
)

func service(enabled bool) (*Service, *time.Time) {
	now := time.Date(2026, 12, 3, 12, 0, 0, 0, time.UTC)
	s := New(func() (bool, string, string) { return enabled, "admin", "correct horse" })
	s.now = func() time.Time { return now }
	return s, &now
}

func locked(err error) time.Duration {
	var lock *LockedError
	if errors.As(err, &lock) {
		return lock.Wait
	}
	return 0
}

func TestLoginIssuesATokenThatExpires(t *testing.T) {
	s, now := service(true)
	token, err := s.Login("10.0.0.5", "admin", "correct horse")
	if err != nil || len(token) != 64 {
		t.Fatalf("token = %q %v", token, err)
	}
	if !s.Valid(token) || s.Valid("") || s.Valid("nope") {
		t.Fatal("token check")
	}
	*now = now.Add(tokenLife + time.Minute)
	if s.Valid(token) {
		t.Fatal("an expired token still works")
	}
}

func TestSignInTurnedOffAcceptsAnyone(t *testing.T) {
	s, _ := service(false)
	token, err := s.Login("10.0.0.5", "", "")
	if err != nil || token != "" {
		t.Fatalf("token = %q %v", token, err)
	}
	if !s.Valid("") || s.Enabled() {
		t.Fatal("sign-in is off")
	}
}

func TestWrongPasswordsLockTheClientOut(t *testing.T) {
	s, now := service(true)
	for i := 1; i < freeMisses; i++ {
		if _, err := s.Login("10.0.0.5", "admin", fmt.Sprint("guess", i)); !errors.Is(err, ErrInvalid) {
			t.Fatalf("miss %d: %v", i, err)
		}
	}
	// The fifth miss starts the wait.
	_, err := s.Login("10.0.0.5", "admin", "guess5")
	if locked(err) != firstLock {
		t.Fatalf("fifth miss: %v", err)
	}
	// The right password does not get through while it lasts, so a
	// program cannot keep guessing.
	if _, err := s.Login("10.0.0.5", "admin", "correct horse"); locked(err) == 0 {
		t.Fatalf("signed in during the wait: %v", err)
	}
	// Someone else is not held up by it.
	if _, err := s.Login("10.0.0.6", "admin", "correct horse"); err != nil {
		t.Fatalf("another client: %v", err)
	}
	// Each further miss doubles the wait, up to a limit.
	*now = now.Add(firstLock + time.Second)
	if _, err := s.Login("10.0.0.5", "admin", "guess6"); locked(err) != 2*firstLock {
		t.Fatalf("sixth miss: %v", err)
	}
	for i := 0; i < 12; i++ {
		*now = now.Add(longLock + time.Second)
		_, err = s.Login("10.0.0.5", "admin", "again")
	}
	if locked(err) != longLock {
		t.Fatalf("the wait should stop growing at %s: %v", longLock, err)
	}
	// After the wait the right password works and clears the record.
	*now = now.Add(longLock + time.Second)
	if _, err := s.Login("10.0.0.5", "admin", "correct horse"); err != nil {
		t.Fatalf("after the wait: %v", err)
	}
	if _, err := s.Login("10.0.0.5", "admin", "typo"); !errors.Is(err, ErrInvalid) {
		t.Fatalf("a typo after signing in: %v", err)
	}
}

func TestAnEmptyPasswordIsNotCountedAsAGuess(t *testing.T) {
	s, _ := service(true)
	for i := 0; i < 50; i++ {
		if _, err := s.Login("10.0.0.5", "", ""); !errors.Is(err, ErrInvalid) {
			t.Fatalf("probe %d: %v", i, err)
		}
	}
	if _, err := s.Login("10.0.0.5", "admin", "correct horse"); err != nil {
		t.Fatalf("locked out by probes: %v", err)
	}
}

func TestMissesAreForgottenAfterAQuietSpell(t *testing.T) {
	s, now := service(true)
	for i := 1; i < freeMisses; i++ {
		_, _ = s.Login("10.0.0.5", "admin", "typo")
	}
	*now = now.Add(forgetAfter + time.Minute)
	if _, err := s.Login("10.0.0.5", "admin", "typo"); !errors.Is(err, ErrInvalid) {
		t.Fatalf("an old record still counted: %v", err)
	}
}

func TestClientRecordsAreBounded(t *testing.T) {
	s, now := service(true)
	for i := 0; i < maxClients+500; i++ {
		*now = now.Add(time.Millisecond)
		_, _ = s.Login(fmt.Sprint("client-", i), "admin", "guess")
	}
	if len(s.misses) > maxClients {
		t.Fatalf("%d clients remembered", len(s.misses))
	}
}

func TestChangingThePasswordEndsOldTokens(t *testing.T) {
	password := "one"
	s := New(func() (bool, string, string) { return true, "admin", password })
	token, err := s.Login("c", "admin", "one")
	if err != nil {
		t.Fatal(err)
	}
	password = "two"
	if s.Valid(token) {
		t.Fatal("a token from the old password still works")
	}
}
