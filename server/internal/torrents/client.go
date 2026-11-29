// Package torrents searches and downloads through qBittorrent.
// go-qbittorrent logs in and adds the torrent. Search uses that same
// session, because the library does not wrap qBittorrent's search API.
package torrents

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/autobrr/go-qbittorrent"
)

// Result is one hit from qBittorrent's search plugins.
type Result struct {
	Name     string `json:"name"`
	URL      string `json:"url"`
	Size     int64  `json:"size"`
	Seeders  int64  `json:"seeders"`
	Leechers int64  `json:"leechers"`
	Site     string `json:"site"`
}

// Search is one plugin search and the hits collected so far.
type Search struct {
	ID      int      `json:"id"`
	Status  string   `json:"status"`
	Results []Result `json:"results"`
}

// Download is one torrent still in the queue. Lower priority downloads sooner.
// Only one torrent downloads at a time.
type Download struct {
	Hash     string  `json:"hash"`
	Name     string  `json:"name"`
	Progress float64 `json:"progress"`
	State    string  `json:"state"`
	Size     int64   `json:"size"`
	Speed    int64   `json:"speed"`
	Priority int64   `json:"priority"`
	Active   bool    `json:"active"`
}

// Client talks to one qBittorrent WebUI.
type Client struct {
	host       string
	user       string
	pass       string
	qb         *qbittorrent.Client
	queueReady bool
}

func New(host, user, pass string) *Client {
	return &Client{
		host: strings.TrimRight(strings.TrimSpace(host), "/"),
		user: strings.TrimSpace(user),
		pass: strings.TrimSpace(pass),
	}
}

func (c *Client) Configured() bool {
	return c != nil && c.host != "" && c.user != "" && c.pass != ""
}

func (c *Client) session(ctx context.Context) (*qbittorrent.Client, error) {
	if !c.Configured() {
		return nil, fmt.Errorf("qBittorrent is not configured")
	}
	if c.qb == nil {
		c.qb = qbittorrent.NewClient(qbittorrent.Config{
			Host:     c.host,
			Username: c.user,
			Password: c.pass,
		})
	}
	if err := c.qb.LoginCtx(ctx); err != nil {
		slog.Warn("🧲 qBittorrent login failed", "host", c.host, "err", err)
		return nil, err
	}
	if err := c.prepareQueue(ctx, c.qb); err != nil {
		slog.Warn("🧲 could not set the download queue", "err", err)
	}
	return c.qb, nil
}

// prepareQueue keeps a single download running and drops a torrent once it
// has finished, leaving the files in place.
func (c *Client) prepareQueue(ctx context.Context, qb *qbittorrent.Client) error {
	if c.queueReady {
		return nil
	}
	err := qb.SetPreferencesCtx(ctx, map[string]interface{}{
		"queueing_enabled":     true,
		"max_active_downloads": 1,
		"max_active_uploads":   0,
		"max_active_torrents":  1,
		"max_ratio_enabled":    true,
		"max_ratio":            0,
		"max_ratio_act":        1,
	})
	if err != nil {
		return err
	}
	c.queueReady = true
	return nil
}

// searchPluginFiles are the official qBittorrent engines. Each one queries a
// public torrent index, which is how a search reaches the web.
var searchPluginFiles = []string{
	"eztv.py",
	"limetorrents.py",
	"piratebay.py",
	"solidtorrents.py",
	"torlock.py",
	"torrentproject.py",
	"torrentscsv.py",
}

const searchPluginBase = "https://raw.githubusercontent.com/qbittorrent/search-plugins/master/nova3/engines/"

// StartSearch asks every enabled search plugin for the query.
func (c *Client) StartSearch(ctx context.Context, query string) (Search, error) {
	query = strings.TrimSpace(query)
	if query == "" {
		return Search{}, fmt.Errorf("enter a search")
	}
	qb, err := c.session(ctx)
	if err != nil {
		return Search{}, err
	}
	if err := c.ensurePlugins(ctx, qb); err != nil {
		return Search{}, err
	}
	body, err := c.form(ctx, qb, http.MethodPost, "search/start", url.Values{
		"pattern":  {query},
		"plugins":  {"all"},
		"category": {"all"},
	})
	if err != nil {
		return Search{}, err
	}
	var started struct {
		ID int `json:"id"`
	}
	if err := json.Unmarshal(body, &started); err != nil || started.ID == 0 {
		return Search{}, fmt.Errorf("qBittorrent did not start the search")
	}
	slog.Info("🧲 torrent search", "query", query, "id", started.ID)
	return c.Results(ctx, started.ID)
}

// Results reads the hits collected for a search.
func (c *Client) Results(ctx context.Context, id int) (Search, error) {
	qb, err := c.session(ctx)
	if err != nil {
		return Search{}, err
	}
	q := url.Values{"id": {strconv.Itoa(id)}, "limit": {"50"}, "offset": {"0"}}
	body, err := c.form(ctx, qb, http.MethodGet, "search/results", q)
	if err != nil {
		return Search{}, err
	}
	found, err := decodeResults(id, body)
	if err != nil {
		return Search{}, err
	}
	known, err := c.knownHashes(ctx, qb)
	if err != nil {
		return Search{}, err
	}
	found.Results = onlyNew(found.Results, known)
	return found, nil
}

// Add starts a magnet or torrent URL into dir, which must already exist.
func (c *Client) Add(ctx context.Context, rawURL, dir string) error {
	rawURL = strings.TrimSpace(rawURL)
	if err := allowedURL(rawURL); err != nil {
		return err
	}
	dir = filepath.Clean(dir)
	info, err := os.Stat(dir)
	if err != nil || !info.IsDir() {
		return fmt.Errorf("download folder is not available")
	}
	qb, err := c.session(ctx)
	if err != nil {
		return err
	}
	if _, err := qb.AddTorrentFromUrlCtx(ctx, rawURL, map[string]string{
		"savepath": dir,
		"autoTMM":  "false",
	}); err != nil {
		slog.Warn("🧲 torrent add failed", "dir", dir, "err", err)
		return err
	}
	slog.Info("🧲 torrent added", "dir", dir)
	return nil
}

// Prioritize moves a queued torrent earlier ("up") or later ("down").
func (c *Client) Prioritize(ctx context.Context, hash, direction string) error {
	hash = strings.ToLower(strings.TrimSpace(hash))
	if hash == "" {
		return fmt.Errorf("missing torrent")
	}
	qb, err := c.session(ctx)
	if err != nil {
		return err
	}
	switch direction {
	case "up":
		err = qb.IncreasePriorityCtx(ctx, []string{hash})
	case "down":
		err = qb.DecreasePriorityCtx(ctx, []string{hash})
	default:
		return fmt.Errorf("missing torrent")
	}
	if err != nil {
		slog.Warn("🧲 could not change download order", "hash", hash, "direction", direction, "err", err)
		return fmt.Errorf("could not change the download order")
	}
	return nil
}

// Settle removes finished torrents and keeps the one-at-a-time queue.
// The downloaded files stay where they were saved.
func (c *Client) Settle(ctx context.Context) error {
	if !c.Configured() {
		return nil
	}
	qb, err := c.session(ctx)
	if err != nil {
		return err
	}
	return c.removeFinished(ctx, qb)
}

// Downloads lists torrents that have not finished, earliest in the queue first.
// dir is accepted so the caller can create the save folder; the queue itself
// is the whole client because only one download runs at a time.
func (c *Client) Downloads(ctx context.Context, dir string) ([]Download, error) {
	_ = dir
	qb, err := c.session(ctx)
	if err != nil {
		return nil, err
	}
	if err := c.removeFinished(ctx, qb); err != nil {
		slog.Warn("🧲 could not remove finished torrents", "err", err)
	}
	list, err := qb.GetTorrentsCtx(ctx, qbittorrent.TorrentFilterOptions{})
	if err != nil {
		slog.Warn("🧲 could not list torrents", "err", err)
		return nil, err
	}
	var out []Download
	for _, t := range list {
		state := string(t.State)
		if finished(state, t.Progress) {
			continue
		}
		out = append(out, Download{
			Hash: t.Hash, Name: t.Name, Progress: t.Progress,
			State: state, Size: t.Size, Speed: t.DlSpeed,
			Priority: t.Priority, Active: activeState(state),
		})
	}
	sort.SliceStable(out, func(i, j int) bool {
		return queueRank(out[i].Priority) < queueRank(out[j].Priority)
	})
	if out == nil {
		out = []Download{}
	}
	return out, nil
}

func (c *Client) removeFinished(ctx context.Context, qb *qbittorrent.Client) error {
	list, err := qb.GetTorrentsCtx(ctx, qbittorrent.TorrentFilterOptions{})
	if err != nil {
		return err
	}
	var hashes []string
	for _, t := range list {
		if t.Hash != "" && finished(string(t.State), t.Progress) {
			hashes = append(hashes, t.Hash)
		}
	}
	if len(hashes) == 0 {
		return nil
	}
	if err := qb.DeleteTorrentsCtx(ctx, hashes, false); err != nil {
		return err
	}
	slog.Info("🧲 removed finished torrents", "count", len(hashes))
	return nil
}

func (c *Client) knownHashes(ctx context.Context, qb *qbittorrent.Client) (map[string]bool, error) {
	list, err := qb.GetTorrentsCtx(ctx, qbittorrent.TorrentFilterOptions{})
	if err != nil {
		return nil, err
	}
	known := map[string]bool{}
	for _, t := range list {
		if hash := strings.ToLower(strings.TrimSpace(t.Hash)); hash != "" {
			known[hash] = true
		}
	}
	return known, nil
}

type searchPlugin struct {
	Name    string `json:"name"`
	Enabled bool   `json:"enabled"`
}

// ensurePlugins turns on web search. qBittorrent ships with no indexes, so the
// first search installs the official plugins and enables any that are present.
func (c *Client) ensurePlugins(ctx context.Context, qb *qbittorrent.Client) error {
	body, err := c.form(ctx, qb, http.MethodGet, "search/plugins", nil)
	if err != nil {
		return err
	}
	var plugins []searchPlugin
	if err := json.Unmarshal(body, &plugins); err != nil {
		return fmt.Errorf("qBittorrent could not search the web")
	}
	var disabled []string
	for _, plugin := range plugins {
		if plugin.Enabled {
			return nil
		}
		if plugin.Name != "" {
			disabled = append(disabled, plugin.Name)
		}
	}
	if len(disabled) > 0 {
		_, err = c.form(ctx, qb, http.MethodPost, "search/enablePlugin", url.Values{
			"names": {strings.Join(disabled, "|")},
		})
		return err
	}
	sources := make([]string, len(searchPluginFiles))
	for i, name := range searchPluginFiles {
		sources[i] = searchPluginBase + name
	}
	if _, err = c.formTimeout(ctx, qb, http.MethodPost, "search/installPlugin", url.Values{
		"sources": {strings.Join(sources, "|")},
	}, 2*time.Minute); err != nil {
		slog.Warn("🧲 could not install search plugins", "err", err)
		return fmt.Errorf("qBittorrent could not search the web")
	}
	slog.Info("🧲 installed torrent search plugins", "count", len(sources))
	return nil
}

func (c *Client) form(ctx context.Context, qb *qbittorrent.Client, method, path string, values url.Values) ([]byte, error) {
	return c.formTimeout(ctx, qb, method, path, values, 20*time.Second)
}

func (c *Client) formTimeout(ctx context.Context, qb *qbittorrent.Client, method, path string, values url.Values, timeout time.Duration) ([]byte, error) {
	if values == nil {
		values = url.Values{}
	}
	endpoint := c.host + "/api/v2/" + path
	var body io.Reader
	if method == http.MethodPost {
		body = strings.NewReader(values.Encode())
	} else if encoded := values.Encode(); encoded != "" {
		endpoint += "?" + encoded
	}
	req, err := http.NewRequestWithContext(ctx, method, endpoint, body)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Referer", c.host+"/")
	req.Header.Set("Origin", c.host)
	if method == http.MethodPost {
		req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	req = req.WithContext(ctx)
	res, err := qb.GetHTTPClient().Do(req)
	if err != nil {
		slog.Warn("🧲 qBittorrent request failed", "path", path, "err", err)
		return nil, err
	}
	defer res.Body.Close()
	buf, err := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	if err != nil {
		return nil, err
	}
	if res.StatusCode != http.StatusOK {
		slog.Warn("🧲 qBittorrent request failed", "path", path, "status", res.StatusCode)
		return nil, fmt.Errorf("qBittorrent returned %s", res.Status)
	}
	return buf, nil
}

func decodeResults(id int, body []byte) (Search, error) {
	var parsed struct {
		Status  string `json:"status"`
		Results []struct {
			FileName string `json:"fileName"`
			FileURL  string `json:"fileUrl"`
			FileSize int64  `json:"fileSize"`
			Seeders  int64  `json:"nbSeeders"`
			Leechers int64  `json:"nbLeechers"`
			SiteURL  string `json:"siteUrl"`
		} `json:"results"`
	}
	if err := json.Unmarshal(body, &parsed); err != nil {
		return Search{}, err
	}
	out := Search{ID: id, Status: parsed.Status, Results: []Result{}}
	for _, hit := range parsed.Results {
		if hit.FileName == "" || hit.FileURL == "" {
			continue
		}
		out.Results = append(out.Results, Result{
			Name: hit.FileName, URL: hit.FileURL, Size: hit.FileSize,
			Seeders: hit.Seeders, Leechers: hit.Leechers, Site: hit.SiteURL,
		})
	}
	return out, nil
}

func onlyNew(results []Result, known map[string]bool) []Result {
	if len(known) == 0 {
		return results
	}
	kept := make([]Result, 0, len(results))
	for _, hit := range results {
		if hash := infoHash(hit.URL); hash != "" && known[hash] {
			continue
		}
		kept = append(kept, hit)
	}
	return kept
}

func infoHash(raw string) string {
	u, err := url.Parse(raw)
	if err != nil {
		return ""
	}
	xt := u.Query().Get("xt")
	const prefix = "urn:btih:"
	if i := strings.Index(strings.ToLower(xt), prefix); i >= 0 {
		return strings.ToLower(xt[i+len(prefix):])
	}
	return ""
}

func allowedURL(raw string) error {
	u, err := url.Parse(raw)
	if err != nil || u.Scheme == "" {
		return fmt.Errorf("that is not a torrent link")
	}
	switch strings.ToLower(u.Scheme) {
	case "magnet", "http", "https":
		return nil
	default:
		return fmt.Errorf("that is not a torrent link")
	}
}

func finished(state string, progress float64) bool {
	switch state {
	case "uploading", "pausedUP", "stoppedUP", "queuedUP", "stalledUP", "checkingUP", "forcedUP":
		return true
	case "downloading", "stalledDL", "forcedDL", "queuedDL", "pausedDL", "stoppedDL":
		return progress >= 1
	default:
		return false
	}
}

func activeState(state string) bool {
	switch state {
	case "downloading", "metaDL", "stalledDL", "forcedDL", "checkingDL", "allocating":
		return true
	default:
		return false
	}
}

func queueRank(priority int64) int64 {
	if priority < 0 {
		return 1<<62 - 1
	}
	return priority
}
