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

// Download is a torrent still coming into the chosen folder.
type Download struct {
	Hash     string  `json:"hash"`
	Name     string  `json:"name"`
	Progress float64 `json:"progress"`
	State    string  `json:"state"`
	Size     int64   `json:"size"`
	Speed    int64   `json:"speed"`
}

// Client talks to one qBittorrent WebUI.
type Client struct {
	host string
	user string
	pass string
	qb   *qbittorrent.Client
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
	return c.qb, nil
}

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

// Downloads lists torrents still arriving in dir.
func (c *Client) Downloads(ctx context.Context, dir string) ([]Download, error) {
	qb, err := c.session(ctx)
	if err != nil {
		return nil, err
	}
	list, err := qb.GetTorrentsCtx(ctx, qbittorrent.TorrentFilterOptions{})
	if err != nil {
		slog.Warn("🧲 could not list torrents", "err", err)
		return nil, err
	}
	dir = filepath.Clean(dir)
	var out []Download
	for _, t := range list {
		if !inDir(t.SavePath, dir) || !stillDownloading(string(t.State), t.Progress) {
			continue
		}
		out = append(out, Download{
			Hash: t.Hash, Name: t.Name, Progress: t.Progress,
			State: string(t.State), Size: t.Size, Speed: t.DlSpeed,
		})
	}
	if out == nil {
		out = []Download{}
	}
	return out, nil
}

func (c *Client) form(ctx context.Context, qb *qbittorrent.Client, method, path string, values url.Values) ([]byte, error) {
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
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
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

func inDir(save, dir string) bool {
	save, dir = filepath.Clean(save), filepath.Clean(dir)
	return save == dir || strings.HasPrefix(save, dir+string(os.PathSeparator))
}

func stillDownloading(state string, progress float64) bool {
	switch state {
	case "uploading", "pausedUP", "queuedUP", "stalledUP", "checkingUP", "forcedUP":
		return false
	default:
		return progress < 1 || state != ""
	}
}
