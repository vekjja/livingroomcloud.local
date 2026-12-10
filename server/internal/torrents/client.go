// Package torrents searches and downloads through qBittorrent.
// The WebUI session lives in this package. Login, listing, adding, and
// deleting are the only calls it makes, so the binary does not carry a
// full client library.
package torrents

import (
	"bytes"
	"context"
	"encoding/base32"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"io"
	"io/fs"
	"log/slog"
	"math"
	"mime/multipart"
	"net"
	"net/http"
	"net/http/cookiejar"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

// searchWindow is how long a web search may run before the remaining plugins
// are stopped. Each index has its own job, so a slow one can still finish
// while the others are already showing results.
var searchWindow = 45 * time.Second

// searchSlots is how many plugin searches qBittorrent will run at once.
const searchSlots = 5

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
	ETA      int64   `json:"eta"`
	Priority int64   `json:"priority"`
	Active   bool    `json:"active"`
	Paused   bool    `json:"paused"`
	Stopped  bool    `json:"stopped"`
}

// Client talks to one qBittorrent WebUI.
type Client struct {
	host string
	user string
	pass string
	// sessionMu guards what the first request sets up: the session and the
	// two settings that are sent once. Requests arrive side by side, from the
	// dashboard and from the loop that keeps the queue.
	sessionMu   sync.Mutex
	qb          *qbit
	queueReady  bool
	listenReady bool
	// loggedIn is when qBittorrent last accepted the password, in Unix
	// nanoseconds. The cookie from that login is good for an hour.
	loggedIn atomic.Int64
	// downloadSlots is the last max_active_downloads sent to qBittorrent.
	// qBittorrent treats 0 as unlimited, so a pause never uses 0 to hold the
	// queue. -1 means it has not been set.
	downloadSlots int

	mu       sync.Mutex
	searches map[int]*searchGroup
	active   *searchGroup
	// staged torrents are waiting for the user to press Download. They stay
	// out of the download list until Begin.
	staged map[string]bool
	// stopped torrents were stopped by the user. Their files are gone, but
	// they stay in the queue and do not hold the download slot.
	stopped map[string]bool
	// parked torrents were queued or running when the user paused another
	// download. They stay stopped so qBittorrent cannot start them, and the
	// view still shows them as queued.
	parked map[string]bool
	// chosen is the download the user moved to the top. It keeps running
	// while other paused downloads still hold the rest of the queue.
	chosen string
	// order is the queue the user arranged. qBittorrent will not move a
	// paused torrent past a queued one, so this list is what the view sorts.
	order map[string]int
	// extra is the part of each download qBittorrent does not count while
	// its files take turns. The view adds it back.
	extra map[string]extraBytes
	// handMu keeps two passes over the files from running side by side.
	handMu sync.Mutex

	// Released is called when a download, or a file of one, has finished
	// and is free for the library to take. Nil means nobody is told.
	Released func()
}

func New(host, user, pass string) *Client {
	return &Client{
		host:          strings.TrimRight(strings.TrimSpace(host), "/"),
		user:          strings.TrimSpace(user),
		pass:          strings.TrimSpace(pass),
		downloadSlots: -1,
	}
}

func (c *Client) Configured() bool {
	return c != nil && c.host != "" && c.user != "" && c.pass != ""
}

// qbit is one WebUI session. Cookies are stored for this host only.
type qbit struct {
	http *http.Client
}

// remoteTorrent is the part of a torrent the queue reads.
type remoteTorrent struct {
	Hash        string  `json:"hash"`
	Name        string  `json:"name"`
	Progress    float64 `json:"progress"`
	State       string  `json:"state"`
	Size        int64   `json:"size"`
	DlSpeed     int64   `json:"dlspeed"`
	ETA         int64   `json:"eta"`
	Priority    int64   `json:"priority"`
	Tags        string  `json:"tags"`
	SavePath    string  `json:"save_path"`
	ContentPath string  `json:"content_path"`
}

// loginEvery is how long a login is taken to hold. The dashboard asks for
// the download list every couple of seconds, and each of those used to
// start with a login of its own. A session that qBittorrent has dropped
// sooner, because it restarted, is found by the 403 it answers with, and
// the request is sent again after a fresh login.
const loginEvery = time.Minute

func (c *Client) session(ctx context.Context) (*qbit, error) {
	if !c.Configured() {
		return nil, fmt.Errorf("qBittorrent is not configured")
	}
	c.sessionMu.Lock()
	defer c.sessionMu.Unlock()
	if c.qb == nil {
		jar, err := cookiejar.New(nil)
		if err != nil {
			return nil, err
		}
		c.qb = &qbit{http: &http.Client{Jar: jar}}
	}
	if time.Since(time.Unix(0, c.loggedIn.Load())) > loginEvery {
		if err := c.login(ctx, c.qb); err != nil {
			slog.Warn("🧲 qBittorrent login failed", "host", c.host, "err", oneLine(err))
			return nil, err
		}
	}
	if err := c.prepareQueue(ctx, c.qb); err != nil {
		slog.Warn("🧲 could not set the download queue", "err", err)
	}
	if err := c.ensureListen(ctx, c.qb); err != nil {
		slog.Warn("🧲 could not set the listen address", "err", err)
	}
	return c.qb, nil
}

// prepareQueue keeps a single download running. A finished torrent is removed
// later by removeFinished, after qBittorrent has renamed the files. A share
// ratio of 0 is reached as soon as a torrent has uploaded nothing, so that
// limit would delete it while the files were still incomplete.
func (c *Client) prepareQueue(ctx context.Context, qb *qbit) error {
	if c.queueReady {
		return nil
	}
	payload, err := json.Marshal(map[string]interface{}{
		"queueing_enabled":     true,
		"max_active_downloads": 1,
		"max_active_uploads":   0,
		"max_active_torrents":  1,
		"max_ratio_enabled":    false,
		"max_ratio":            -1,
		// A finished file has to keep its real name. The .!qB suffix stays on
		// the file after qBittorrent is done with it, and the converter skips
		// any name that is not a video.
		"incomplete_files_ext": false,
	})
	if err != nil {
		return err
	}
	if _, err = c.form(ctx, qb, http.MethodPost, "app/setPreferences", url.Values{
		"json": {string(payload)},
	}); err != nil {
		return err
	}
	c.queueReady = true
	c.mu.Lock()
	c.downloadSlots = 1
	c.mu.Unlock()
	return nil
}

// setDownloadSlots changes how many torrents qBittorrent may download at
// once. It only sends anything when prepareQueue could not set the limit.
func (c *Client) setDownloadSlots(ctx context.Context, qb *qbit, n int) error {
	c.mu.Lock()
	same := c.downloadSlots == n
	c.mu.Unlock()
	if same {
		return nil
	}
	payload, err := json.Marshal(map[string]int{
		"max_active_downloads": n,
		"max_active_uploads":   0,
		"max_active_torrents":  n,
	})
	if err != nil {
		return err
	}
	if _, err := c.form(ctx, qb, http.MethodPost, "app/setPreferences", url.Values{
		"json": {string(payload)},
	}); err != nil {
		return err
	}
	c.mu.Lock()
	c.downloadSlots = n
	c.mu.Unlock()
	return nil
}

// holdPaused stops every other queued or running download while one is paused.
// qBittorrent drops a paused torrent from the active count and would start the
// next one. Setting the active limit to 0 does not help: qBittorrent reads 0
// as unlimited. Parked torrents stay stopped, and nothing here resumes them,
// until the paused download is stopped, removed, or finished.
// holding is a torrent that is about to be paused and must already count.
// except is left untouched, so starting a chosen download does not park it.
func (c *Client) holdPaused(ctx context.Context, qb *qbit, holding, except string) (bool, error) {
	list, err := c.listTorrents(ctx, qb)
	if err != nil {
		return false, err
	}
	held, _, err := c.holdPausedIn(ctx, qb, list, holding, except)
	return held, err
}

// holdPausedIn is holdPaused for a list that was just read. changed says
// whether anything was asked of qBittorrent, so the list is out of date.
func (c *Client) holdPausedIn(ctx context.Context, qb *qbit, list []remoteTorrent, holding, except string) (held, changed bool, err error) {
	holding = strings.ToLower(strings.TrimSpace(holding))
	except = strings.ToLower(strings.TrimSpace(except))
	held = holding != ""
	chosen := c.noteChosen(list)
	var parked []string
	var waiting []string
	// running: a download that is neither held back nor set aside is
	// under way.
	running := false
	for _, t := range list {
		hash := strings.ToLower(strings.TrimSpace(t.Hash))
		if hash == "" || hash == except || hash == holding || hash == chosen || c.isStaged(t.Hash, t.Tags) || c.isStopped(t.Hash, t.Tags) || finishedTorrent(t) {
			continue
		}
		if c.isParked(t.Hash, t.Tags) {
			parked = append(parked, hash)
			if activeState(string(t.State)) {
				changed = true
				if err := c.stopTorrent(ctx, qb, hash); err != nil {
					return true, changed, err
				}
			}
			continue
		}
		state := string(t.State)
		if pausedState(state) && t.Progress < 1 {
			held = true
			continue
		}
		if activeState(state) || queuedState(state) {
			waiting = append(waiting, hash)
			running = running || activeState(state)
		}
	}
	if !held {
		// The download moved to the top is the one that should run. The
		// others stay stopped until that one is paused, stopped, or finished.
		if chosen != "" {
			return false, changed, nil
		}
		// A download is already running, so parked torrents stay stopped.
		// Starting them now can make qBittorrent run them beside it.
		if running {
			return false, changed, nil
		}
		for _, hash := range parked {
			changed = true
			c.markParked(hash, false)
			_, _ = c.form(ctx, qb, http.MethodPost, "torrents/removeTags", url.Values{
				"hashes": {hash}, "tags": {parkedTag},
			})
			if err := c.postAny(ctx, qb, []string{"torrents/start", "torrents/resume"}, url.Values{
				"hashes": {hash},
			}); err != nil {
				return false, changed, err
			}
		}
		return false, changed, nil
	}
	for _, hash := range waiting {
		changed = true
		c.markParked(hash, true)
		_, _ = c.form(ctx, qb, http.MethodPost, "torrents/addTags", url.Values{
			"hashes": {hash}, "tags": {parkedTag},
		})
		if err := c.stopTorrent(ctx, qb, hash); err != nil {
			return true, changed, err
		}
	}
	return true, changed, nil
}

func (c *Client) stopTorrent(ctx context.Context, qb *qbit, hash string) error {
	return c.postAny(ctx, qb, []string{"torrents/stop", "torrents/pause"}, url.Values{
		"hashes": {hash},
	})
}

// ensureListen points qBittorrent at this computer's LAN address.
// Left on the default, it binds the torrent port to localhost, so magnet
// links never reach a tracker and the file list stays empty.
func (c *Client) ensureListen(ctx context.Context, qb *qbit) error {
	if c.listenReady {
		return nil
	}
	name, ip, ok := lanIPv4()
	if !ok {
		c.listenReady = true
		return nil
	}
	body, err := c.form(ctx, qb, http.MethodGet, "app/preferences", nil)
	if err != nil {
		return err
	}
	var prefs struct {
		Iface string `json:"current_network_interface"`
		Addr  string `json:"current_interface_address"`
	}
	if err := json.Unmarshal(body, &prefs); err != nil {
		return err
	}
	if prefs.Iface == name && prefs.Addr == ip {
		c.listenReady = true
		return nil
	}
	payload, err := json.Marshal(map[string]string{
		"current_network_interface": name,
		"current_interface_address": ip,
	})
	if err != nil {
		return err
	}
	if _, err := c.form(ctx, qb, http.MethodPost, "app/setPreferences", url.Values{
		"json": {string(payload)},
	}); err != nil {
		return err
	}
	c.listenReady = true
	slog.Info("🧲 qBittorrent listening", "iface", name, "addr", ip)
	return nil
}

func lanIPv4() (name, ip string, ok bool) {
	ifaces, err := net.Interfaces()
	if err != nil {
		return "", "", false
	}
	for _, iface := range ifaces {
		if iface.Flags&net.FlagUp == 0 || iface.Flags&net.FlagLoopback != 0 {
			continue
		}
		addrs, err := iface.Addrs()
		if err != nil {
			continue
		}
		for _, addr := range addrs {
			ipnet, isNet := addr.(*net.IPNet)
			if !isNet || ipnet.IP.To4() == nil || ipnet.IP.IsLoopback() {
				continue
			}
			return iface.Name, ipnet.IP.String(), true
		}
	}
	return "", "", false
}

// searchPluginFiles are the indexes a search asks. Each one runs as its own
// job. qBittorrent otherwise runs a few in one batch, and the first engines
// that stall keep the ones that answer from starting.
var searchPluginFiles = []string{
	"torrentscsv.py",
	"limetorrents.py",
	"eztv.py",
	"piratebay.py",
	"solidtorrents.py",
	"torlock.py",
	"torrentproject.py",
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
	c.stopActiveSearch(ctx, qb)
	group := &searchGroup{query: query, waiting: searchPluginNames(), started: time.Now()}
	group.mu.Lock()
	defer group.mu.Unlock()
	read, err := c.fillSearch(ctx, qb, group)
	if err != nil || len(group.jobs) == 0 {
		if err == nil {
			err = fmt.Errorf("qBittorrent did not start the search")
		}
		return Search{}, err
	}
	c.mu.Lock()
	if c.searches == nil {
		c.searches = map[int]*searchGroup{}
	}
	c.searches[group.jobs[0]] = group
	c.active = group
	c.mu.Unlock()
	slog.Info("🧲 torrent search", "query", query, "id", group.jobs[0], "plugins", len(group.jobs))
	return c.merge(ctx, qb, group, read)
}

// searchGroup is one user search spread across one qBittorrent job per index.
// A stalled index stays in its own job, so the others can still return hits.
type searchGroup struct {
	// mu keeps one poll of the search at a time. The dashboard asks every
	// second without waiting for the answer before, and two polls at once
	// would each start the next index.
	mu      sync.Mutex
	query   string
	waiting []string
	jobs    []int
	started time.Time
}

// Results reads the hits collected for a search.
func (c *Client) Results(ctx context.Context, id int) (Search, error) {
	qb, err := c.session(ctx)
	if err != nil {
		return Search{}, err
	}
	c.mu.Lock()
	group := c.searches[id]
	c.mu.Unlock()
	if group == nil {
		return c.oneSearch(ctx, qb, id)
	}
	group.mu.Lock()
	defer group.mu.Unlock()
	// A search that could not start another index still has the hits of
	// the ones that are running.
	read, _ := c.fillSearch(ctx, qb, group)
	return c.merge(ctx, qb, group, read)
}

// fillSearch starts waiting indexes while qBittorrent has room for them. To
// know how many are running it reads each job, and it hands back what it
// read, by job, so the hits are not asked for a second time. A job whose
// read failed is left out.
func (c *Client) fillSearch(ctx context.Context, qb *qbit, group *searchGroup) (map[int]Search, error) {
	read := make(map[int]Search, len(group.jobs)+len(group.waiting))
	running := 0
	look := func(id int) {
		found, err := c.readResults(ctx, qb, id)
		if err != nil {
			delete(read, id)
			running++
			return
		}
		read[id] = found
		if searchRunning(found.Status) {
			running++
		}
	}
	for _, id := range group.jobs {
		look(id)
	}
	for running < searchSlots && len(group.waiting) > 0 {
		plugin := group.waiting[0]
		id, started, err := c.startPlugin(ctx, qb, group.query, plugin)
		if err != nil {
			return read, err
		}
		if !started {
			return read, nil
		}
		group.waiting = group.waiting[1:]
		group.jobs = append(group.jobs, id)
		look(id)
	}
	return read, nil
}

func (c *Client) startPlugin(ctx context.Context, qb *qbit, query, plugin string) (int, bool, error) {
	body, err := c.form(ctx, qb, http.MethodPost, "search/start", url.Values{
		"pattern":  {query},
		"plugins":  {plugin},
		"category": {"all"},
	})
	if err != nil {
		if strings.Contains(err.Error(), "409") {
			return 0, false, nil
		}
		return 0, false, err
	}
	var started struct {
		ID int `json:"id"`
	}
	if err := json.Unmarshal(body, &started); err != nil || started.ID == 0 {
		return 0, false, fmt.Errorf("qBittorrent did not start the search")
	}
	return started.ID, true, nil
}

// merge is the answer for a search: the hits of every job, as fillSearch
// just read them. The search is named by its first job.
func (c *Client) merge(ctx context.Context, qb *qbit, group *searchGroup, read map[int]Search) (Search, error) {
	id := group.jobs[0]
	known, err := c.knownHashes(ctx, qb)
	if err != nil {
		return Search{}, err
	}
	merged := []Result{}
	running := false
	seenJob := map[int]bool{}
	for _, job := range group.jobs {
		if seenJob[job] {
			continue
		}
		seenJob[job] = true
		found, ok := read[job]
		if !ok {
			running = true
			continue
		}
		merged = append(merged, found.Results...)
		if searchRunning(found.Status) {
			running = true
		}
	}
	status := "Stopped"
	if running || len(group.waiting) > 0 {
		status = "Running"
	}
	if time.Since(group.started) >= searchWindow {
		c.stopGroup(ctx, qb, group)
		group.waiting = nil
		status = "Stopped"
		slog.Info("🧲 torrent search finished", "id", id, "results", len(merged))
	}
	merged = dedupeResults(onlyNew(merged, known))
	sort.SliceStable(merged, func(i, j int) bool {
		return merged[i].Seeders > merged[j].Seeders
	})
	return Search{ID: id, Status: status, Results: merged}, nil
}

func (c *Client) oneSearch(ctx context.Context, qb *qbit, id int) (Search, error) {
	found, err := c.readResults(ctx, qb, id)
	if err != nil {
		return Search{}, err
	}
	known, err := c.knownHashes(ctx, qb)
	if err != nil {
		return Search{}, err
	}
	found.Results = dedupeResults(onlyNew(found.Results, known))
	sort.SliceStable(found.Results, func(i, j int) bool {
		return found.Results[i].Seeders > found.Results[j].Seeders
	})
	return found, nil
}

func (c *Client) readResults(ctx context.Context, qb *qbit, id int) (Search, error) {
	q := url.Values{"id": {strconv.Itoa(id)}, "limit": {"100"}, "offset": {"0"}}
	body, err := c.form(ctx, qb, http.MethodGet, "search/results", q)
	if err != nil {
		return Search{}, err
	}
	return decodeResults(id, body)
}

func (c *Client) stopActiveSearch(ctx context.Context, qb *qbit) {
	c.mu.Lock()
	group := c.active
	c.active = nil
	c.mu.Unlock()
	if group == nil {
		return
	}
	group.mu.Lock()
	defer group.mu.Unlock()
	c.stopGroup(ctx, qb, group)
}

func (c *Client) stopGroup(ctx context.Context, qb *qbit, group *searchGroup) {
	seen := map[int]bool{}
	for _, id := range group.jobs {
		if seen[id] {
			continue
		}
		seen[id] = true
		c.stopSearch(ctx, qb, id)
	}
}

func dedupeResults(results []Result) []Result {
	kept := make([]Result, 0, len(results))
	seen := map[string]int{}
	for _, hit := range results {
		key := hit.URL
		if key == "" {
			key = hit.Name
		}
		if i, ok := seen[key]; ok {
			if hit.Seeders > kept[i].Seeders {
				kept[i] = hit
			}
			continue
		}
		seen[key] = len(kept)
		kept = append(kept, hit)
	}
	return kept
}

func (c *Client) stopSearch(ctx context.Context, qb *qbit, id int) {
	if id <= 0 {
		return
	}
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	endpoint := c.host + "/api/v2/search/stop"
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, strings.NewReader(url.Values{
		"id": {strconv.Itoa(id)},
	}.Encode()))
	if err != nil {
		return
	}
	req.Header.Set("Referer", c.host+"/")
	req.Header.Set("Origin", c.host)
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	res, err := qb.http.Do(req)
	if err != nil {
		slog.Warn("🧲 could not stop torrent search", "id", id, "err", err)
		return
	}
	io.Copy(io.Discard, res.Body)
	res.Body.Close()
}

func searchRunning(status string) bool {
	return strings.EqualFold(strings.TrimSpace(status), "Running")
}

// Add starts a magnet or torrent URL into dir, which must already exist.
func (c *Client) Add(ctx context.Context, rawURL, dir string) error {
	src, err := resolveTorrentURL(ctx, rawURL)
	if err != nil {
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
	if err := c.addSource(ctx, qb, src, map[string]string{
		"savepath": dir,
		"autoTMM":  "false",
	}); err != nil {
		slog.Warn("🧲 torrent add failed", "dir", dir, "err", err)
		return err
	}
	slog.Info("🧲 torrent added", "dir", dir)
	return nil
}

// File is one file inside a torrent.
type File struct {
	Index int    `json:"index"`
	Name  string `json:"name"`
	Size  int64  `json:"size"`
}

// Staged is a torrent added stopped, waiting for the user to choose files.
type Staged struct {
	Hash  string `json:"hash"`
	Name  string `json:"name"`
	Files []File `json:"files"`
}

// Stage adds the torrent without downloading so its file list can be shown.
// dir is only a holding folder until Begin moves it.
func (c *Client) Stage(ctx context.Context, rawURL, dir string) (Staged, error) {
	src, err := resolveTorrentURL(ctx, rawURL)
	if err != nil {
		return Staged{}, err
	}
	dir = filepath.Clean(dir)
	info, err := os.Stat(dir)
	if err != nil || !info.IsDir() {
		return Staged{}, fmt.Errorf("download folder is not available")
	}
	qb, err := c.session(ctx)
	if err != nil {
		return Staged{}, err
	}
	before, err := c.knownHashes(ctx, qb)
	if err != nil {
		return Staged{}, err
	}
	if err := c.addSource(ctx, qb, src, map[string]string{
		"savepath": dir,
		"autoTMM":  "false",
		"stopped":  "true",
		"paused":   "true",
		"tags":     stagingTag,
	}); err != nil {
		slog.Warn("🧲 torrent add failed", "err", err)
		if len(src.file) > 0 {
			return Staged{}, fmt.Errorf("could not add the torrent")
		}
	}
	hash, err := c.addedHash(ctx, qb, before, src.find)
	if err != nil {
		return Staged{}, fmt.Errorf("could not add the torrent")
	}
	_, _ = c.form(ctx, qb, http.MethodPost, "torrents/addTags", url.Values{
		"hashes": {hash}, "tags": {stagingTag},
	})
	files, err := c.waitFiles(ctx, qb, hash)
	if err != nil {
		_ = c.deleteTorrents(ctx, qb, []string{hash}, false)
		return Staged{}, err
	}
	name := files[0].Name
	if i := strings.Index(name, "/"); i > 0 {
		name = name[:i]
	}
	c.markStaged(hash, true)
	slog.Info("🧲 torrent staged", "hash", hash, "files", len(files))
	return Staged{Hash: hash, Name: name, Files: files}, nil
}

// Begin saves the chosen files into dir and starts the download.
func (c *Client) Begin(ctx context.Context, hash, dir string, indexes []int) error {
	hash = strings.ToLower(strings.TrimSpace(hash))
	if hash == "" {
		return fmt.Errorf("missing torrent")
	}
	if len(indexes) == 0 {
		return fmt.Errorf("choose a file")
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
	files, err := c.torrentFiles(ctx, qb, hash)
	if err != nil || len(files) == 0 {
		return fmt.Errorf("could not read the torrent files")
	}
	want := map[int]bool{}
	for _, index := range indexes {
		want[index] = true
	}
	var keep, skip []string
	for _, file := range files {
		id := strconv.Itoa(file.Index)
		if want[file.Index] {
			keep = append(keep, id)
		} else {
			skip = append(skip, id)
		}
	}
	if len(keep) == 0 {
		return fmt.Errorf("choose a file")
	}
	if len(skip) > 0 {
		if _, err := c.form(ctx, qb, http.MethodPost, "torrents/filePrio", url.Values{
			"hash": {hash}, "id": {strings.Join(skip, "|")}, "priority": {"0"},
		}); err != nil {
			return fmt.Errorf("could not choose the files")
		}
	}
	// The chosen files download first in name order first. What was just
	// left out may not show as such yet, so the choice is what counts.
	if states, err := c.fileStates(ctx, qb, hash); err == nil {
		for i := range states {
			states[i].Wanted = want[states[i].Index]
		}
		c.inTurn(ctx, qb, hash, states)
	}
	if _, err := c.form(ctx, qb, http.MethodPost, "torrents/setLocation", url.Values{
		"hashes": {hash}, "location": {dir},
	}); err != nil {
		return fmt.Errorf("could not choose the folder")
	}
	c.releaseForce(ctx, qb, hash)
	if _, err := c.form(ctx, qb, http.MethodPost, "torrents/removeTags", url.Values{
		"hashes": {hash}, "tags": {stagingTag},
	}); err != nil {
		slog.Warn("🧲 could not clear the staging tag", "hash", hash, "err", err)
		return fmt.Errorf("could not start the download")
	}
	c.markStaged(hash, false)
	held, err := c.holdPaused(ctx, qb, "", hash)
	if err != nil {
		slog.Warn("🧲 could not hold the queue", "err", err)
	}
	if held {
		c.markParked(hash, true)
		_, _ = c.form(ctx, qb, http.MethodPost, "torrents/addTags", url.Values{
			"hashes": {hash}, "tags": {parkedTag},
		})
		slog.Info("🧲 download queued until the paused one is stopped or finished", "hash", hash)
		return nil
	}
	if err := c.postAny(ctx, qb, []string{"torrents/start", "torrents/resume"}, url.Values{
		"hashes": {hash},
	}); err != nil {
		slog.Warn("🧲 could not start torrent", "hash", hash, "err", err)
		return fmt.Errorf("could not start the download")
	}
	slog.Info("🧲 torrent download started", "hash", hash, "dir", dir, "files", len(keep))
	return nil
}

// Discard removes a staged torrent. Nothing has been downloaded yet.
func (c *Client) Discard(ctx context.Context, hash string) error {
	hash = strings.ToLower(strings.TrimSpace(hash))
	if hash == "" {
		return nil
	}
	qb, err := c.session(ctx)
	if err != nil {
		return err
	}
	if err := c.deleteTorrents(ctx, qb, []string{hash}, false); err != nil {
		slog.Warn("🧲 could not discard torrent", "hash", hash, "err", err)
		return err
	}
	c.markStaged(hash, false)
	return nil
}

const stagingTag = "staged"
const stoppedTag = "stopped"
const parkedTag = "parked"

// chosenTag marks the download the user started by hand, in qBittorrent, so
// it is still the one to run after this server restarts.
const chosenTag = "chosen"

func (c *Client) markStopped(hash string, on bool) {
	hash = strings.ToLower(strings.TrimSpace(hash))
	if hash == "" {
		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.stopped == nil {
		c.stopped = map[string]bool{}
	}
	if on {
		c.stopped[hash] = true
		return
	}
	delete(c.stopped, hash)
}

func (c *Client) isStopped(hash, tags string) bool {
	c.mu.Lock()
	on := c.stopped[strings.ToLower(strings.TrimSpace(hash))]
	c.mu.Unlock()
	return on || hasTag(tags, stoppedTag)
}

func (c *Client) markParked(hash string, on bool) {
	hash = strings.ToLower(strings.TrimSpace(hash))
	if hash == "" {
		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.parked == nil {
		c.parked = map[string]bool{}
	}
	if on {
		c.parked[hash] = true
		return
	}
	delete(c.parked, hash)
}

func (c *Client) setChosen(hash string) {
	c.mu.Lock()
	c.chosen = strings.ToLower(strings.TrimSpace(hash))
	c.mu.Unlock()
}

func (c *Client) clearChosen(hash string) {
	hash = strings.ToLower(strings.TrimSpace(hash))
	c.mu.Lock()
	if hash == "" || c.chosen == hash {
		c.chosen = ""
	}
	c.mu.Unlock()
}

func (c *Client) chosenHash() string {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.chosen
}

// noteChosen drops the remembered download once it is gone, stopped, or
// finished, so the queue can move on to the next one. After a restart the
// download is known again by its tag.
func (c *Client) noteChosen(list []remoteTorrent) string {
	chosen := c.chosenHash()
	if chosen == "" {
		for _, t := range list {
			if !hasTag(t.Tags, chosenTag) || finishedTorrent(t) || c.isStopped(t.Hash, t.Tags) || c.isStaged(t.Hash, t.Tags) {
				continue
			}
			// One that was paused afterwards is not running any more.
			if pausedState(string(t.State)) && !c.isParked(t.Hash, t.Tags) {
				continue
			}
			chosen = strings.ToLower(strings.TrimSpace(t.Hash))
			c.setChosen(chosen)
			break
		}
	}
	if chosen == "" {
		return ""
	}
	for _, t := range list {
		hash := strings.ToLower(strings.TrimSpace(t.Hash))
		if hash != chosen {
			continue
		}
		if finishedTorrent(t) || c.isStopped(t.Hash, t.Tags) {
			c.clearChosen(chosen)
			return ""
		}
		return chosen
	}
	c.clearChosen(chosen)
	return ""
}

func hasTag(tags, want string) bool {
	for _, tag := range strings.Split(tags, ",") {
		if strings.EqualFold(strings.TrimSpace(tag), want) {
			return true
		}
	}
	return false
}

// tagChosen moves the chosen mark in qBittorrent to hash.
func (c *Client) tagChosen(ctx context.Context, qb *qbit, hash string) {
	_, _ = c.form(ctx, qb, http.MethodPost, "torrents/removeTags", url.Values{
		"hashes": {"all"}, "tags": {chosenTag},
	})
	_, _ = c.form(ctx, qb, http.MethodPost, "torrents/addTags", url.Values{
		"hashes": {hash}, "tags": {chosenTag},
	})
}

func (c *Client) isParked(hash, tags string) bool {
	c.mu.Lock()
	on := c.parked[strings.ToLower(strings.TrimSpace(hash))]
	c.mu.Unlock()
	return on || hasTag(tags, parkedTag)
}

// queueLine is every download the view shows, in the order the user sees.
func (c *Client) queueLine(list []remoteTorrent) []Download {
	var out []Download
	for _, t := range list {
		if t.Hash == "" || c.isStaged(t.Hash, t.Tags) || finishedTorrent(t) {
			continue
		}
		state := string(t.State)
		stopped := c.isStopped(t.Hash, t.Tags)
		parked := c.isParked(t.Hash, t.Tags)
		out = append(out, Download{
			Hash: strings.ToLower(strings.TrimSpace(t.Hash)), Name: t.Name,
			Priority: t.Priority, Active: activeState(state) && !stopped && !parked,
			Paused: pausedState(state) && !stopped && !parked, Stopped: stopped,
		})
	}
	c.sortQueue(out)
	return out
}

// sortQueue puts downloads in the order the user arranged, and those the
// user never placed after them in qBittorrent's own order. Each download's
// place is worked out once, with one look at the arranged order, and not
// again for every comparison.
func (c *Client) sortQueue(line []Download) {
	type placed struct {
		place int64
		item  Download
	}
	rows := make([]placed, len(line))
	c.mu.Lock()
	for i, item := range line {
		place := queueRank(item.Priority)
		if len(c.order) > 0 {
			if at, ok := c.order[strings.ToLower(strings.TrimSpace(item.Hash))]; ok {
				place = int64(at)
			} else {
				place += 1 << 20
			}
		}
		rows[i] = placed{place, item}
	}
	c.mu.Unlock()
	sort.SliceStable(rows, func(i, j int) bool { return rows[i].place < rows[j].place })
	for i := range rows {
		line[i] = rows[i].item
	}
}

// applyQueueOrder remembers the line and asks qBittorrent to put the first
// hash at the front. Calling top from the back leaves that first hash on top.
func (c *Client) applyQueueOrder(ctx context.Context, qb *qbit, line []Download) error {
	c.mu.Lock()
	if c.order == nil {
		c.order = map[string]int{}
	}
	for i, item := range line {
		c.order[strings.ToLower(strings.TrimSpace(item.Hash))] = i
	}
	c.mu.Unlock()
	for i := len(line) - 1; i >= 0; i-- {
		hash := strings.ToLower(strings.TrimSpace(line[i].Hash))
		if hash == "" {
			continue
		}
		if _, err := c.form(ctx, qb, http.MethodPost, "torrents/topPrio", url.Values{
			"hashes": {hash},
		}); err != nil {
			return err
		}
	}
	return nil
}

// removeDownloadedFiles deletes a torrent's data without removing the torrent.
// The save folder itself is kept.
func removeDownloadedFiles(save, content string, names []string) {
	root := filepath.Clean(strings.TrimSpace(save))
	if root == "" || root == "." || root == string(filepath.Separator) {
		return
	}
	targets := make([]string, 0, len(names)+1)
	for _, name := range names {
		name = strings.TrimSpace(name)
		if name == "" {
			continue
		}
		targets = append(targets, filepath.Join(root, filepath.FromSlash(name)))
	}
	if path := strings.TrimSpace(content); path != "" {
		targets = append(targets, path)
	}
	seen := map[string]bool{}
	for _, target := range targets {
		target = filepath.Clean(target)
		if seen[target] || !pathInside(root, target) {
			continue
		}
		seen[target] = true
		_ = os.Remove(target + ".!qB")
		if strings.HasSuffix(target, ".!qB") {
			_ = os.Remove(strings.TrimSuffix(target, ".!qB"))
		}
		info, err := os.Stat(target)
		if err != nil {
			continue
		}
		if info.IsDir() {
			_ = os.RemoveAll(target)
			continue
		}
		_ = os.Remove(target)
		dir := filepath.Dir(target)
		for pathInside(root, dir) {
			if os.Remove(dir) != nil {
				break
			}
			dir = filepath.Dir(dir)
		}
	}
}

func pathInside(root, target string) bool {
	rel, err := filepath.Rel(root, target)
	if err != nil || rel == "." {
		return false
	}
	return rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator))
}

func (c *Client) markStaged(hash string, on bool) {
	hash = strings.ToLower(strings.TrimSpace(hash))
	if hash == "" {
		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.staged == nil {
		c.staged = map[string]bool{}
	}
	if on {
		c.staged[hash] = true
		return
	}
	delete(c.staged, hash)
}

func (c *Client) isStaged(hash, tags string) bool {
	c.mu.Lock()
	on := c.staged[strings.ToLower(strings.TrimSpace(hash))]
	c.mu.Unlock()
	return on || hasTag(tags, stagingTag)
}

func (c *Client) addedHash(ctx context.Context, qb *qbit, before map[string]bool, rawURL string) (string, error) {
	want := hexHash(rawURL)
	deadline := time.Now().Add(8 * time.Second)
	for {
		list, err := c.listTorrents(ctx, qb)
		if err != nil {
			return "", err
		}
		for _, t := range list {
			hash := strings.ToLower(strings.TrimSpace(t.Hash))
			if hash == "" {
				continue
			}
			if want != "" && hash == want {
				return hash, nil
			}
			if want == "" && !before[hash] {
				return hash, nil
			}
		}
		if time.Now().After(deadline) {
			return "", fmt.Errorf("could not add the torrent")
		}
		select {
		case <-ctx.Done():
			return "", ctx.Err()
		case <-time.After(300 * time.Millisecond):
		}
	}
}

func (c *Client) waitFiles(ctx context.Context, qb *qbit, hash string) ([]File, error) {
	deadline := time.Now().Add(40 * time.Second)
	started := false
	for {
		files, err := c.torrentFiles(ctx, qb, hash)
		if err == nil && len(files) > 0 {
			if started {
				c.holdDownload(ctx, qb, hash)
			}
			return files, nil
		}
		if !started {
			if err := c.wakeForMetadata(ctx, qb, hash); err != nil {
				slog.Warn("🧲 could not read torrent files", "hash", hash, "err", err)
				return nil, fmt.Errorf("could not read the torrent files")
			}
			started = true
		}
		if time.Now().After(deadline) {
			slog.Warn("🧲 torrent file list timed out", "hash", hash)
			return nil, fmt.Errorf("could not read the torrent files")
		}
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(400 * time.Millisecond):
		}
	}
}

// wakeForMetadata starts a stopped torrent so qBittorrent will fetch its
// file list. Older WebUI builds use resume instead of start. Force start
// lets this happen while another download already has the single queue slot.
func (c *Client) wakeForMetadata(ctx context.Context, qb *qbit, hash string) error {
	_, _ = c.form(ctx, qb, http.MethodPost, "torrents/setForceStart", url.Values{
		"hashes": {hash}, "value": {"true"},
	})
	return c.postAny(ctx, qb, []string{"torrents/start", "torrents/resume"}, url.Values{
		"hashes": {hash},
	})
}

func (c *Client) holdDownload(ctx context.Context, qb *qbit, hash string) {
	c.releaseForce(ctx, qb, hash)
	_ = c.postAny(ctx, qb, []string{"torrents/stop", "torrents/pause"}, url.Values{
		"hashes": {hash},
	})
}

func (c *Client) releaseForce(ctx context.Context, qb *qbit, hash string) {
	_, _ = c.form(ctx, qb, http.MethodPost, "torrents/setForceStart", url.Values{
		"hashes": {hash}, "value": {"false"},
	})
}

func (c *Client) postAny(ctx context.Context, qb *qbit, paths []string, values url.Values) error {
	var err error
	for _, path := range paths {
		if _, err = c.form(ctx, qb, http.MethodPost, path, values); err == nil {
			return nil
		}
	}
	return err
}

func (c *Client) torrentFiles(ctx context.Context, qb *qbit, hash string) ([]File, error) {
	body, err := c.form(ctx, qb, http.MethodGet, "torrents/files", url.Values{"hash": {hash}})
	if err != nil {
		return nil, err
	}
	var parsed []struct {
		Index int    `json:"index"`
		Name  string `json:"name"`
		Size  int64  `json:"size"`
	}
	if err := json.Unmarshal(body, &parsed); err != nil {
		return nil, err
	}
	files := make([]File, 0, len(parsed))
	for _, file := range parsed {
		if file.Name == "" {
			continue
		}
		files = append(files, File{Index: file.Index, Name: file.Name, Size: file.Size})
	}
	return files, nil
}

// DownloadFile is one file of a download and how much of it has arrived.
type DownloadFile struct {
	Name     string  `json:"name"`
	Size     int64   `json:"size"`
	Progress float64 `json:"progress"`
	// Skipped marks a file that was left out when the download was started.
	Skipped bool `json:"skipped,omitempty"`
	// Saved marks a file that finished and is already in the library, while
	// the rest of the download carries on.
	Saved bool `json:"saved,omitempty"`
	// Waiting marks a file whose turn has not come yet.
	Waiting bool `json:"waiting,omitempty"`
}

// Files lists the files of one download in the order they are in it, each
// with its progress.
func (c *Client) Files(ctx context.Context, hash string) ([]DownloadFile, error) {
	qb, hash, err := c.ready(ctx, hash)
	if err != nil {
		return nil, err
	}
	states, err := c.fileStates(ctx, qb, hash)
	if err != nil {
		slog.Warn("🧲 could not list a download's files", "hash", hash, "err", err)
		return nil, fmt.Errorf("could not list the files")
	}
	// The marks are on the torrent. Without them every file still reads as
	// qBittorrent has it, so a failed read here is not worth an error.
	var ready, taken, waiting map[int]bool
	if list, err := c.listTorrents(ctx, qb); err == nil {
		for _, t := range list {
			if strings.EqualFold(t.Hash, hash) {
				ready, taken, waiting = fileMarks(t.Tags)
				break
			}
		}
	}
	files := make([]DownloadFile, 0, len(states))
	for _, file := range states {
		out := DownloadFile{
			Name: file.Name, Size: file.Size,
			Progress: math.Max(0, math.Min(1, file.Progress)),
			Skipped:  !file.Wanted,
		}
		if ready[file.Index] || taken[file.Index] {
			out.Progress, out.Skipped, out.Saved = 1, false, true
		}
		if waiting[file.Index] {
			out.Skipped, out.Waiting = false, true
		}
		files = append(files, out)
	}
	return files, nil
}

// unfinishedNames is the files of a download that are not in the library
// yet, and whether any of its files are.
func (c *Client) unfinishedNames(ctx context.Context, qb *qbit, t remoteTorrent) (names []string, kept bool) {
	files, _ := c.fileStates(ctx, qb, t.Hash)
	ready, taken, _ := fileMarks(t.Tags)
	for _, file := range files {
		if ready[file.Index] || taken[file.Index] {
			kept = true
			continue
		}
		names = append(names, file.Name)
	}
	return names, kept
}

// fileState is one file of a torrent as qBittorrent has it now.
type fileState struct {
	Index    int
	Name     string
	Size     int64
	Progress float64
	// Wanted is false for a file qBittorrent has been told not to download.
	Wanted bool
	// Priority is qBittorrent's: 0 to skip it, 1 for normal, 6 for high and
	// 7 for the highest.
	Priority int
}

func (c *Client) fileStates(ctx context.Context, qb *qbit, hash string) ([]fileState, error) {
	body, err := c.form(ctx, qb, http.MethodGet, "torrents/files", url.Values{"hash": {hash}})
	if err != nil {
		return nil, err
	}
	var parsed []struct {
		Index    *int    `json:"index"`
		Name     string  `json:"name"`
		Size     int64   `json:"size"`
		Progress float64 `json:"progress"`
		Priority *int    `json:"priority"`
	}
	if err := json.Unmarshal(body, &parsed); err != nil {
		return nil, err
	}
	files := make([]fileState, 0, len(parsed))
	for i, file := range parsed {
		if strings.TrimSpace(file.Name) == "" {
			continue
		}
		index := i
		if file.Index != nil {
			index = *file.Index
		}
		priority := normalPriority
		if file.Priority != nil {
			priority = *file.Priority
		}
		files = append(files, fileState{
			Index: index, Name: file.Name, Size: file.Size, Progress: file.Progress,
			Wanted: priority > 0, Priority: priority,
		})
	}
	return files, nil
}

// File priorities in qBittorrent.
const (
	normalPriority = 1
	highPriority   = 6
	topPriority    = 7
)

// A download with several videos fetches them all at once, first in name
// order first, and gives each one to the library as it finishes, while the
// rest carry on. The first video has qBittorrent's highest priority and the
// one after it high, so they come in order and the rest fill what they leave
// of the bandwidth. Waiting for one file to finish before the next began left
// the bandwidth idle while its last pieces came from slow peers, and lost the
// peers between files.
//
// Marks on the torrent, kept in qBittorrent so they outlast a restart, say
// where its files stand:
//
//   - wait-<n>: file n was chosen and was waiting for its turn, from when
//     files took turns. It is started at the next look.
//   - ready-<n>: file n finished and qBittorrent was told to let go of it.
//     It stays where it was downloaded, and the library lists it there.
//   - taken-<n>: file n has since left that place, because it was converted
//     or deleted, and qBittorrent has looked at the disk again, so it no
//     longer believes it holds it.
//
// Waiting and letting go are both a file priority of 0. The library leaves
// alone every file that is wanted or waiting: see UnfinishedPaths.
const (
	waitMark  = "wait-"
	readyMark = "ready-"
	takenMark = "taken-"
)

func fileMarks(tags string) (ready, taken, waiting map[int]bool) {
	ready, taken, waiting = map[int]bool{}, map[int]bool{}, map[int]bool{}
	for _, tag := range strings.Split(tags, ",") {
		tag = strings.ToLower(strings.TrimSpace(tag))
		for mark, set := range map[string]map[int]bool{readyMark: ready, takenMark: taken, waitMark: waiting} {
			if number, ok := strings.CutPrefix(tag, mark); ok {
				if n, err := strconv.Atoi(number); err == nil && n >= 0 {
					set[n] = true
				}
			}
		}
	}
	return ready, taken, waiting
}

func marks(mark string, indexes []int) string {
	tags := make([]string, 0, len(indexes))
	for _, index := range indexes {
		tags = append(tags, mark+strconv.Itoa(index))
	}
	return strings.Join(tags, ",")
}

func fileIDs(indexes []int) string {
	ids := make([]string, 0, len(indexes))
	for _, index := range indexes {
		ids = append(ids, strconv.Itoa(index))
	}
	return strings.Join(ids, "|")
}

// inOrder sorts files the way a person would number them, so that episode 2
// comes before episode 10.
func inOrder(files []fileState) []fileState {
	out := append([]fileState(nil), files...)
	sort.SliceStable(out, func(i, j int) bool { return naturalLess(out[i].Name, out[j].Name) })
	return out
}

func naturalLess(a, b string) bool {
	a, b = strings.ToLower(a), strings.ToLower(b)
	for a != "" && b != "" {
		if isDigit(a[0]) && isDigit(b[0]) {
			i, j := 0, 0
			for i < len(a) && isDigit(a[i]) {
				i++
			}
			for j < len(b) && isDigit(b[j]) {
				j++
			}
			x, y := strings.TrimLeft(a[:i], "0"), strings.TrimLeft(b[:j], "0")
			if len(x) != len(y) {
				return len(x) < len(y)
			}
			if x != y {
				return x < y
			}
			a, b = a[i:], b[j:]
			continue
		}
		if a[0] != b[0] {
			return a[0] < b[0]
		}
		a, b = a[1:], b[1:]
	}
	return a == "" && b != ""
}

func isDigit(c byte) bool { return c >= '0' && c <= '9' }

// takesTurns reports whether a file is a video. Subtitles, pictures and
// notes are small, so they come along with the first video.
func takesTurns(name string) bool {
	switch strings.ToLower(filepath.Ext(name)) {
	case ".mkv", ".mp4", ".m4v", ".avi", ".mov", ".webm", ".wmv", ".flv", ".ts", ".m2ts", ".mpg", ".mpeg", ".ogv", ".3gp":
		return true
	}
	return false
}

// turnPriorities is the priority each chosen file that is still coming
// should have: the first video the highest, the next one high, and the rest
// normal. Small files have the highest.
func turnPriorities(files []fileState) map[int]int {
	out := map[int]int{}
	videos := 0
	for _, file := range inOrder(files) {
		if !file.Wanted || file.Progress >= 1 {
			continue
		}
		switch {
		case !takesTurns(file.Name), videos == 0:
			out[file.Index] = topPriority
		case videos == 1:
			out[file.Index] = highPriority
		default:
			out[file.Index] = normalPriority
		}
		if takesTurns(file.Name) {
			videos++
		}
	}
	return out
}

// inTurn gives the files of a download the priorities of turnPriorities,
// where qBittorrent has others, and notes them in `files`.
func (c *Client) inTurn(ctx context.Context, qb *qbit, hash string, files []fileState) {
	want := turnPriorities(files)
	change := map[int][]int{}
	for _, file := range files {
		if priority, ok := want[file.Index]; ok && file.Priority != priority {
			change[priority] = append(change[priority], file.Index)
		}
	}
	for _, priority := range []int{topPriority, highPriority, normalPriority} {
		indexes := change[priority]
		if len(indexes) == 0 {
			continue
		}
		if _, err := c.form(ctx, qb, http.MethodPost, "torrents/filePrio", url.Values{
			"hash": {hash}, "id": {fileIDs(indexes)}, "priority": {strconv.Itoa(priority)},
		}); err != nil {
			slog.Warn("🧲 could not put a download's files in order", "hash", hash, "err", err)
			return
		}
	}
	for i := range files {
		if priority, ok := want[files[i].Index]; ok {
			files[i].Priority = priority
		}
	}
}

// handOver keeps the files of a download with several in order, lets go of
// each one that finishes so the library can take it, and tidies up after the
// library has.
func (c *Client) handOver(ctx context.Context, qb *qbit, list []remoteTorrent) {
	c.handMu.Lock()
	defer c.handMu.Unlock()
	extra := map[string]extraBytes{}
	c.mu.Lock()
	before := c.extra
	c.mu.Unlock()
	for _, t := range list {
		state := t.State
		if t.Hash == "" || c.isStaged(t.Hash, t.Tags) || finishedTorrent(t) {
			continue
		}
		hash := strings.ToLower(t.Hash)
		ready, taken, waiting := fileMarks(t.Tags)
		running := activeState(state) && state != "metaDL"
		if !running && len(ready) == 0 && len(waiting) == 0 {
			// Nothing can have changed. What was counted before still holds.
			if sum, ok := before[hash]; ok {
				extra[hash] = sum
				continue
			}
			if len(taken) == 0 {
				continue
			}
		}
		files, err := c.fileStates(ctx, qb, t.Hash)
		if err != nil || len(files) < 2 {
			continue
		}
		checking := strings.HasPrefix(state, "checking")
		wanted := func(index int, on bool) {
			for i := range files {
				if files[i].Index == index {
					files[i].Wanted = on
				}
			}
		}

		// Files still waiting for their turn, from when files took turns,
		// are started now, and the files that are coming are put in order.
		if !checking {
			if len(waiting) > 0 {
				later := make([]int, 0, len(waiting))
				for index := range waiting {
					later = append(later, index)
				}
				sort.Ints(later)
				if _, err := c.form(ctx, qb, http.MethodPost, "torrents/filePrio", url.Values{
					"hash": {t.Hash}, "id": {fileIDs(later)}, "priority": {strconv.Itoa(normalPriority)},
				}); err != nil {
					slog.Warn("🧲 could not start the waiting files", "hash", t.Hash, "err", err)
				} else {
					_, _ = c.form(ctx, qb, http.MethodPost, "torrents/removeTags", url.Values{
						"hashes": {t.Hash}, "tags": {marks(waitMark, later)},
					})
					for _, index := range later {
						delete(waiting, index)
						wanted(index, true)
						for i := range files {
							if files[i].Index == index {
								files[i].Priority = normalPriority
							}
						}
					}
					slog.Info("🧲 waiting files started", "download", t.Name, "files", len(later))
				}
			}
			c.inTurn(ctx, qb, t.Hash, files)
		}

		var done []int
		left := 0
		for _, file := range files {
			switch {
			case !file.Wanted:
			case file.Progress >= 1:
				done = append(done, file.Index)
			default:
				left++
			}
		}

		// The last file is not let go: the whole download is then finished,
		// and is removed from qBittorrent as any other.
		if left > 0 && len(done) > 0 && !checking {
			_, _ = c.form(ctx, qb, http.MethodPost, "torrents/addTags", url.Values{
				"hashes": {t.Hash}, "tags": {marks(readyMark, done)},
			})
			if _, err := c.form(ctx, qb, http.MethodPost, "torrents/filePrio", url.Values{
				"hash": {t.Hash}, "id": {fileIDs(done)}, "priority": {"0"},
			}); err != nil {
				slog.Warn("🧲 could not let go of a finished file", "hash", t.Hash, "err", err)
			} else {
				for _, index := range done {
					ready[index] = true
					wanted(index, false)
				}
				slog.Info("📥 finished files handed to the library", "download", t.Name, "files", len(done))
				c.released()
			}
		}

		// A finished file that has since been converted or deleted is one
		// qBittorrent still thinks it has, and would try to read. Looking
		// at the disk again sets that right, and a download that tripped
		// over it meanwhile is started.
		var gone []int
		for _, file := range files {
			if !ready[file.Index] || file.Wanted {
				continue
			}
			path := filepath.Join(strings.TrimSpace(t.SavePath), filepath.FromSlash(file.Name))
			if _, err := os.Stat(path); errors.Is(err, fs.ErrNotExist) {
				gone = append(gone, file.Index)
			}
		}
		if len(gone) > 0 {
			if _, err := c.form(ctx, qb, http.MethodPost, "torrents/recheck", url.Values{"hashes": {t.Hash}}); err != nil {
				slog.Warn("🧲 could not check a download again", "hash", t.Hash, "err", err)
			} else {
				_, _ = c.form(ctx, qb, http.MethodPost, "torrents/addTags", url.Values{
					"hashes": {t.Hash}, "tags": {marks(takenMark, gone)},
				})
				_, _ = c.form(ctx, qb, http.MethodPost, "torrents/removeTags", url.Values{
					"hashes": {t.Hash}, "tags": {marks(readyMark, gone)},
				})
				for _, index := range gone {
					delete(ready, index)
					taken[index] = true
				}
				if (state == "error" || state == "missingFiles") && !c.isStopped(t.Hash, t.Tags) && !c.isParked(t.Hash, t.Tags) {
					_ = c.postAny(ctx, qb, []string{"torrents/start", "torrents/resume"}, url.Values{"hashes": {t.Hash}})
				}
				slog.Info("🧲 finished files have left the download folder", "download", t.Name, "files", len(gone))
			}
		}

		var sum extraBytes
		for _, file := range files {
			switch {
			case ready[file.Index] || taken[file.Index]:
				sum.done += file.Size
			case waiting[file.Index]:
				sum.waiting += file.Size
			}
		}
		extra[hash] = sum
	}
	c.mu.Lock()
	c.extra = extra
	c.mu.Unlock()
}

// extraBytes is the part of a download that qBittorrent does not count while
// its files take turns: what is already done, and what is still waiting.
type extraBytes struct {
	done, waiting int64
}

// whole gives a download's size, progress and time left over every file
// chosen for it. qBittorrent counts only the file whose turn it is.
func (c *Client) whole(t remoteTorrent) (size int64, progress float64, eta int64) {
	size, progress, eta = t.Size, t.Progress, t.ETA
	c.mu.Lock()
	extra := c.extra[strings.ToLower(t.Hash)]
	c.mu.Unlock()
	total := extra.done + extra.waiting + size
	if extra.done+extra.waiting <= 0 || size < 0 || total <= 0 {
		return size, progress, eta
	}
	arrived := float64(extra.done) + progress*float64(size)
	if t.DlSpeed > 0 {
		eta = int64((float64(total) - arrived) / float64(t.DlSpeed))
	}
	return total, arrived / float64(total), eta
}

func hexHash(raw string) string {
	sum := infoHash(raw)
	if len(sum) == 40 && isHex(sum) {
		return sum
	}
	if len(sum) == 32 {
		raw32 := strings.ToUpper(sum)
		decoded, err := base32.StdEncoding.DecodeString(raw32)
		if err == nil && len(decoded) == 20 {
			return hex.EncodeToString(decoded)
		}
	}
	return ""
}

func isHex(s string) bool {
	for _, r := range s {
		switch {
		case r >= '0' && r <= '9', r >= 'a' && r <= 'f':
		default:
			return false
		}
	}
	return true
}

// Prioritize moves a download earlier ("up"), later ("down"), or to the
// front of the queue ("top"). Paused, stopped, and queued torrents share
// one line. Landing on the first place starts that download.
func (c *Client) Prioritize(ctx context.Context, hash, direction string) error {
	hash = strings.ToLower(strings.TrimSpace(hash))
	if hash == "" || (direction != "up" && direction != "down" && direction != "top") {
		return fmt.Errorf("missing torrent")
	}
	qb, err := c.session(ctx)
	if err != nil {
		return err
	}
	list, err := c.listTorrents(ctx, qb)
	if err != nil {
		slog.Warn("🧲 could not change download order", "hash", hash, "err", err)
		return fmt.Errorf("could not change the download order")
	}
	line := c.queueLine(list)
	idx := -1
	for i, item := range line {
		if item.Hash == hash {
			idx = i
			break
		}
	}
	if idx < 0 {
		return fmt.Errorf("could not change the download order")
	}
	if direction == "top" {
		if idx == 0 {
			return nil
		}
		next := make([]Download, 0, len(line))
		next = append(next, line[idx])
		next = append(next, line[:idx]...)
		next = append(next, line[idx+1:]...)
		line = next
	} else {
		swap := idx - 1
		if direction == "down" {
			swap = idx + 1
		}
		if swap < 0 || swap >= len(line) {
			return nil
		}
		line[idx], line[swap] = line[swap], line[idx]
	}
	if err := c.applyQueueOrder(ctx, qb, line); err != nil {
		slog.Warn("🧲 could not change download order", "hash", hash, "direction", direction, "err", err)
		return fmt.Errorf("could not change the download order")
	}
	if (direction == "up" || direction == "top") && line[0].Hash == hash {
		if err := c.startMovedToTop(ctx, qb, list, hash); err != nil {
			slog.Warn("🧲 could not start the download moved to the top", "hash", hash, "err", err)
			return fmt.Errorf("could not start the download")
		}
	}
	return nil
}

// MoveBefore puts one download right ahead of another in the queue, or last
// when before is empty. It is what dragging a row to a new place does.
func (c *Client) MoveBefore(ctx context.Context, hash, before string) error {
	hash = strings.ToLower(strings.TrimSpace(hash))
	before = strings.ToLower(strings.TrimSpace(before))
	if hash == "" || hash == before {
		return fmt.Errorf("missing torrent")
	}
	qb, err := c.session(ctx)
	if err != nil {
		return err
	}
	list, err := c.listTorrents(ctx, qb)
	if err != nil {
		slog.Warn("🧲 could not change download order", "hash", hash, "err", err)
		return fmt.Errorf("could not change the download order")
	}
	line := c.queueLine(list)
	from, to := -1, len(line)
	for i, item := range line {
		if item.Hash == hash {
			from = i
		}
		if before != "" && item.Hash == before {
			to = i
		}
	}
	if from < 0 || (before != "" && to == len(line)) {
		return fmt.Errorf("could not change the download order")
	}
	moved := line[from]
	rest := append(append([]Download{}, line[:from]...), line[from+1:]...)
	if to > from {
		to--
	}
	if to == from {
		return nil
	}
	next := append(append(append([]Download{}, rest[:to]...), moved), rest[to:]...)
	if err := c.applyQueueOrder(ctx, qb, next); err != nil {
		slog.Warn("🧲 could not change download order", "hash", hash, "before", before, "err", err)
		return fmt.Errorf("could not change the download order")
	}
	if next[0].Hash == hash {
		if err := c.startMovedToTop(ctx, qb, list, hash); err != nil {
			slog.Warn("🧲 could not start the download moved to the top", "hash", hash, "err", err)
			return fmt.Errorf("could not start the download")
		}
	}
	return nil
}

// startMovedToTop runs the download the user just placed first. Other queued
// or running torrents are stopped so they cannot take the single slot. A
// download the user paused stays paused.
func (c *Client) startMovedToTop(ctx context.Context, qb *qbit, list []remoteTorrent, hash string) error {
	c.setChosen(hash)
	c.tagChosen(ctx, qb, hash)
	for _, t := range list {
		other := strings.ToLower(strings.TrimSpace(t.Hash))
		if other == "" || other == hash || c.isStaged(t.Hash, t.Tags) || c.isStopped(t.Hash, t.Tags) || finishedTorrent(t) {
			continue
		}
		state := string(t.State)
		if c.isParked(t.Hash, t.Tags) {
			if activeState(state) {
				if err := c.stopTorrent(ctx, qb, other); err != nil {
					return err
				}
			}
			continue
		}
		if pausedState(state) {
			continue
		}
		if activeState(state) || queuedState(state) {
			c.markParked(other, true)
			_, _ = c.form(ctx, qb, http.MethodPost, "torrents/addTags", url.Values{
				"hashes": {other}, "tags": {parkedTag},
			})
			if err := c.stopTorrent(ctx, qb, other); err != nil {
				return err
			}
		}
	}
	c.markParked(hash, false)
	c.markStopped(hash, false)
	_, _ = c.form(ctx, qb, http.MethodPost, "torrents/removeTags", url.Values{
		"hashes": {hash}, "tags": {parkedTag},
	})
	_, _ = c.form(ctx, qb, http.MethodPost, "torrents/removeTags", url.Values{
		"hashes": {hash}, "tags": {stoppedTag},
	})
	if err := c.setDownloadSlots(ctx, qb, 1); err != nil {
		return err
	}
	return c.postAny(ctx, qb, []string{"torrents/start", "torrents/resume"}, url.Values{
		"hashes": {hash},
	})
}

// Pause halts a download and leaves it in the list so it can be resumed.
func (c *Client) Pause(ctx context.Context, hash string) error {
	qb, hash, err := c.ready(ctx, hash)
	if err != nil {
		return err
	}
	// Stop the others first. Pausing this one opens the only slot, and
	// qBittorrent would fill it with the next paused or queued download.
	c.clearChosen(hash)
	_, _ = c.form(ctx, qb, http.MethodPost, "torrents/removeTags", url.Values{
		"hashes": {hash}, "tags": {chosenTag},
	})
	if _, err := c.holdPaused(ctx, qb, hash, ""); err != nil {
		slog.Warn("🧲 could not hold the queue for a paused download", "err", err)
	}
	// A download that was held back for another one is the user's to pause
	// now, and is shown as paused.
	c.markParked(hash, false)
	_, _ = c.form(ctx, qb, http.MethodPost, "torrents/removeTags", url.Values{
		"hashes": {hash}, "tags": {parkedTag},
	})
	if err := c.postAny(ctx, qb, []string{"torrents/stop", "torrents/pause"}, url.Values{"hashes": {hash}}); err != nil {
		slog.Warn("🧲 could not pause torrent", "hash", hash, "err", err)
		return fmt.Errorf("could not pause the download")
	}
	return nil
}

// Resume starts a download now: one that was paused or stopped, or one that
// is waiting its turn. Only one download runs at a time, so the others that
// are running or waiting are held back until this one is paused, stopped, or
// finished. It is no longer held back itself, so the list shows it running.
func (c *Client) Resume(ctx context.Context, hash string) error {
	qb, hash, err := c.ready(ctx, hash)
	if err != nil {
		return err
	}
	list, err := c.listTorrents(ctx, qb)
	if err != nil {
		// Start it all the same. The queue is put right on the next read.
		slog.Warn("🧲 could not list torrents before resuming", "err", err)
		list = nil
	}
	if err := c.startMovedToTop(ctx, qb, list, hash); err != nil {
		slog.Warn("🧲 could not resume torrent", "hash", hash, "err", err)
		return fmt.Errorf("could not resume the download")
	}
	return nil
}

// Stop deletes the files already downloaded and halts the torrent, but leaves
// it in the queue. It does not hold the slot the way a pause does, so the
// next download can start.
func (c *Client) Stop(ctx context.Context, hash string) error {
	qb, hash, err := c.ready(ctx, hash)
	if err != nil {
		return err
	}
	list, err := c.listTorrents(ctx, qb)
	if err != nil {
		slog.Warn("🧲 could not stop torrent", "hash", hash, "err", err)
		return fmt.Errorf("could not stop the download")
	}
	var found *remoteTorrent
	for i := range list {
		if strings.EqualFold(strings.TrimSpace(list[i].Hash), hash) {
			found = &list[i]
			break
		}
	}
	if found == nil || c.isStaged(found.Hash, found.Tags) {
		return fmt.Errorf("could not stop the download")
	}
	c.markStopped(hash, true)
	if _, err := c.form(ctx, qb, http.MethodPost, "torrents/addTags", url.Values{
		"hashes": {hash}, "tags": {stoppedTag},
	}); err != nil {
		slog.Warn("🧲 could not mark the download stopped", "hash", hash, "err", err)
	}
	if err := c.postAny(ctx, qb, []string{"torrents/stop", "torrents/pause"}, url.Values{"hashes": {hash}}); err != nil {
		slog.Warn("🧲 could not stop torrent", "hash", hash, "err", err)
		return fmt.Errorf("could not stop the download")
	}
	// The videos that finished are in the library, where they were
	// downloaded to. Only what had not finished is deleted.
	names, kept := c.unfinishedNames(ctx, qb, *found)
	content := found.ContentPath
	if kept {
		content = ""
	}
	removeDownloadedFiles(found.SavePath, content, names)
	if _, err := c.form(ctx, qb, http.MethodPost, "torrents/recheck", url.Values{"hashes": {hash}}); err != nil {
		slog.Warn("🧲 could not recheck the stopped download", "hash", hash, "err", err)
	}
	c.clearChosen(hash)
	_, _ = c.form(ctx, qb, http.MethodPost, "torrents/removeTags", url.Values{
		"hashes": {hash}, "tags": {chosenTag},
	})
	if _, err := c.holdPaused(ctx, qb, "", ""); err != nil {
		slog.Warn("🧲 could not release the download queue", "err", err)
	}
	slog.Info("🧲 download stopped", "hash", hash)
	return nil
}

// Remove takes a download out of the queue and deletes its files.
func (c *Client) Remove(ctx context.Context, hash string) error {
	qb, hash, err := c.ready(ctx, hash)
	if err != nil {
		return err
	}
	// A download that has given videos to the library leaves those where
	// they are. qBittorrent would delete every file, so it is told to
	// delete none, and what had not finished is deleted here.
	var names []string
	var found *remoteTorrent
	kept := false
	if list, err := c.listTorrents(ctx, qb); err == nil {
		for i := range list {
			if strings.EqualFold(strings.TrimSpace(list[i].Hash), hash) {
				found = &list[i]
				names, kept = c.unfinishedNames(ctx, qb, list[i])
				break
			}
		}
	}
	if err := c.deleteTorrents(ctx, qb, []string{hash}, !kept); err != nil {
		slog.Warn("🧲 could not remove torrent", "hash", hash, "files", !kept, "err", err)
		return fmt.Errorf("could not remove the download")
	}
	if kept {
		removeDownloadedFiles(found.SavePath, "", names)
	}
	if _, err := c.holdPaused(ctx, qb, "", ""); err != nil {
		slog.Warn("🧲 could not release the download queue", "err", err)
	}
	return nil
}

func (c *Client) ready(ctx context.Context, hash string) (*qbit, string, error) {
	hash = strings.ToLower(strings.TrimSpace(hash))
	if hash == "" {
		return nil, "", fmt.Errorf("missing torrent")
	}
	qb, err := c.session(ctx)
	if err != nil {
		return nil, "", err
	}
	return qb, hash, nil
}

// Settle removes finished torrents, hands finished files of a download that
// is still going to the library, and keeps the one-at-a-time queue. The
// downloaded files stay where they were saved.
func (c *Client) Settle(ctx context.Context) error {
	if !c.Configured() {
		return nil
	}
	qb, err := c.session(ctx)
	if err != nil {
		return err
	}
	list, err := c.listTorrents(ctx, qb)
	if err != nil {
		return err
	}
	removed, err := c.removeFinished(ctx, qb, list)
	if err != nil {
		return err
	}
	if removed {
		// The list no longer holds what was just removed.
		if list, err = c.listTorrents(ctx, qb); err != nil {
			return err
		}
	}
	c.handOver(ctx, qb, list)
	_, _, err = c.holdPausedIn(ctx, qb, list, "", "")
	return err
}

// Downloads lists torrents that have not finished, earliest in the queue
// first. The queue is the whole client, because only one download runs at
// a time.
//
// The dashboard asks for this every couple of seconds. qBittorrent is asked
// for its torrents once, and that one list serves the tidying of finished
// torrents, the holding of the queue, and the answer. It is read again only
// after one of those changed something.
func (c *Client) Downloads(ctx context.Context) ([]Download, error) {
	qb, err := c.session(ctx)
	if err != nil {
		return nil, err
	}
	list, err := c.listTorrents(ctx, qb)
	if err != nil {
		// One request that failed is asked again, as the three separate
		// reads of the list once allowed.
		if list, err = c.listTorrents(ctx, qb); err != nil {
			slog.Warn("🧲 could not list torrents", "err", err)
			return nil, err
		}
	}
	stale, err := c.removeFinished(ctx, qb, list)
	if err != nil {
		slog.Warn("🧲 could not remove finished torrents", "err", err)
		stale = true
	}
	if stale {
		if list, err = c.listTorrents(ctx, qb); err != nil {
			slog.Warn("🧲 could not list torrents", "err", err)
			return nil, err
		}
	}
	c.handOver(ctx, qb, list)
	_, stale, err = c.holdPausedIn(ctx, qb, list, "", "")
	if err != nil {
		slog.Warn("🧲 could not hold the queue for a paused download", "err", err)
		stale = true
	}
	if stale {
		if list, err = c.listTorrents(ctx, qb); err != nil {
			slog.Warn("🧲 could not list torrents", "err", err)
			return nil, err
		}
	}
	var out []Download
	for _, t := range list {
		state := string(t.State)
		if c.isStaged(t.Hash, t.Tags) || finishedTorrent(t) {
			continue
		}
		stopped := c.isStopped(t.Hash, t.Tags)
		parked := c.isParked(t.Hash, t.Tags)
		size, progress, eta := c.whole(t)
		out = append(out, Download{
			Hash: t.Hash, Name: t.Name, Progress: progress,
			State: state, Size: size, Speed: t.DlSpeed, ETA: eta,
			Priority: t.Priority, Active: activeState(state) && !stopped && !parked,
			Paused: pausedState(state) && !stopped && !parked, Stopped: stopped,
		})
	}
	c.sortQueue(out)
	if out == nil {
		out = []Download{}
	}
	return out, nil
}

// removeFinished takes the finished torrents in list out of qBittorrent.
// It reports whether there were any, so the caller knows the list is old.
func (c *Client) removeFinished(ctx context.Context, qb *qbit, list []remoteTorrent) (bool, error) {
	var hashes []string
	for _, t := range list {
		if t.Hash != "" && !c.isStaged(t.Hash, t.Tags) && finishedTorrent(t) {
			hashes = append(hashes, t.Hash)
		}
	}
	if len(hashes) == 0 {
		return false, nil
	}
	renames := c.finishedNames(ctx, qb, list)
	if err := c.deleteTorrents(ctx, qb, hashes, false); err != nil {
		return true, err
	}
	for _, file := range renames {
		if err := os.Rename(file.src, file.dst); err != nil {
			slog.Warn("📥 could not finish the download name", "path", file.src, "err", err)
			continue
		}
		slog.Info("📥 download finished", "path", file.dst)
	}
	slog.Info("🧲 removed finished torrents", "count", len(hashes))
	c.released()
	return true, nil
}

func (c *Client) released() {
	if c.Released != nil {
		c.Released()
	}
}

// finishedNames is a completed video that qBittorrent left under its
// incomplete suffix. The rename happens after the torrent is removed, so
// qBittorrent is no longer using the old name.
type finishedName struct {
	src, dst string
}

func (c *Client) finishedNames(ctx context.Context, qb *qbit, list []remoteTorrent) []finishedName {
	var out []finishedName
	for _, t := range list {
		if t.Hash == "" || c.isStaged(t.Hash, t.Tags) || !finishedTorrent(t) {
			continue
		}
		body, err := c.form(ctx, qb, http.MethodGet, "torrents/files", url.Values{"hash": {t.Hash}})
		if err != nil {
			continue
		}
		var parsed []struct {
			Name     string  `json:"name"`
			Progress float64 `json:"progress"`
		}
		if json.Unmarshal(body, &parsed) != nil {
			continue
		}
		save := strings.TrimSpace(t.SavePath)
		for _, file := range parsed {
			if file.Progress < 1 || strings.TrimSpace(file.Name) == "" || save == "" {
				continue
			}
			dst := filepath.Clean(filepath.Join(save, filepath.FromSlash(file.Name)))
			src := dst + ".!qB"
			if _, err := os.Stat(src); err != nil {
				continue
			}
			if _, err := os.Stat(dst); err == nil {
				continue
			}
			out = append(out, finishedName{src: src, dst: dst})
		}
	}
	return out
}

// UnfinishedPaths lists the files qBittorrent still holds for a torrent that
// has not finished. A paused download is included, because its bytes are on
// disk but the file is not complete, and so is a file waiting for its turn.
// A finished file that qBittorrent has let go of is not, so the library
// takes it while the rest carry on: see handOver.
func (c *Client) UnfinishedPaths(ctx context.Context) ([]string, error) {
	if !c.Configured() {
		return nil, nil
	}
	qb, err := c.session(ctx)
	if err != nil {
		return nil, err
	}
	list, err := c.listTorrents(ctx, qb)
	if err != nil {
		return nil, err
	}
	var paths []string
	for _, t := range list {
		if t.Hash == "" || finishedTorrent(t) {
			continue
		}
		save := strings.TrimSpace(t.SavePath)
		files, err := c.fileStates(ctx, qb, t.Hash)
		if err != nil || len(files) == 0 {
			// Without the list, everything the torrent has is held.
			if path := strings.TrimSpace(t.ContentPath); path != "" {
				paths = append(paths, filepath.Clean(path))
			}
			continue
		}
		_, _, waiting := fileMarks(t.Tags)
		for _, file := range files {
			if !file.Wanted && !waiting[file.Index] {
				continue
			}
			paths = append(paths, filepath.Clean(filepath.Join(save, filepath.FromSlash(file.Name))))
		}
	}
	return paths, nil
}

// IncompletePaths lists the files of unfinished downloads that are not all
// there yet. A song is whole as soon as its own file is, whatever else the
// torrent still has to fetch, so the music library takes each one then.
func (c *Client) IncompletePaths(ctx context.Context) ([]string, error) {
	if !c.Configured() {
		return nil, nil
	}
	qb, err := c.session(ctx)
	if err != nil {
		return nil, err
	}
	list, err := c.listTorrents(ctx, qb)
	if err != nil {
		return nil, err
	}
	var paths []string
	for _, t := range list {
		if t.Hash == "" || finishedTorrent(t) {
			continue
		}
		save := strings.TrimSpace(t.SavePath)
		files, err := c.fileStates(ctx, qb, t.Hash)
		if err != nil || len(files) == 0 {
			// Without the list, nothing the torrent has counts as whole.
			if path := strings.TrimSpace(t.ContentPath); path != "" {
				paths = append(paths, filepath.Clean(path))
			}
			continue
		}
		for _, file := range files {
			if file.Progress < 1 {
				paths = append(paths, filepath.Clean(filepath.Join(save, filepath.FromSlash(file.Name))))
			}
		}
	}
	return paths, nil
}

func (c *Client) knownHashes(ctx context.Context, qb *qbit) (map[string]bool, error) {
	list, err := c.listTorrents(ctx, qb)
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

func searchPluginNames() []string {
	names := make([]string, len(searchPluginFiles))
	for i, file := range searchPluginFiles {
		names[i] = strings.TrimSuffix(file, ".py")
	}
	return names
}

// ensurePlugins installs every search index and turns it on. Each index is
// searched on its own, so one that stalls does not block the others.
func (c *Client) ensurePlugins(ctx context.Context, qb *qbit) error {
	body, err := c.form(ctx, qb, http.MethodGet, "search/plugins", nil)
	if err != nil {
		return err
	}
	var plugins []searchPlugin
	if err := json.Unmarshal(body, &plugins); err != nil {
		return fmt.Errorf("qBittorrent could not search the web")
	}
	wanted := map[string]bool{}
	for _, name := range searchPluginNames() {
		wanted[name] = true
	}
	present := map[string]bool{}
	var turnOn []string
	for _, plugin := range plugins {
		if plugin.Name == "" {
			continue
		}
		present[plugin.Name] = true
		if wanted[plugin.Name] && !plugin.Enabled {
			turnOn = append(turnOn, plugin.Name)
		}
	}
	missing := false
	for name := range wanted {
		if !present[name] {
			missing = true
			break
		}
	}
	if missing {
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
		turnOn = searchPluginNames()
	}
	return c.enablePlugins(ctx, qb, turnOn)
}

func (c *Client) enablePlugins(ctx context.Context, qb *qbit, names []string) error {
	if len(names) == 0 {
		return nil
	}
	_, err := c.form(ctx, qb, http.MethodPost, "search/enablePlugin", url.Values{
		"names":  {strings.Join(names, "|")},
		"enable": {"true"},
	})
	return err
}

func (c *Client) form(ctx context.Context, qb *qbit, method, path string, values url.Values) ([]byte, error) {
	return c.formTimeout(ctx, qb, method, path, values, 20*time.Second)
}

func (c *Client) formTimeout(ctx context.Context, qb *qbit, method, path string, values url.Values, timeout time.Duration) ([]byte, error) {
	buf, res, err := c.send(ctx, qb, method, path, values, timeout)
	if err == nil && res.StatusCode == http.StatusForbidden {
		// qBittorrent no longer knows this session: it restarted, or the
		// session ran out. Sign in and ask once more.
		c.loggedIn.Store(0)
		if c.login(ctx, qb) == nil {
			buf, res, err = c.send(ctx, qb, method, path, values, timeout)
		}
	}
	if err != nil {
		return nil, err
	}
	if res.StatusCode != http.StatusOK {
		slog.Warn("🧲 qBittorrent request failed", "path", path, "status", res.StatusCode)
		return nil, fmt.Errorf("qBittorrent returned %s", res.Status)
	}
	return buf, nil
}

// send makes one request and returns its body and the response it came
// with, whose own body is already read and closed.
func (c *Client) send(ctx context.Context, qb *qbit, method, path string, values url.Values, timeout time.Duration) ([]byte, *http.Response, error) {
	endpoint := c.host + "/api/v2/" + path
	var body io.Reader
	if method == http.MethodPost {
		body = strings.NewReader(values.Encode())
	} else if encoded := values.Encode(); encoded != "" {
		endpoint += "?" + encoded
	}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, method, endpoint, body)
	if err != nil {
		return nil, nil, err
	}
	req.Header.Set("Referer", c.host+"/")
	req.Header.Set("Origin", c.host)
	if method == http.MethodPost {
		req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	}
	res, err := qb.http.Do(req)
	if err != nil {
		slog.Warn("🧲 qBittorrent request failed", "path", path, "err", err)
		return nil, nil, err
	}
	defer res.Body.Close()
	buf, err := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	if err != nil {
		return nil, nil, err
	}
	return buf, res, nil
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

func oneLine(err error) string {
	if err == nil {
		return ""
	}
	msg := err.Error()
	if i := strings.IndexByte(msg, '\n'); i >= 0 {
		msg = msg[:i]
	}
	return msg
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

var (
	magnetHref  = regexp.MustCompile(`(?i)href\s*=\s*["'](magnet:[^"']+)["']`)
	torrentHref = regexp.MustCompile(`(?i)href\s*=\s*["']([^"']+\.torrent(?:\?[^"']*)?)["']`)
)

// torrentSource is what qBittorrent should add. A listing page often links a
// .torrent file as well as a magnet. The file already contains the names, so
// the download does not have to wait for peers to send that metadata.
type torrentSource struct {
	url  string
	file []byte
	find string
}

func (c *Client) login(ctx context.Context, qb *qbit) error {
	// A qBittorrent that takes the connection and then says nothing must
	// not hold the queue loop for good.
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.host+"/api/v2/auth/login", strings.NewReader(url.Values{
		"username": {c.user},
		"password": {c.pass},
	}.Encode()))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	req.Header.Set("Referer", c.host+"/")
	req.Header.Set("Origin", c.host)
	res, err := qb.http.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	buf, err := io.ReadAll(io.LimitReader(res.Body, 1<<16))
	if err != nil {
		return err
	}
	if res.StatusCode != http.StatusOK || strings.TrimSpace(string(buf)) == "Fails." {
		return fmt.Errorf("qBittorrent login failed")
	}
	// The login response scopes the cookie to /api/v2/auth. Store it on the
	// host root so later calls to /api/v2/torrents and /api/v2/search send it.
	root, err := url.Parse(c.host + "/")
	if err != nil {
		return err
	}
	qb.http.Jar.SetCookies(root, res.Cookies())
	c.loggedIn.Store(time.Now().UnixNano())
	return nil
}

func (c *Client) listTorrents(ctx context.Context, qb *qbit) ([]remoteTorrent, error) {
	body, err := c.form(ctx, qb, http.MethodGet, "torrents/info", nil)
	if err != nil {
		return nil, err
	}
	var list []remoteTorrent
	if err := json.Unmarshal(body, &list); err != nil {
		return nil, err
	}
	return list, nil
}

func (c *Client) deleteTorrents(ctx context.Context, qb *qbit, hashes []string, deleteFiles bool) error {
	files := "false"
	if deleteFiles {
		files = "true"
	}
	_, err := c.form(ctx, qb, http.MethodPost, "torrents/delete", url.Values{
		"hashes":      {strings.Join(hashes, "|")},
		"deleteFiles": {files},
	})
	return err
}

func (c *Client) addFile(ctx context.Context, qb *qbit, file []byte, options map[string]string) error {
	var body bytes.Buffer
	writer := multipart.NewWriter(&body)
	part, err := writer.CreateFormFile("torrents", "file.torrent")
	if err != nil {
		return err
	}
	if _, err := part.Write(file); err != nil {
		return err
	}
	for key, val := range options {
		if err := writer.WriteField(key, val); err != nil {
			return err
		}
	}
	if err := writer.Close(); err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.host+"/api/v2/torrents/add", &body)
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", writer.FormDataContentType())
	req.Header.Set("Referer", c.host+"/")
	req.Header.Set("Origin", c.host)
	res, err := qb.http.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	io.Copy(io.Discard, res.Body)
	if res.StatusCode != http.StatusOK && res.StatusCode != http.StatusNoContent {
		return fmt.Errorf("qBittorrent returned %s", res.Status)
	}
	return nil
}

func (c *Client) addSource(ctx context.Context, qb *qbit, src torrentSource, options map[string]string) error {
	if len(src.file) > 0 {
		return c.addFile(ctx, qb, src.file, options)
	}
	values := url.Values{"urls": {src.url}}
	for key, val := range options {
		values.Set(key, val)
	}
	_, err := c.form(ctx, qb, http.MethodPost, "torrents/add", values)
	return err
}

// resolveTorrentURL turns a listing page into a torrent qBittorrent can add.
// Search plugins such as LimeTorrents put the episode page in the result.
// That page is HTML, so reading it as a torrent fails. A linked .torrent file
// is used when the page has one. A magnet is the fallback.
func resolveTorrentURL(ctx context.Context, raw string) (torrentSource, error) {
	raw = strings.TrimSpace(raw)
	if err := allowedURL(raw); err != nil {
		return torrentSource{}, err
	}
	u, err := url.Parse(raw)
	if err != nil || strings.EqualFold(u.Scheme, "magnet") {
		return torrentSource{url: raw, find: raw}, nil
	}
	if strings.HasSuffix(strings.ToLower(u.Path), ".torrent") {
		return torrentSource{url: raw, find: raw}, nil
	}
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	body, err := getPage(ctx, raw)
	if err != nil {
		slog.Warn("🧲 could not open torrent page", "host", u.Host, "err", oneLine(err))
		return torrentSource{}, fmt.Errorf("could not read the torrent")
	}
	if href := torrentHref.FindSubmatch(body); href != nil {
		file, hash, err := downloadTorrentFile(ctx, u, html.UnescapeString(string(href[1])))
		if err == nil && len(file) > 0 {
			find := raw
			if hash != "" {
				find = "magnet:?xt=urn:btih:" + hash
			}
			slog.Info("🧲 using the torrent file from the listing", "host", u.Host)
			return torrentSource{file: file, find: find}, nil
		}
		slog.Warn("🧲 could not download the torrent file", "host", u.Host, "err", oneLine(err))
	}
	match := magnetHref.FindSubmatch(body)
	if match == nil {
		slog.Warn("🧲 torrent page has no magnet", "host", u.Host)
		return torrentSource{}, fmt.Errorf("that listing has no torrent link")
	}
	magnet := html.UnescapeString(string(match[1]))
	if err := allowedURL(magnet); err != nil {
		return torrentSource{}, err
	}
	slog.Info("🧲 using the magnet from the torrent page", "host", u.Host)
	return torrentSource{url: magnet, find: magnet}, nil
}

func getPage(ctx context.Context, raw string) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, raw, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "Mozilla/5.0")
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	body, err := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	if err != nil {
		return nil, err
	}
	if res.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("status %d", res.StatusCode)
	}
	return body, nil
}

func downloadTorrentFile(ctx context.Context, page *url.URL, href string) ([]byte, string, error) {
	ref, err := url.Parse(href)
	if err != nil {
		return nil, "", err
	}
	abs := page.ResolveReference(ref)
	if err := allowedURL(abs.String()); err != nil {
		return nil, "", err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, abs.String(), nil)
	if err != nil {
		return nil, "", err
	}
	req.Header.Set("User-Agent", "Mozilla/5.0")
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, "", err
	}
	defer res.Body.Close()
	body, err := io.ReadAll(io.LimitReader(res.Body, 8<<20))
	if err != nil {
		return nil, "", err
	}
	if res.StatusCode != http.StatusOK || !torrentFile(res.Header.Get("Content-Type"), body) {
		return nil, "", fmt.Errorf("listing file is not a torrent")
	}
	return body, hashFromTorrentURL(abs.String()), nil
}

func hashFromTorrentURL(raw string) string {
	u, err := url.Parse(raw)
	if err != nil {
		return ""
	}
	base := u.Path
	if i := strings.LastIndex(base, "/"); i >= 0 {
		base = base[i+1:]
	}
	base = strings.TrimSuffix(strings.ToLower(base), ".torrent")
	if len(base) == 40 && isHex(base) {
		return base
	}
	return ""
}

func torrentFile(contentType string, body []byte) bool {
	kind := strings.ToLower(contentType)
	if strings.Contains(kind, "bittorrent") || strings.Contains(kind, "octet-stream") {
		return len(body) > 0 && body[0] == 'd'
	}
	window := body
	if len(window) > 4096 {
		window = window[:4096]
	}
	return len(window) > 11 && window[0] == 'd' && bytes.Contains(window, []byte("4:info"))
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

// finishedTorrent reports whether everything chosen from a download has
// arrived. One whose current file is complete but which has files waiting
// their turn reads as complete to qBittorrent, and is not.
func finishedTorrent(t remoteTorrent) bool {
	if !finished(t.State, t.Progress) {
		return false
	}
	_, _, waiting := fileMarks(t.Tags)
	return len(waiting) == 0
}

func finished(state string, progress float64) bool {
	if progress < 1 {
		return false
	}
	switch state {
	case "uploading", "pausedUP", "stoppedUP", "queuedUP", "stalledUP", "checkingUP", "forcedUP",
		"downloading", "stalledDL", "forcedDL", "queuedDL", "pausedDL", "stoppedDL":
		return true
	default:
		return false
	}
}

func queuedState(state string) bool {
	switch state {
	case "queuedDL", "queuedUP":
		return true
	default:
		return false
	}
}

func pausedState(state string) bool {
	switch state {
	case "pausedDL", "stoppedDL", "pausedUP", "stoppedUP":
		return true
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
