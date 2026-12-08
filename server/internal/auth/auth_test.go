package auth

import (
	"errors"
	"fmt"
	"testing"
	"time"
)

func service(required bool) (*Service, *time.Time) {
	now := time.Date(2026, 12, 3, 12, 0, 0, 0, time.UTC)
	s := New(func() Passwords { return Passwords{Required: required, Admin: "correct horse", Viewer: "popcorn"} })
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

func valid(s *Service, token string) bool {
	_, ok := s.Valid(token)
	return ok
}

func TestLoginIssuesATokenThatExpires(t *testing.T) {
	s, now := service(true)
	token, role, err := s.Login("10.0.0.5", "correct horse")
	if err != nil || len(token) != 64 || role != Admin {
		t.Fatalf("token = %q %q %v", token, role, err)
	}
	if got, ok := s.Valid(token); !ok || got != Admin || valid(s, "") || valid(s, "nope") {
		t.Fatal("token check")
	}
	*now = now.Add(tokenLife + time.Minute)
	if valid(s, token) {
		t.Fatal("an expired token still works")
	}
}

func TestEachPasswordGivesItsRole(t *testing.T) {
	s, _ := service(true)
	token, role, err := s.Login("10.0.0.5", "popcorn")
	if err != nil || role != Viewer {
		t.Fatalf("the viewer password: %q %v", role, err)
	}
	if got, ok := s.Valid(token); !ok || got != Viewer {
		t.Fatalf("a viewer token is %q %v", got, ok)
	}
	// With no viewer password, an empty one is not it.
	none := New(func() Passwords { return Passwords{Required: true, Admin: "correct horse"} })
	if _, _, err := none.Login("c", ""); !errors.Is(err, ErrInvalid) {
		t.Fatalf("an empty password with no viewer password: %v", err)
	}
}

func TestNoPasswordRequiredAcceptsAnyoneAsAdmin(t *testing.T) {
	s, _ := service(false)
	token, role, err := s.Login("10.0.0.5", "")
	if err != nil || token != "" || role != Admin {
		t.Fatalf("token = %q %q %v", token, role, err)
	}
	if got, ok := s.Valid(""); !ok || got != Admin || s.Enabled() {
		t.Fatal("no password is required")
	}
}

func TestWrongPasswordsLockTheClientOut(t *testing.T) {
	s, now := service(true)
	for i := 1; i < freeMisses; i++ {
		if _, _, err := s.Login("10.0.0.5", fmt.Sprint("guess", i)); !errors.Is(err, ErrInvalid) {
			t.Fatalf("miss %d: %v", i, err)
		}
	}
	// The fifth miss starts the wait.
	_, _, err := s.Login("10.0.0.5", "guess5")
	if locked(err) != firstLock {
		t.Fatalf("fifth miss: %v", err)
	}
	// The right password does not get through while it lasts, so a
	// program cannot keep guessing.
	if _, _, err := s.Login("10.0.0.5", "correct horse"); locked(err) == 0 {
		t.Fatalf("signed in during the wait: %v", err)
	}
	// Someone else is not held up by it.
	if _, _, err := s.Login("10.0.0.6", "correct horse"); err != nil {
		t.Fatalf("another client: %v", err)
	}
	// Each further miss doubles the wait, up to a limit.
	*now = now.Add(firstLock + time.Second)
	if _, _, err := s.Login("10.0.0.5", "guess6"); locked(err) != 2*firstLock {
		t.Fatalf("sixth miss: %v", err)
	}
	for i := 0; i < 12; i++ {
		*now = now.Add(longLock + time.Second)
		_, _, err = s.Login("10.0.0.5", "again")
	}
	if locked(err) != longLock {
		t.Fatalf("the wait should stop growing at %s: %v", longLock, err)
	}
	// After the wait the right password works and clears the record.
	*now = now.Add(longLock + time.Second)
	if _, _, err := s.Login("10.0.0.5", "correct horse"); err != nil {
		t.Fatalf("after the wait: %v", err)
	}
	if _, _, err := s.Login("10.0.0.5", "typo"); !errors.Is(err, ErrInvalid) {
		t.Fatalf("a typo after signing in: %v", err)
	}
}

func TestAnEmptyPasswordIsNotCountedAsAGuess(t *testing.T) {
	s, _ := service(true)
	for i := 0; i < 50; i++ {
		if _, _, err := s.Login("10.0.0.5", ""); !errors.Is(err, ErrInvalid) {
			t.Fatalf("probe %d: %v", i, err)
		}
	}
	if _, _, err := s.Login("10.0.0.5", "correct horse"); err != nil {
		t.Fatalf("locked out by probes: %v", err)
	}
}

func TestMissesAreForgottenAfterAQuietSpell(t *testing.T) {
	s, now := service(true)
	for i := 1; i < freeMisses; i++ {
		_, _, _ = s.Login("10.0.0.5", "typo")
	}
	*now = now.Add(forgetAfter + time.Minute)
	if _, _, err := s.Login("10.0.0.5", "typo"); !errors.Is(err, ErrInvalid) {
		t.Fatalf("an old record still counted: %v", err)
	}
}

func TestClientRecordsAreBounded(t *testing.T) {
	s, now := service(true)
	for i := 0; i < maxClients+500; i++ {
		*now = now.Add(time.Millisecond)
		_, _, _ = s.Login(fmt.Sprint("client-", i), "guess")
	}
	if len(s.misses) > maxClients {
		t.Fatalf("%d clients remembered", len(s.misses))
	}
}

func TestChangingAPasswordEndsOnlyItsTokens(t *testing.T) {
	p := Passwords{Required: true, Admin: "one", Viewer: "watch"}
	s := New(func() Passwords { return p })
	admin, _, err := s.Login("c", "one")
	if err != nil {
		t.Fatal(err)
	}
	viewer, _, err := s.Login("c", "watch")
	if err != nil {
		t.Fatal(err)
	}
	p.Viewer = "look"
	if valid(s, viewer) || !valid(s, admin) {
		t.Fatal("a new viewer password ends viewer tokens, and only those")
	}
	p.Admin = "two"
	if valid(s, admin) {
		t.Fatal("a token from the old admin password still works")
	}
	// Taking the viewer password away ends what it let in.
	viewer, _, _ = s.Login("c", "look")
	p.Viewer = ""
	if valid(s, viewer) {
		t.Fatal("a viewer token outlived the viewer password")
	}
}

func TestLesser(t *testing.T) {
	cases := [][3]string{{Admin, Admin, Admin}, {Admin, Viewer, Viewer}, {Viewer, Admin, Viewer}, {Admin, "", Viewer}, {"owner", Admin, Viewer}}
	for _, c := range cases {
		if got := Lesser(c[0], c[1]); got != c[2] {
			t.Errorf("Lesser(%q, %q) = %q, want %q", c[0], c[1], got, c[2])
		}
	}
}

func TestTheLesserOfTwoRoles(t *testing.T) {
	for _, c := range []struct{ a, b, want string }{
		{Admin, Admin, Admin},
		{Admin, Downloader, Downloader},
		{Downloader, Admin, Downloader},
		{Downloader, Viewer, Viewer},
		{Admin, Viewer, Viewer},
		{Admin, "captain", Viewer},
		{"", Downloader, Viewer},
	} {
		if got := Lesser(c.a, c.b); got != c.want {
			t.Errorf("Lesser(%q, %q) = %q, want %q", c.a, c.b, got, c.want)
		}
	}
	if !Can(Admin, Downloader) || !Can(Downloader, Downloader) || Can(Viewer, Downloader) || Can(Downloader, Admin) || Can("captain", Downloader) {
		t.Fatal("a role reached past what it may do")
	}
}
