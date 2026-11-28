// Package config stores the dashboard settings as one JSON document.
package config

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"sync"
)

// Store is the on-disk dashboard configuration.
type Store struct {
	mu       sync.Mutex
	path     string
	musicDir string
	movieDir string
	data     map[string]any
}

// Open reads the config file, creating it from defaults when it is missing.
// musicDir and movieDir are the virtual library paths, such as /Music and /Videos.
func Open(path, musicDir, movieDir string) (*Store, error) {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return nil, err
	}
	s := &Store{path: path, data: map[string]any{}, musicDir: musicDir, movieDir: movieDir}
	if err := s.load(); err != nil {
		return nil, err
	}
	return s, nil
}

// Get returns a copy of the current configuration.
func (s *Store) Get() map[string]any {
	s.mu.Lock()
	defer s.mu.Unlock()
	return clone(s.data)
}

// Merge replaces the top-level keys present in patch and saves the file.
// Module layout and the browser apiURL stay on the client.
func (s *Store) Merge(patch map[string]any) error {
	if patch == nil {
		return nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	delete(patch, "modules")
	delete(patch, "apiURL")
	for k, v := range patch {
		s.data[k] = v
	}
	return s.saveLocked()
}

// Auth reports whether sign-in is required and the expected credentials.
func (s *Store) Auth() (enabled bool, username, password string) {
	cfg := s.Get()
	auth, _ := cfg["auth"].(map[string]any)
	if auth == nil {
		return false, "", ""
	}
	enabled, _ = auth["enabled"].(bool)
	username, _ = auth["username"].(string)
	password, _ = auth["password"].(string)
	return enabled, username, password
}

func (s *Store) load() error {
	b, err := os.ReadFile(s.path)
	if errors.Is(err, os.ErrNotExist) {
		s.data = s.defaults()
		return s.saveLocked()
	}
	if err != nil {
		return err
	}
	if len(b) == 0 {
		s.data = s.defaults()
		return s.saveLocked()
	}
	if err := json.Unmarshal(b, &s.data); err != nil {
		return err
	}
	if s.data == nil {
		s.data = map[string]any{}
	}
	if fillDefaults(s.data, s.defaults()) {
		return s.saveLocked()
	}
	return nil
}

func (s *Store) saveLocked() error {
	b, err := json.MarshalIndent(s.data, "", "  ")
	if err != nil {
		return err
	}
	b = append(b, '\n')
	tmp := s.path + ".tmp"
	if err := os.WriteFile(tmp, b, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, s.path)
}

func (s *Store) defaults() map[string]any {
	music, movies := s.musicDir, s.movieDir
	if music == "" {
		music = "/Music"
	}
	if movies == "" {
		movies = "/Videos"
	}
	return map[string]any{
		"deviceName": "Living Room Cloud",
		"musicDir":   music,
		"movieDir":   movies,
		"sd":         map[string]any{"initialized": true},
		"auth": map[string]any{
			"enabled":  false,
			"username": "admin",
			"password": "",
		},
		"log": map[string]any{
			"file":  "/livingroom.log",
			"useSD": false,
		},
		"wifi": map[string]any{
			"mode": "client",
			"client": map[string]any{
				"ssid":     "",
				"password": "",
			},
			"accessPoint": map[string]any{
				"ssid":     "livingroom",
				"password": "",
			},
			"power": map[string]any{
				"txPower":   19.5,
				"powerSave": "none",
			},
		},
		"modules": []any{
			map[string]any{"type": "systemInfo", "info": "network", "name": "Network", "key": 1},
			map[string]any{"type": "systemInfo", "info": "memory", "name": "Memory", "key": 2},
			map[string]any{"type": "systemInfo", "info": "storage", "name": "Storage", "key": 3},
			map[string]any{"type": "musicPlayer", "name": "Music", "musicDir": music, "key": 4},
			map[string]any{"type": "moviePlayer", "name": "Videos", "videoDir": movies, "movieDir": movies, "key": 5},
		},
	}
}

func fillDefaults(dst, defs map[string]any) bool {
	added := false
	for k, v := range defs {
		existing, ok := dst[k]
		if !ok {
			dst[k] = v
			added = true
			continue
		}
		em, eok := existing.(map[string]any)
		dm, dok := v.(map[string]any)
		if eok && dok && fillDefaults(em, dm) {
			added = true
		}
	}
	return added
}

func clone(v map[string]any) map[string]any {
	b, err := json.Marshal(v)
	if err != nil {
		return map[string]any{}
	}
	var out map[string]any
	if err := json.Unmarshal(b, &out); err != nil || out == nil {
		return map[string]any{}
	}
	return out
}
