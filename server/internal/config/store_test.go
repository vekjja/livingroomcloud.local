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
	// The username of a device set up before there were two passwords is
	// no longer asked for, and not shown.
	if auth["passwordSet"] != true || auth["viewerPasswordSet"] != false || auth["enabled"] != true || auth["username"] != nil {
		t.Fatalf("auth = %#v", auth)
	}
	// The server itself still has it, and it is on disk for the next start.
	if enabled, admin, viewer := s.Auth(); !enabled || admin != "correct horse" || viewer != "" {
		t.Fatalf("stored = %v %q %q", enabled, admin, viewer)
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
	if enabled, admin, _ := s.Auth(); !enabled || admin != "correct horse" {
		t.Fatalf("stored = %v %q", enabled, admin)
	}
	if s.Public()["deviceName"] != "Den" {
		t.Fatalf("config = %#v", s.Public())
	}
	// A new password replaces the old one.
	if err := s.Merge(map[string]any{"auth": map[string]any{"password": "battery staple"}}); err != nil {
		t.Fatal(err)
	}
	if _, admin, _ := s.Auth(); admin != "battery staple" {
		t.Fatalf("password = %q", admin)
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

func TestTheViewerPassword(t *testing.T) {
	s, _ := openStore(t)
	if err := s.Merge(map[string]any{"auth": map[string]any{"enabled": true, "password": "correct horse", "viewerPassword": "popcorn"}}); err != nil {
		t.Fatal(err)
	}
	auth := authOf(s.Public())
	if _, ok := auth["viewerPassword"]; ok || auth["viewerPasswordSet"] != true {
		t.Fatalf("the viewer password was handed out, or not reported: %#v", auth)
	}
	if _, admin, viewer := s.Auth(); admin != "correct horse" || viewer != "popcorn" {
		t.Fatalf("stored = %q %q", admin, viewer)
	}
	// What the dashboard sends back keeps both.
	if err := s.Merge(map[string]any{"auth": authOf(s.Public())}); err != nil {
		t.Fatal(err)
	}
	if _, admin, viewer := s.Auth(); admin != "correct horse" || viewer != "popcorn" {
		t.Fatalf("after saving what the dashboard holds = %q %q", admin, viewer)
	}
	// The two cannot be the same.
	err := s.Merge(map[string]any{"auth": map[string]any{"viewerPassword": "correct horse"}})
	if !errors.Is(err, ErrSamePassword) {
		t.Fatalf("a viewer password like the admin password: %v", err)
	}
	if err := s.Merge(map[string]any{"auth": map[string]any{"removeViewerPassword": true}}); err != nil {
		t.Fatal(err)
	}
	if _, _, viewer := s.Auth(); viewer != "" || authOf(s.Public())["viewerPasswordSet"] != false {
		t.Fatalf("the viewer password was not removed: %q", viewer)
	}
	if _, ok := authOf(s.Get())["removeViewerPassword"]; ok {
		t.Fatal("the instruction to remove it was stored")
	}
}
