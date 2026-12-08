package config

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

// FileName is the config looked for in the directory the server was started in.
const FileName = "livingroomcloud.config"

// HomeName is the config in the user's home directory.
const HomeName = ".livingroomcloud.config"

// Host is the server config read once at startup.
// Empty fields keep the built-in location for that setting.
type Host struct {
	Listen    string `json:"listen"`
	Music     string `json:"music"`
	Videos    string `json:"videos"`
	Movies    string `json:"movies"`
	Dashboard string `json:"dashboard"`
	Data      string `json:"data"`
	Log       string `json:"log"`
	Database  string `json:"database"`
	// TMDBToken is the read access token of an account at The Movie Database,
	// which the titles, plots, posters and suggestions of videos come from.
	TMDBToken string `json:"tmdbToken"`
	// MusicLookup turns asking the iTunes Search API about music on or
	// off. It is on when the file does not say.
	MusicLookup *bool `json:"musicLookup"`
	// Suggestions turns asking The Movie Database and Deezer what is like
	// the things that were watched and played on or off. It is on when the
	// file does not say.
	Suggestions  *bool  `json:"suggestions"`
	QbitURL      string `json:"qbitUrl"`
	QbitUser     string `json:"qbitUser"`
	QbitPassword string `json:"qbitPassword"`
	// UpdateRepo is the GitHub "owner/name" releases come from.
	// UpdateToken is only needed when that repository is private.
	UpdateRepo  string `json:"updateRepo"`
	UpdateToken string `json:"updateToken"`
	// RelayURL is the relay that makes the dashboard reachable from outside
	// the network, once remote access is turned on in Settings.
	RelayURL string `json:"relayUrl"`
	// TVSocket is the control socket of the mpv that plays on the screen
	// plugged into the device. Provisioning sets up the usual one.
	TVSocket string `json:"tvSocket"`
}

// Resolve finds the config file.
// An explicit path or LIVINGROOM_CONFIG must exist.
// Otherwise the server looks in the working directory, then ~/.livingroomcloud.config.
// A missing search path is not an error; the caller keeps its defaults.
func Resolve(explicit string) (string, error) {
	if explicit != "" {
		return existingFile(explicit)
	}
	if v := os.Getenv("LIVINGROOM_CONFIG"); v != "" {
		return existingFile(v)
	}
	for _, candidate := range SearchPaths() {
		if _, err := existingFile(candidate); err == nil {
			return candidate, nil
		}
	}
	return "", nil
}

// SearchPaths is the order used when no config path was given.
// The working directory comes first so local development can keep
// livingroomcloud.config next to the server. The home file is next.
func SearchPaths() []string {
	var paths []string
	if wd, err := os.Getwd(); err == nil && wd != "" {
		paths = append(paths, filepath.Join(wd, FileName))
	}
	if home, err := os.UserHomeDir(); err == nil && home != "" {
		candidate := filepath.Join(home, HomeName)
		if len(paths) == 0 || filepath.Clean(candidate) != filepath.Clean(paths[0]) {
			paths = append(paths, candidate)
		}
	}
	return paths
}

// Read parses a server config file. An empty file means all defaults.
func Read(path string) (Host, error) {
	b, err := os.ReadFile(path)
	if err != nil {
		return Host{}, fmt.Errorf("config %s: %w", path, err)
	}
	if len(strings.TrimSpace(string(b))) == 0 {
		return Host{}, nil
	}
	var host Host
	if err := json.Unmarshal(b, &host); err != nil {
		return Host{}, fmt.Errorf("config %s: %w", path, err)
	}
	base := filepath.Dir(path)
	host.Listen = strings.TrimSpace(host.Listen)
	host.Music = resolvePath(base, host.Music)
	host.Videos = resolvePath(base, host.Videos)
	host.Movies = resolvePath(base, host.Movies)
	host.Dashboard = resolvePath(base, host.Dashboard)
	host.Data = resolvePath(base, host.Data)
	host.Log = resolvePath(base, host.Log)
	host.Database = strings.TrimSpace(host.Database)
	host.TMDBToken = strings.TrimSpace(host.TMDBToken)
	host.QbitURL = strings.TrimSpace(host.QbitURL)
	host.QbitUser = strings.TrimSpace(host.QbitUser)
	host.UpdateRepo = strings.TrimSpace(host.UpdateRepo)
	host.UpdateToken = strings.TrimSpace(host.UpdateToken)
	host.RelayURL = strings.TrimSpace(host.RelayURL)
	return host, nil
}

// resolvePath expands a config path.
// "~" is the user's home. A relative path is relative to the config file.
func resolvePath(base, p string) string {
	p = strings.TrimSpace(p)
	if p == "" {
		return ""
	}
	if p == "~" || strings.HasPrefix(p, "~/") {
		if home, err := os.UserHomeDir(); err == nil && home != "" {
			if p == "~" {
				p = home
			} else {
				p = filepath.Join(home, p[2:])
			}
		}
	}
	if filepath.IsAbs(p) {
		return filepath.Clean(p)
	}
	if base == "" {
		return filepath.Clean(p)
	}
	return filepath.Clean(filepath.Join(base, p))
}

func existingFile(path string) (string, error) {
	st, err := os.Stat(path)
	if err != nil {
		return "", fmt.Errorf("config %s: %w", path, err)
	}
	if st.IsDir() {
		return "", fmt.Errorf("config %s: is a directory", path)
	}
	return path, nil
}
