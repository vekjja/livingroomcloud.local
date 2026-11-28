package config

import (
	"os"
	"path/filepath"
	"testing"
)

func TestResolveUsesExplicitFile(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "livingroomcloud.config")
	if err := os.WriteFile(path, []byte(`{"listen":":80","music":"/m","videos":"/v"}`), 0o644); err != nil {
		t.Fatal(err)
	}
	got, err := Resolve(path)
	if err != nil || got != path {
		t.Fatalf("resolve %q %v", got, err)
	}
	host, err := Read(got)
	if err != nil {
		t.Fatal(err)
	}
	if host.Listen != ":80" || host.Music != "/m" || host.Videos != "/v" {
		t.Fatalf("host = %#v", host)
	}
}

func TestResolveMissingExplicitFile(t *testing.T) {
	if _, err := Resolve(filepath.Join(t.TempDir(), "missing.config")); err == nil {
		t.Fatal("expected an error for a missing explicit config")
	}
}

func TestResolveEnvAndEmptyFile(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "livingroomcloud.config")
	if err := os.WriteFile(path, []byte(" \n"), 0o644); err != nil {
		t.Fatal(err)
	}
	t.Setenv("LIVINGROOM_CONFIG", path)
	got, err := Resolve("")
	if err != nil || got != path {
		t.Fatalf("resolve %q %v", got, err)
	}
	host, err := Read(got)
	if err != nil {
		t.Fatal(err)
	}
	if host != (Host{}) {
		t.Fatalf("empty file host = %#v", host)
	}
}

func TestResolvePrefersWorkingDirectory(t *testing.T) {
	dir := t.TempDir()
	home := t.TempDir()
	t.Chdir(dir)
	t.Setenv("HOME", home)
	local := filepath.Join(dir, FileName)
	if err := os.WriteFile(local, []byte(`{"listen":":8080","log":"logs/livingroom.log"}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(home, HomeName), []byte(`{"listen":":80"}`), 0o644); err != nil {
		t.Fatal(err)
	}
	got, err := Resolve("")
	if err != nil || got != local {
		t.Fatalf("resolve %q %v", got, err)
	}
	host, err := Read(got)
	if err != nil {
		t.Fatal(err)
	}
	wantLog := filepath.Join(dir, "logs", "livingroom.log")
	if host.Listen != ":8080" || host.Log != wantLog {
		t.Fatalf("host = %#v", host)
	}
}

func TestResolveFallsBackToHomeFile(t *testing.T) {
	dir := t.TempDir()
	home := t.TempDir()
	t.Chdir(dir)
	t.Setenv("HOME", home)
	homeFile := filepath.Join(home, HomeName)
	if err := os.WriteFile(homeFile, []byte(`{"music":"~/Music","videos":"~/Videos"}`), 0o644); err != nil {
		t.Fatal(err)
	}
	got, err := Resolve("")
	if err != nil || got != homeFile {
		t.Fatalf("resolve %q %v", got, err)
	}
	host, err := Read(got)
	if err != nil {
		t.Fatal(err)
	}
	if host.Music != filepath.Join(home, "Music") || host.Videos != filepath.Join(home, "Videos") {
		t.Fatalf("host = %#v", host)
	}
}

func TestReadRejectsInvalidJSON(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "livingroomcloud.config")
	if err := os.WriteFile(path, []byte("{"), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := Read(path); err == nil {
		t.Fatal("expected invalid json to fail")
	}
}
