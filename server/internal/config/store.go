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

// ErrPasswordRequired is returned when a password would be required with no
// admin password to check against.
var ErrPasswordRequired = errors.New("set an admin password before requiring a password")

// ErrSamePassword is returned when two roles would share a password. A
// person typing it could not be told apart.
var ErrSamePassword = errors.New("each role needs a password of its own")

// Get returns a copy of the stored configuration, password included.
// It is for the server. The dashboard gets Public.
func (s *Store) Get() map[string]any {
	s.mu.Lock()
	defer s.mu.Unlock()
	return clone(s.data)
}

// Public is the configuration the dashboard sees. The passwords never leave
// the server: auth.passwordSet, auth.downloaderPasswordSet and
// auth.viewerPasswordSet say whether there is one. auth.password is the
// admin password, under the name it had when it was the only one.
func (s *Store) Public() map[string]any {
	cfg := s.Get()
	auth, _ := cfg["auth"].(map[string]any)
	if auth == nil {
		auth = map[string]any{}
		cfg["auth"] = auth
	}
	password, _ := auth["password"].(string)
	downloader, _ := auth["downloaderPassword"].(string)
	viewer, _ := auth["viewerPassword"].(string)
	delete(auth, "password")
	delete(auth, "downloaderPassword")
	delete(auth, "viewerPassword")
	// Whether the terminal is on is said as it holds, also where nobody has
	// chosen yet.
	hash, _ := auth[terminalHash].(string)
	auth[terminalOn] = terminalEnabled(auth, hash)
	delete(auth, terminalHash)
	// Devices set up before there were two passwords had a username too.
	// Only the password is asked for now.
	delete(auth, "username")
	auth["passwordSet"] = password != ""
	auth["downloaderPasswordSet"] = downloader != ""
	auth["viewerPasswordSet"] = viewer != ""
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
	for _, key := range unusedKeys {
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
		case "passwordSet", "downloaderPasswordSet", "viewerPasswordSet", "username":
			// Reported by Public, or no longer asked for. Never stored.
		case terminalHash, terminalOn:
			// Only SetTerminalHash and SetTerminalEnabled change them.
		case "password", "downloaderPassword", "viewerPassword":
			// An empty one keeps the one that is stored.
			if password, _ := v.(string); password != "" {
				out[k] = password
			}
		case "removeDownloaderPassword":
			if remove, _ := v.(bool); remove {
				delete(out, "downloaderPassword")
			}
		case "removeViewerPassword":
			if remove, _ := v.(bool); remove {
				delete(out, "viewerPassword")
			}
		default:
			out[k] = v
		}
	}
	enabled, _ := out["enabled"].(bool)
	password, _ := out["password"].(string)
	downloader, _ := out["downloaderPassword"].(string)
	viewer, _ := out["viewerPassword"].(string)
	if enabled && password == "" {
		return nil, ErrPasswordRequired
	}
	if (viewer != "" && viewer == password) || (downloader != "" && (downloader == password || downloader == viewer)) {
		return nil, ErrSamePassword
	}
	return out, nil
}

// Auth reports whether a password is required, and the admin, downloader
// and viewer passwords. An empty downloader or viewer password means there
// is none.
//
// Every request asks this to check its token, so the values are read where
// they are, without copying the settings first.
func (s *Store) Auth() (required bool, admin, downloader, viewer string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	auth, _ := s.data["auth"].(map[string]any)
	if auth == nil {
		return false, "", "", ""
	}
	required, _ = auth["enabled"].(bool)
	admin, _ = auth["password"].(string)
	downloader, _ = auth["downloaderPassword"].(string)
	viewer, _ = auth["viewerPassword"].(string)
	return required, admin, downloader, viewer
}

// terminalOn is where it says whether the dashboard has a terminal at all.
//
// It has none unless somebody turned it on: a shell on the device is more
// than most owners ever want from a dashboard, and what is not there cannot
// be broken into. A device that was given a terminal password before there
// was this switch has plainly been using its terminal, and keeps it.
const terminalOn = "terminalEnabled"

func terminalEnabled(auth map[string]any, hash string) bool {
	if on, chosen := auth[terminalOn].(bool); chosen {
		return on
	}
	return hash != ""
}

// TerminalEnabled is whether the dashboard has a terminal.
func (s *Store) TerminalEnabled() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	auth, _ := s.data["auth"].(map[string]any)
	hash, _ := auth[terminalHash].(string)
	return terminalEnabled(auth, hash)
}

// SetTerminalEnabled turns the terminal on or off. Like its password it is
// apart from Merge: saving other settings cannot open a shell.
func (s *Store) SetTerminalEnabled(on bool) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	next := clone(s.data)
	auth, _ := next["auth"].(map[string]any)
	if auth == nil {
		auth = map[string]any{}
		next["auth"] = auth
	}
	auth[terminalOn] = on
	previous := s.data
	s.data = next
	if err := s.saveLocked(); err != nil {
		s.data = previous
		return err
	}
	return nil
}

// terminalHash is where the hash of the terminal's password is, beside the
// other passwords.
const terminalHash = "terminalPasswordHash"

// TerminalHash is the hash of the terminal's password, or empty when it has
// none.
func (s *Store) TerminalHash() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	auth, _ := s.data["auth"].(map[string]any)
	hash, _ := auth[terminalHash].(string)
	return hash
}

// SetTerminalHash changes the terminal's password, by its hash. An empty one
// removes it. It is apart from Merge, so that saving other settings cannot
// touch what guards a shell.
func (s *Store) SetTerminalHash(hash string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	next := clone(s.data)
	auth, _ := next["auth"].(map[string]any)
	if auth == nil {
		auth = map[string]any{}
		next["auth"] = auth
	}
	// Where nobody has chosen yet, whether the terminal is on goes by its
	// password. That is written down first, so that a new password, or none,
	// does not turn the terminal on or off by the way.
	if _, chosen := auth[terminalOn].(bool); !chosen {
		had, _ := auth[terminalHash].(string)
		auth[terminalOn] = had != ""
	}
	if hash == "" {
		delete(auth, terminalHash)
	} else {
		auth[terminalHash] = hash
	}
	previous := s.data
	s.data = next
	if err := s.saveLocked(); err != nil {
		s.data = previous
		return err
	}
	return nil
}

// Text is one setting that is a piece of text, such as "deviceName". It is
// empty when the setting is missing or is something else.
func (s *Store) Text(key string) string {
	s.mu.Lock()
	defer s.mu.Unlock()
	text, _ := s.data[key].(string)
	return text
}

// Texts is the pieces of text in one group of settings, such as "storage".
// It is for a caller that needs a few values often, where Get would copy
// every setting to hand over two of them.
func (s *Store) Texts(key string) map[string]string {
	s.mu.Lock()
	defer s.mu.Unlock()
	group, _ := s.data[key].(map[string]any)
	out := make(map[string]string, len(group))
	for name, value := range group {
		if text, ok := value.(string); ok {
			out[name] = text
		}
	}
	return out
}

// Decode reads one setting into into, the way JSON is read. A setting that
// is missing leaves into as it is.
func (s *Store) Decode(key string, into any) error {
	s.mu.Lock()
	value, ok := s.data[key]
	var b []byte
	var err error
	if ok {
		b, err = json.Marshal(value)
	}
	s.mu.Unlock()
	if !ok || err != nil {
		return err
	}
	return json.Unmarshal(b, into)
}

func (s *Store) load() error {
	b, err := os.ReadFile(s.path)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	// A file that is missing or empty starts from the defaults.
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
	if s.data["deviceName"] == oldDefaultName {
		// The logo stands for "Cloud", and comes after the name.
		s.data["deviceName"] = DefaultName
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

// unusedKeys are never stored: Merge leaves them out of a save, and
// pruneUnused takes them out of a file that still has them.
var unusedKeys = []string{"modules", "apiURL", "wifi", "sd", "log"}

// pruneUnused drops settings left over from the original device.
// The dashboard keeps its module layout in the browser, and this host does
// not configure Wi-Fi, an SD card flag, or a separate log path.
func pruneUnused(data map[string]any) bool {
	removed := false
	for _, key := range unusedKeys {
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

// DefaultName is what a device is called until it is given a name. The logo,
// which comes after it, is the "Cloud" of Living Room Cloud.
const DefaultName = "Living Room"

// oldDefaultName is what devices were called before the logo stood for the
// last word. A device with that name gets the new one.
const oldDefaultName = "Living Room Cloud"

func (s *Store) defaults() map[string]any {
	music, movies := s.musicDir, s.movieDir
	if music == "" {
		music = "/Music"
	}
	if movies == "" {
		movies = "/Videos"
	}
	return map[string]any{
		"deviceName": DefaultName,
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
