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
	if enabled, admin, downloader, viewer := s.Auth(); !enabled || admin != "correct horse" || downloader != "" || viewer != "" {
		t.Fatalf("stored = %v %q %q %q", enabled, admin, downloader, viewer)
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
	if enabled, admin, _, _ := s.Auth(); !enabled || admin != "correct horse" {
		t.Fatalf("stored = %v %q", enabled, admin)
	}
	if s.Public()["deviceName"] != "Den" {
		t.Fatalf("config = %#v", s.Public())
	}
	// A new password replaces the old one.
	if err := s.Merge(map[string]any{"auth": map[string]any{"password": "battery staple"}}); err != nil {
		t.Fatal(err)
	}
	if _, admin, _, _ := s.Auth(); admin != "battery staple" {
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
	if enabled, _, _, _ := s.Auth(); enabled || s.Public()["deviceName"] == "Den" {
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
	if enabled, _, _, _ := s.Auth(); enabled {
		t.Fatal("sign-in is on with nothing to sign in with")
	}
}

func TestTheOldDefaultNameLosesItsCloud(t *testing.T) {
	path := filepath.Join(t.TempDir(), "config.json")
	if err := os.WriteFile(path, []byte(`{"deviceName": "Living Room Cloud"}`), 0o600); err != nil {
		t.Fatal(err)
	}
	s, err := Open(path, "/Music", "/Videos")
	if err != nil {
		t.Fatal(err)
	}
	if got := s.Text("deviceName"); got != "Living Room" {
		t.Fatalf("deviceName = %q", got)
	}
	// A name that was given by hand stays as it is.
	if err := s.Merge(map[string]any{"deviceName": "Cloud Nine"}); err != nil {
		t.Fatal(err)
	}
	again, err := Open(path, "/Music", "/Videos")
	if err != nil {
		t.Fatal(err)
	}
	if got := again.Text("deviceName"); got != "Cloud Nine" {
		t.Fatalf("deviceName = %q", got)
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
	if _, admin, _, viewer := s.Auth(); admin != "correct horse" || viewer != "popcorn" {
		t.Fatalf("stored = %q %q", admin, viewer)
	}
	// What the dashboard sends back keeps both.
	if err := s.Merge(map[string]any{"auth": authOf(s.Public())}); err != nil {
		t.Fatal(err)
	}
	if _, admin, _, viewer := s.Auth(); admin != "correct horse" || viewer != "popcorn" {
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
	if _, _, _, viewer := s.Auth(); viewer != "" || authOf(s.Public())["viewerPasswordSet"] != false {
		t.Fatalf("the viewer password was not removed: %q", viewer)
	}
	if _, ok := authOf(s.Get())["removeViewerPassword"]; ok {
		t.Fatal("the instruction to remove it was stored")
	}
}

// The readers that do not copy the settings must say what the copy says.
// The hash of the terminal's password guards a shell. It is not shown, and
// saving settings does not touch it.
func TestTheTerminalsPasswordIsApart(t *testing.T) {
	s, path := openStore(t)
	if s.TerminalHash() != "" {
		t.Fatal("a new device's terminal has a password")
	}
	if err := s.SetTerminalHash("hash-one"); err != nil {
		t.Fatal(err)
	}
	if _, ok := authOf(s.Public())["terminalPasswordHash"]; ok {
		t.Fatalf("the hash was handed out: %#v", s.Public())
	}
	for _, value := range []any{"hash-two", "", nil} {
		if err := s.Merge(map[string]any{"auth": map[string]any{"terminalPasswordHash": value, "enabled": false}}); err != nil {
			t.Fatal(err)
		}
		if got := s.TerminalHash(); got != "hash-one" {
			t.Fatalf("saving settings changed it to %q", got)
		}
	}
	again, err := Open(path, "/Music", "/Videos")
	if err != nil || again.TerminalHash() != "hash-one" {
		t.Fatalf("after a restart: %q %v", again.TerminalHash(), err)
	}
	if err := again.SetTerminalHash(""); err != nil || again.TerminalHash() != "" {
		t.Fatalf("removed: %q %v", again.TerminalHash(), err)
	}
}

func TestReadingOneSettingMatchesTheWhole(t *testing.T) {
	s, _ := openStore(t)
	if err := s.Merge(map[string]any{
		"deviceName": "Den",
		"storage":    map[string]any{"downloads": "/media/Drive", "videos": "", "other": 7},
		"auth":       map[string]any{"enabled": true, "password": "secret", "viewerPassword": "popcorn"},
	}); err != nil {
		t.Fatal(err)
	}
	whole := s.Get()
	if got, _ := whole["deviceName"].(string); s.Text("deviceName") != got || got != "Den" {
		t.Fatalf("deviceName = %q, the whole says %q", s.Text("deviceName"), got)
	}
	if s.Text("missing") != "" || s.Text("storage") != "" {
		t.Fatal("a setting that is not text read as text")
	}
	storage := s.Texts("storage")
	if len(storage) != 2 || storage["downloads"] != "/media/Drive" || storage["videos"] != "" {
		t.Fatalf("storage = %#v", storage)
	}
	if len(s.Texts("missing")) != 0 || len(s.Texts("deviceName")) != 0 {
		t.Fatal("a group that is not there has values")
	}
	// What is handed out is a copy.
	storage["downloads"] = "changed"
	if s.Texts("storage")["downloads"] != "/media/Drive" {
		t.Fatal("changing the answer changed the settings")
	}
	auth, _ := whole["auth"].(map[string]any)
	required, admin, _, viewer := s.Auth()
	if required != auth["enabled"] || admin != auth["password"] || viewer != auth["viewerPassword"] {
		t.Fatalf("auth = %v %q %q, the whole says %#v", required, admin, viewer, auth)
	}
}

// The terminal is off until somebody turns it on. A device that gave its
// terminal a password before there was a switch keeps it.
func TestTheTerminalIsOffUnlessItWasChosen(t *testing.T) {
	s, err := Open(filepath.Join(t.TempDir(), "config.json"), "/Music", "/Videos")
	if err != nil {
		t.Fatal(err)
	}
	if s.TerminalEnabled() || authOf(s.Public())["terminalEnabled"] != false {
		t.Fatal("a new device has a terminal")
	}
	// Saving other settings does not turn it on.
	if err := s.Merge(map[string]any{"auth": map[string]any{"terminalEnabled": true, "enabled": false}}); err != nil {
		t.Fatal(err)
	}
	if s.TerminalEnabled() {
		t.Fatal("saving settings turned the terminal on")
	}
	// A password alone does not either, once the device has this switch.
	if err := s.SetTerminalHash("hash"); err != nil {
		t.Fatal(err)
	}
	if s.TerminalEnabled() {
		t.Fatal("a password turned the terminal on")
	}
	if err := s.SetTerminalEnabled(true); err != nil {
		t.Fatal(err)
	}
	if !s.TerminalEnabled() || authOf(s.Public())["terminalEnabled"] != true {
		t.Fatal("turned on, the terminal is off")
	}

	// From before the switch: a password and no choice.
	old := filepath.Join(t.TempDir(), "config.json")
	if err := os.WriteFile(old, []byte(`{"auth":{"terminalPasswordHash":"hash"}}`), 0o600); err != nil {
		t.Fatal(err)
	}
	was, err := Open(old, "/Music", "/Videos")
	if err != nil {
		t.Fatal(err)
	}
	if !was.TerminalEnabled() {
		t.Fatal("a device that used its terminal lost it")
	}
	// Removing the password does not take the terminal away by the way.
	if err := was.SetTerminalHash(""); err != nil {
		t.Fatal(err)
	}
	if !was.TerminalEnabled() {
		t.Fatal("removing the password turned the terminal off")
	}
}
