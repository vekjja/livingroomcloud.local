package auth

import (
	"errors"
	"strings"
	"sync"
	"testing"
	"time"
)

func gate(t *testing.T, password string) (g *Gate, set func(string), now *time.Time) {
	t.Helper()
	hash := ""
	set = func(password string) {
		t.Helper()
		hash = ""
		if password == "" {
			return
		}
		var err error
		if hash, err = HashPassword(password); err != nil {
			t.Fatal(err)
		}
	}
	set(password)
	at := time.Date(2026, 12, 10, 12, 0, 0, 0, time.UTC)
	g = NewGate(func() string { return hash })
	g.now = func() time.Time { return at }
	return g, set, &at
}

func TestOnlyAHashOfTheGatesPasswordIsKept(t *testing.T) {
	one, err := HashPassword("open sesame")
	if err != nil {
		t.Fatal(err)
	}
	two, _ := HashPassword("open sesame")
	if strings.Contains(one, "sesame") || one == two {
		t.Fatalf("hashes = %q %q", one, two)
	}
	if !matches(one, "open sesame") || matches(one, "open sesam") || matches(one, "") {
		t.Fatal("the hash does not tell the password from another")
	}
	for _, broken := range []string{"", "open sesame", "pbkdf2-sha256$0$AA$AA", "pbkdf2-sha256$x$AA$AA", "md5$1$AA$AA", "pbkdf2-sha256$300000$AA$"} {
		if matches(broken, "") || matches(broken, "open sesame") {
			t.Errorf("%q let somebody in", broken)
		}
	}
}

func TestAPassGetsItsHolderBackIn(t *testing.T) {
	g, set, now := gate(t, "open sesame")
	if !g.Closed() {
		t.Fatal("a gate with a password is closed")
	}
	if _, err := g.Enter("c", "open barley"); !errors.Is(err, ErrInvalid) {
		t.Fatalf("a wrong password: %v", err)
	}
	pass, err := g.Enter("c", "open sesame")
	if err != nil || len(pass) != 64 {
		t.Fatalf("pass = %q %v", pass, err)
	}
	if g.Valid("") || g.Valid("nope") {
		t.Fatal("a made-up pass got in")
	}
	// Each time it is used it is good for a while longer.
	for i := 0; i < 5; i++ {
		*now = now.Add(passLife - time.Minute)
		if !g.Valid(pass) {
			t.Fatalf("a pass in use ended, after %d times", i)
		}
	}
	*now = now.Add(passLife + time.Second)
	if g.Valid(pass) {
		t.Fatal("a pass nobody used for a while still works")
	}
	// Another password ends the passes given for the old one.
	if pass, err = g.Enter("c", "open sesame"); err != nil {
		t.Fatal(err)
	}
	set("something else")
	if g.Valid(pass) {
		t.Fatal("a pass outlived its password")
	}
	set("")
	if g.Closed() {
		t.Fatal("a gate with no password is open")
	}
}

func TestGuessingAtTheGateIsLockedOut(t *testing.T) {
	g, _, now := gate(t, "open sesame")
	// Made at once, they are still counted one by one.
	var wg sync.WaitGroup
	var mu sync.Mutex
	looked := 0
	for i := 0; i < 20; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if err := g.Check("relay", "guess"); errors.Is(err, ErrInvalid) {
				mu.Lock()
				looked++
				mu.Unlock()
			}
		}()
	}
	wg.Wait()
	if looked != freeMisses-1 {
		t.Fatalf("%d guesses were looked at, want %d", looked, freeMisses-1)
	}
	if err := g.Check("relay", "open sesame"); locked(err) != firstLock {
		t.Fatalf("the right password during the wait: %v", err)
	}
	if err := g.Check("10.0.0.5", "open sesame"); err != nil {
		t.Fatalf("somebody else: %v", err)
	}
	*now = now.Add(firstLock + time.Second)
	if err := g.Check("relay", "open sesame"); err != nil {
		t.Fatalf("after the wait: %v", err)
	}
}

func TestPassesAreBounded(t *testing.T) {
	g, _, now := gate(t, "")
	for i := 0; i < maxPasses; i++ {
		g.passes[strings.Repeat("x", i+1)] = passRec{exp: now.Add(time.Duration(i+1) * time.Minute)}
	}
	hash, _ := HashPassword("open sesame")
	g.hash = func() string { return hash }
	if _, err := g.Enter("c", "open sesame"); err != nil {
		t.Fatal(err)
	}
	if _, kept := g.passes["x"]; len(g.passes) != maxPasses || kept {
		t.Fatalf("%d passes, the one that ends first kept: %v", len(g.passes), kept)
	}
}
