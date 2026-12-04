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

// ErrPasswordRequired is returned when sign-in would be turned on with no
// password to check against.
var ErrPasswordRequired = errors.New("set a password before turning sign-in on")

// Get returns a copy of the stored configuration, password included.
// It is for the server. The dashboard gets Public.
func (s *Store) Get() map[string]any {
	s.mu.Lock()
	defer s.mu.Unlock()
	return clone(s.data)
}

// Public is the configuration the dashboard sees. The sign-in password
// never leaves the server: auth.passwordSet says whether there is one.
func (s *Store) Public() map[string]any {
	cfg := s.Get()
	auth, _ := cfg["auth"].(map[string]any)
	if auth == nil {
		auth = map[string]any{}
		cfg["auth"] = auth
	}
	password, _ := auth["password"].(string)
	delete(auth, "password")
	auth["passwordSet"] = password != ""
	return cfg
}

// Merge replaces the top-level keys present in patch and saves the file.
// Module layout and the browser apiURL stay on the client.
//
// The auth key is merged field by field, because the dashboard never holds
// the password: a patch without one, or with an empty one, keeps the
// password that is stored.
func (s *Store) Merge(patch map[string]any) error {
	if patch == nil {
		return nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, key := range []string{"modules", "apiURL", "wifi", "sd", "log"} {
		delete(patch, key)
	}
	next := clone(s.data)
	for k, v := range patch {
		if k == "auth" {
			merged, err := mergeAuth(next["auth"], v)
			if err != nil {
				return err
			}
			next[k] = merged
			continue
		}
		next[k] = v
	}
	previous := s.data
	s.data = next
	if err := s.saveLocked(); err != nil {
		s.data = previous
		return err
	}
	return nil
}

func mergeAuth(stored, patch any) (map[string]any, error) {
	out := map[string]any{}
	if have, ok := stored.(map[string]any); ok {
		for k, v := range have {
			out[k] = v
		}
	}
	change, ok := patch.(map[string]any)
	if !ok {
		return nil, errors.New("auth must be an object")
	}
	for k, v := range change {
		switch k {
		case "passwordSet":
			// Reported by Public, never stored.
		case "password":
			if password, _ := v.(string); password != "" {
				out[k] = password
			}
		default:
			out[k] = v
		}
	}
	enabled, _ := out["enabled"].(bool)
	password, _ := out["password"].(string)
	if enabled && password == "" {
		return nil, ErrPasswordRequired
	}
	return out, nil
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
	changed := fillDefaults(s.data, s.defaults())
	if pruneUnused(s.data) {
		changed = true
	}
	if auth, ok := s.data["auth"].(map[string]any); ok {
		enabled, _ := auth["enabled"].(bool)
		password, _ := auth["password"].(string)
		if enabled && password == "" {
			// Sign-in with no password kept nobody out, and it can no
			// longer be signed in to. Off says what it is.
			auth["enabled"] = false
			changed = true
		}
	}
	if changed {
		return s.saveLocked()
	}
	return nil
}

// pruneUnused drops settings left over from the original device.
// The dashboard keeps its module layout in the browser, and this host does
// not configure Wi-Fi, an SD card flag, or a separate log path.
func pruneUnused(data map[string]any) bool {
	removed := false
	for _, key := range []string{"modules", "wifi", "sd", "log", "apiURL"} {
		if _, ok := data[key]; ok {
			delete(data, key)
			removed = true
		}
	}
	return removed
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
		"auth": map[string]any{
			"enabled":  false,
			"username": "admin",
			"password": "",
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
