package config

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func openStore(t *testing.T) (*Store, string) {
	t.Helper()
	path := filepath.Join(t.TempDir(), "config.json")
	s, err := Open(path, "/Music", "/Videos")
	if err != nil {
		t.Fatal(err)
	}
	return s, path
}

func authOf(cfg map[string]any) map[string]any {
	auth, _ := cfg["auth"].(map[string]any)
	return auth
}

func TestPublicNeverHoldsThePassword(t *testing.T) {
	s, path := openStore(t)
	if err := s.Merge(map[string]any{"auth": map[string]any{"enabled": true, "username": "kev", "password": "correct horse"}}); err != nil {
		t.Fatal(err)
	}
	public := s.Public()
	auth := authOf(public)
	if _, ok := auth["password"]; ok {
		t.Fatalf("the password was handed out: %#v", auth)
	}
	if auth["passwordSet"] != true || auth["enabled"] != true || auth["username"] != "kev" {
		t.Fatalf("auth = %#v", auth)
	}
	// The server itself still has it, and it is on disk for the next start.
	if enabled, user, password := s.Auth(); !enabled || user != "kev" || password != "correct horse" {
		t.Fatalf("stored = %v %q %q", enabled, user, password)
	}
	saved, err := os.ReadFile(path)
	if err != nil || !strings.Contains(string(saved), "correct horse") || strings.Contains(string(saved), "passwordSet") {
		t.Fatalf("file = %s %v", saved, err)
	}
}

// The dashboard sends back what it was given, which has no password.
// That must not wipe the one that is stored.
func TestSavingWithoutAPasswordKeepsIt(t *testing.T) {
	s, _ := openStore(t)
	if err := s.Merge(map[string]any{"auth": map[string]any{"enabled": true, "username": "kev", "password": "correct horse"}}); err != nil {
		t.Fatal(err)
	}
	for _, patch := range []map[string]any{
		{"deviceName": "Den"},
		{"auth": map[string]any{"enabled": true, "username": "kevin", "passwordSet": true}},
		{"auth": map[string]any{"enabled": true, "username": "kevin", "password": ""}},
	} {
		if err := s.Merge(patch); err != nil {
			t.Fatal(err)
		}
	}
	if enabled, user, password := s.Auth(); !enabled || user != "kevin" || password != "correct horse" {
		t.Fatalf("stored = %v %q %q", enabled, user, password)
	}
	if s.Public()["deviceName"] != "Den" {
		t.Fatalf("config = %#v", s.Public())
	}
	// A new password replaces the old one.
	if err := s.Merge(map[string]any{"auth": map[string]any{"password": "battery staple"}}); err != nil {
		t.Fatal(err)
	}
	if _, _, password := s.Auth(); password != "battery staple" {
		t.Fatalf("password = %q", password)
	}
}

func TestSignInCannotBeTurnedOnWithoutAPassword(t *testing.T) {
	s, _ := openStore(t)
	err := s.Merge(map[string]any{"deviceName": "Den", "auth": map[string]any{"enabled": true, "username": "kev"}})
	if !errors.Is(err, ErrPasswordRequired) {
		t.Fatalf("err = %v", err)
	}
	// Nothing from a refused save is kept.
	if enabled, _, _ := s.Auth(); enabled || s.Public()["deviceName"] == "Den" {
		t.Fatalf("a refused save was applied: %#v", s.Public())
	}
	if err := s.Merge(map[string]any{"auth": "yes"}); err == nil {
		t.Fatal("auth has to be an object")
	}
}

func TestSignInWithoutAPasswordIsTurnedOffOnLoad(t *testing.T) {
	path := filepath.Join(t.TempDir(), "config.json")
	if err := os.WriteFile(path, []byte(`{"auth":{"enabled":true,"username":"admin","password":""}}`), 0o600); err != nil {
		t.Fatal(err)
	}
	s, err := Open(path, "/Music", "/Videos")
	if err != nil {
		t.Fatal(err)
	}
	if enabled, _, _ := s.Auth(); enabled {
		t.Fatal("sign-in is on with nothing to sign in with")
	}
}

func TestBrowserOnlyKeysAreNotStored(t *testing.T) {
	s, _ := openStore(t)
	if err := s.Merge(map[string]any{"modules": []any{"x"}, "apiURL": "http://x", "deviceName": "Den"}); err != nil {
		t.Fatal(err)
	}
	cfg := s.Public()
	if _, ok := cfg["modules"]; ok {
		t.Fatalf("config = %#v", cfg)
	}
	if _, ok := cfg["apiURL"]; ok || cfg["deviceName"] != "Den" {
		t.Fatalf("config = %#v", cfg)
	}
}
