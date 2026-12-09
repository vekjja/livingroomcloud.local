package httpapi

import (
	"context"
	"encoding/binary"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"livingroom.cloud/server/internal/fsys"
	"livingroom.cloud/server/internal/remote"
	"livingroom.cloud/server/internal/system"
)

func testServer(t *testing.T) (*Server, string) {
	t.Helper()
	return testServerIn(t, t.TempDir(), "data")
}

// testServerIn starts a server whose own folder is dir/data.
func testServerIn(t *testing.T, dir, data string) (*Server, string) {
	t.Helper()
	s, err := New(Layout{
		Data: filepath.Join(dir, data),
		Music: fsys.Library{
			Name:    "Music",
			Path:    filepath.Join(dir, "media", "Music"),
			Aliases: []string{"music"},
		},
		Videos: fsys.Library{
			Name:    "Videos",
			Path:    filepath.Join(dir, "media", "Videos"),
			Aliases: []string{"movies", "videos"},
		},
		Dashboard: filepath.Join(dir, "Dashboard"),
		// No relay answers here, so remote access never reaches the public one.
		Relay: "http://127.0.0.1:1",
	})
	if err != nil {
		t.Fatal(err)
	}
	ts := httptest.NewServer(s.Handler())
	t.Cleanup(ts.Close)
	return s, ts.URL
}

// onDisk gives the server one disk, as the home folder is on the Pi, and
// returns it with a folder that is on no disk.
func onDisk(t *testing.T, s *Server) (disk, outside string) {
	t.Helper()
	disk, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	outside, err = filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	s.Disks = func() []system.Disk {
		return []system.Disk{{Name: "Home", Path: disk, Home: true}}
	}
	s.refreshDisks()
	return disk, outside
}

func getJSON(t *testing.T, url string, dest any) *http.Response {
	t.Helper()
	res, err := http.Get(url)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	if dest != nil {
		if err := json.NewDecoder(res.Body).Decode(dest); err != nil {
			t.Fatalf("%s: %v", url, err)
		}
	}
	return res
}

func send(t *testing.T, method, url, token, body string) (*http.Response, map[string]any) {
	t.Helper()
	req, err := http.NewRequest(method, url, strings.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	req.Header.Set("Content-Type", "application/json")
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	var reply map[string]any
	_ = json.NewDecoder(res.Body).Decode(&reply)
	return res, reply
}

type listing struct {
	Path  string `json:"path"`
	Files []struct {
		Name        string `json:"name"`
		Path        string `json:"path"`
		Size        int64  `json:"size"`
		IsDirectory bool   `json:"isDirectory"`
		Home        bool   `json:"home"`
	} `json:"files"`
}

func TestInfoAndFiles(t *testing.T) {
	s, base := testServer(t)
	disk, _ := onDisk(t, s)
	music := s.Files.Libraries[0].Path

	var health map[string]any
	getJSON(t, base+"/api/health", &health)
	if health["ok"] != true || health["auth"] != false {
		t.Fatalf("health = %#v", health)
	}
	var snap map[string]any
	getJSON(t, base+"/api/info", &snap)
	if snap["version"] != "dev" || snap["runtime"] == "" || snap["memory_total"] == nil || snap["disks"] == nil {
		t.Fatalf("info = %#v", snap)
	}

	wav := toneWAV()
	if err := os.MkdirAll(filepath.Join(music, "Album"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(music, "Album", "tone.wav"), wav, 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(music, "cover.jpg"), []byte("jpg"), 0o644); err != nil {
		t.Fatal(err)
	}

	// The list of disks.
	var disks listing
	getJSON(t, base+"/api/files?path=/", &disks)
	if disks.Path != "/" || len(disks.Files) != 1 || disks.Files[0].Path != disk || !disks.Files[0].Home {
		t.Fatalf("disks = %#v", disks)
	}
	// A library by its short name. What comes back is where it really is.
	var folder listing
	getJSON(t, base+"/api/files?path=/Music", &folder)
	if folder.Path != music || len(folder.Files) != 2 || folder.Files[0].Path != filepath.Join(music, "Album") || !folder.Files[0].IsDirectory {
		t.Fatalf("folder = %#v", folder)
	}
	// Every song below it, as the music player asks.
	var songs listing
	getJSON(t, base+"/api/files?path=/Music&recursive=1&ext=.mp3,.wav", &songs)
	song := filepath.Join(music, "Album", "tone.wav")
	if songs.Path != music || len(songs.Files) != 1 || songs.Files[0].Path != song || songs.Files[0].Size != int64(len(wav)) {
		t.Fatalf("songs = %#v", songs)
	}
	if res := getJSON(t, base+"/api/files?path=/etc", nil); res.StatusCode != http.StatusBadRequest {
		t.Fatalf("listed /etc: %d", res.StatusCode)
	}

	// A player seeks with Range requests.
	stream := base + "/api/stream?path=" + url.QueryEscape(song)
	req, _ := http.NewRequest(http.MethodGet, stream, nil)
	req.Header.Set("Range", "bytes=44-51")
	ranged, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	body, _ := io.ReadAll(ranged.Body)
	ranged.Body.Close()
	if ranged.StatusCode != http.StatusPartialContent || len(body) != 8 || ranged.Header.Get("Content-Type") != "audio/x-wav" && ranged.Header.Get("Content-Type") != "audio/wav" && ranged.Header.Get("Content-Type") != "audio/vnd.wave" {
		t.Fatalf("range status %d len %d type %q", ranged.StatusCode, len(body), ranged.Header.Get("Content-Type"))
	}
	if ranged.Header.Get("Content-Disposition") != "" {
		t.Fatalf("a played file was sent as a download")
	}
	saved := getJSON(t, stream+"&download=1", nil)
	if got := saved.Header.Get("Content-Disposition"); !strings.HasPrefix(got, "attachment") || !strings.Contains(got, "tone.wav") {
		t.Fatalf("download header = %q", got)
	}

	var info map[string]any
	getJSON(t, base+"/api/audio/info?path="+url.QueryEscape("/music/Album/tone.wav"), &info)
	if info["durationMs"] != float64(100) || info["sampleRate"] != float64(8000) || info["size"] != float64(len(wav)) {
		t.Fatalf("audio info = %#v", info)
	}

	var space map[string]any
	getJSON(t, base+"/api/storage", &space)
	if total, _ := space["total"].(float64); total <= 0 {
		t.Fatalf("storage = %#v", space)
	}
}

func TestFileChangesOverHTTP(t *testing.T) {
	s, base := testServer(t)
	disk, outside := onDisk(t, s)
	quote := func(v string) string { b, _ := json.Marshal(v); return string(b) }

	res, _ := send(t, http.MethodPost, base+"/api/files/mkdir", "", `{"path":`+quote(disk)+`,"name":"Photos"}`)
	if res.StatusCode != http.StatusOK {
		t.Fatalf("mkdir %d", res.StatusCode)
	}
	photos := filepath.Join(disk, "Photos")
	res, _ = send(t, http.MethodPost, base+"/api/files/rename", "", `{"path":`+quote(photos)+`,"name":"Pictures"}`)
	if res.StatusCode != http.StatusOK {
		t.Fatalf("rename %d", res.StatusCode)
	}
	pictures := filepath.Join(disk, "Pictures")
	if st, err := os.Stat(pictures); err != nil || !st.IsDir() {
		t.Fatalf("renamed folder: %v", err)
	}
	// The disk itself, and anything off it, stays.
	for _, path := range []string{disk, outside, "/"} {
		res, reply := send(t, http.MethodPost, base+"/api/files/delete", "", `{"path":`+quote(path)+`}`)
		if res.StatusCode != http.StatusBadRequest {
			t.Errorf("deleted %s: %d %#v", path, res.StatusCode, reply)
		}
	}
	res, _ = send(t, http.MethodPost, base+"/api/files/delete", "", `{"path":`+quote(pictures)+`}`)
	if res.StatusCode != http.StatusOK {
		t.Fatalf("delete %d", res.StatusCode)
	}
	if _, err := os.Stat(pictures); !os.IsNotExist(err) {
		t.Fatalf("folder is still there: %v", err)
	}
}

func put(t *testing.T, target string, body io.Reader, length int64) *http.Response {
	t.Helper()
	req, err := http.NewRequest(http.MethodPut, target, body)
	if err != nil {
		t.Fatal(err)
	}
	req.ContentLength = length
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil
	}
	res.Body.Close()
	return res
}

func TestUpload(t *testing.T) {
	s, base := testServer(t)
	disk, outside := onDisk(t, s)
	target := func(dir, name string) string {
		return base + "/api/files/upload?path=" + url.QueryEscape(dir) + "&name=" + url.QueryEscape(name)
	}
	film := strings.Repeat("0123456789abcdef", 100_000) // 1.6 MB, more than one buffer

	res := put(t, target(disk, "Film (2024).mp4"), strings.NewReader(film), int64(len(film)))
	if res == nil || res.StatusCode != http.StatusOK {
		t.Fatalf("upload: %v", res)
	}
	got, err := os.ReadFile(filepath.Join(disk, "Film (2024).mp4"))
	if err != nil || string(got) != film {
		t.Fatalf("stored %d bytes, %v", len(got), err)
	}
	if st, _ := os.Stat(filepath.Join(disk, "Film (2024).mp4")); st.Mode().Perm() != 0o644 {
		t.Fatalf("mode = %v", st.Mode())
	}

	// A transfer that breaks off leaves the earlier file whole and nothing else.
	half := io.MultiReader(strings.NewReader("short"), failingReader{})
	put(t, target(disk, "Film (2024).mp4"), half, 1000)
	got, _ = os.ReadFile(filepath.Join(disk, "Film (2024).mp4"))
	if string(got) != film {
		t.Fatalf("a broken upload replaced the file with %d bytes", len(got))
	}
	// The server clears up after the request has ended, so give it a moment.
	var names []string
	for wait := 0; wait < 100; wait++ {
		left, _ := os.ReadDir(disk)
		names = names[:0]
		for _, entry := range left {
			names = append(names, entry.Name())
		}
		if len(names) == 1 {
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	if len(names) != 1 {
		t.Fatalf("left behind: %v", names)
	}

	for name, bad := range map[string]string{
		"off the disks":  target(outside, "a.txt"),
		"hidden name":    target(disk, ".bashrc"),
		"path in a name": target(disk, "a/b.txt"),
		"no name":        target(disk, ""),
		"missing folder": target(filepath.Join(disk, "nope"), "a.txt"),
		"hidden folder":  target(filepath.Join(disk, ".ssh"), "authorized_keys"),
	} {
		res := put(t, bad, strings.NewReader("x"), 1)
		if res == nil || res.StatusCode != http.StatusBadRequest {
			t.Errorf("%s: %v", name, res)
		}
	}
}

type failingReader struct{}

func (failingReader) Read([]byte) (int, error) { return 0, io.ErrUnexpectedEOF }

// The settings file holds the sign-in password. Neither the settings
// request nor the file routes may hand it out.
func TestThePasswordStaysOnTheServer(t *testing.T) {
	// The server's folder sits on the home disk, as ~/.livingroom does on the Pi.
	home, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	s, base := testServerIn(t, home, ".livingroom")
	s.Disks = func() []system.Disk { return []system.Disk{{Name: "Home", Path: home, Home: true}} }
	s.refreshDisks()
	hidden := filepath.Join(s.Data, "config.json")

	res, saved := send(t, http.MethodPut, base+"/api/config", "", `{"deviceName":"Den","auth":{"enabled":true,"username":"kev","password":"hunter2"}}`)
	if res.StatusCode != http.StatusOK {
		t.Fatalf("save %d %#v", res.StatusCode, saved)
	}
	login, reply := send(t, http.MethodPost, base+"/api/auth/login", "", `{"username":"kev","password":"hunter2"}`)
	token, _ := reply["token"].(string)
	if login.StatusCode != http.StatusOK || token == "" {
		t.Fatalf("login %d %#v", login.StatusCode, reply)
	}

	for _, target := range []string{
		base + "/api/config",
		base + "/api/stream?path=" + url.QueryEscape(hidden),
		base + "/api/stream?download=1&path=" + url.QueryEscape(hidden),
		base + "/api/files?path=" + url.QueryEscape(filepath.Dir(hidden)),
		base + "/api/files?recursive=1&path=" + url.QueryEscape(home),
		base + "/api/audio/info?path=" + url.QueryEscape(hidden),
	} {
		req, _ := http.NewRequest(http.MethodGet, target, nil)
		req.Header.Set("Authorization", "Bearer "+token)
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		body, _ := io.ReadAll(res.Body)
		res.Body.Close()
		if strings.Contains(string(body), "hunter2") || strings.Contains(string(body), "config.json") {
			t.Errorf("%s gave it away: %s", target, body)
		}
	}

	// The dashboard saves what it was given, which has no password. The
	// one that is stored must survive that.
	_, cfg := send(t, http.MethodGet, base+"/api/config", token, "")
	auth, _ := cfg["auth"].(map[string]any)
	if cfg["deviceName"] != "Den" || auth["passwordSet"] != true || auth["username"] != nil {
		t.Fatalf("config = %#v", cfg)
	}
	back, _ := json.Marshal(cfg)
	if res, _ := send(t, http.MethodPut, base+"/api/config", token, string(back)); res.StatusCode != http.StatusOK {
		t.Fatalf("save again %d", res.StatusCode)
	}
	if _, admin, _, _ := s.Config.Auth(); admin != "hunter2" {
		t.Fatalf("password = %q", admin)
	}
	if res, _ := send(t, http.MethodGet, base+"/api/ping", token, ""); res.StatusCode != http.StatusOK {
		t.Fatalf("the token stopped working: %d", res.StatusCode)
	}
}

func TestSignInCannotBeTurnedOnWithoutAPassword(t *testing.T) {
	s, base := testServer(t)
	res, reply := send(t, http.MethodPut, base+"/api/config", "", `{"auth":{"enabled":true,"username":"kev"}}`)
	if res.StatusCode != http.StatusBadRequest || reply["error"] == nil {
		t.Fatalf("status %d %#v", res.StatusCode, reply)
	}
	if s.Auth.Enabled() {
		t.Fatal("sign-in was turned on")
	}
	if res, _ := send(t, http.MethodPut, base+"/api/config", "", `not json`); res.StatusCode != http.StatusBadRequest {
		t.Fatalf("bad body: %d", res.StatusCode)
	}
}

func TestAuthRejectsMissingToken(t *testing.T) {
	s, base := testServer(t)
	if err := s.Config.Merge(map[string]any{
		"auth": map[string]any{"enabled": true, "username": "admin", "password": "secret"},
	}); err != nil {
		t.Fatal(err)
	}
	var health map[string]any
	getJSON(t, base+"/api/health", &health)
	if health["auth"] != true {
		t.Fatalf("health = %#v", health)
	}
	for _, route := range []string{"/api/info", "/api/config", "/api/ping", "/api/files?path=/", "/api/stream?path=/Music/a.mp3", "/api/logs"} {
		if res := getJSON(t, base+route, nil); res.StatusCode != http.StatusUnauthorized {
			t.Errorf("%s without a token: %d", route, res.StatusCode)
		}
	}
	if res, _ := send(t, http.MethodPut, base+"/api/config", "", `{"auth":{"enabled":false}}`); res.StatusCode != http.StatusUnauthorized {
		t.Fatalf("settings were changed without a token: %d", res.StatusCode)
	}
	if res := put(t, base+"/api/files/upload?path=/Music&name=a.mp3", strings.NewReader("x"), 1); res == nil || res.StatusCode != http.StatusUnauthorized {
		t.Fatalf("uploaded without a token: %v", res)
	}

	login, body := send(t, http.MethodPost, base+"/api/auth/login", "", `{"username":"admin","password":"secret"}`)
	token, _ := body["token"].(string)
	if login.StatusCode != http.StatusOK || token == "" {
		t.Fatalf("login %d %#v", login.StatusCode, body)
	}
	if res, _ := send(t, http.MethodGet, base+"/api/info", token, ""); res.StatusCode != http.StatusOK {
		t.Fatalf("authed status %d", res.StatusCode)
	}
	// A player cannot set a header, so the token may ride in the address.
	if res := getJSON(t, base+"/api/ping?token="+token, nil); res.StatusCode != http.StatusOK {
		t.Fatalf("token in the address: %d", res.StatusCode)
	}
}

func TestWrongPasswordsAreSlowedDown(t *testing.T) {
	s, base := testServer(t)
	if err := s.Config.Merge(map[string]any{
		"auth": map[string]any{"enabled": true, "username": "admin", "password": "secret"},
	}); err != nil {
		t.Fatal(err)
	}
	// What the dashboard used to send to find out whether sign-in is on
	// must not count against anyone.
	for i := 0; i < 20; i++ {
		if res, _ := send(t, http.MethodPost, base+"/api/auth/login", "", `{"username":"","password":""}`); res.StatusCode != http.StatusUnauthorized {
			t.Fatalf("probe %d: %d", i, res.StatusCode)
		}
	}
	var last *http.Response
	var reply map[string]any
	for i := 0; i < 5; i++ {
		last, reply = send(t, http.MethodPost, base+"/api/auth/login", "", `{"username":"admin","password":"guess"}`)
	}
	if last.StatusCode != http.StatusTooManyRequests || last.Header.Get("Retry-After") == "" || reply["retryAfter"] == nil {
		t.Fatalf("fifth wrong password: %d %#v", last.StatusCode, reply)
	}
	// The right one does not get through during the wait.
	if res, _ := send(t, http.MethodPost, base+"/api/auth/login", "", `{"username":"admin","password":"secret"}`); res.StatusCode != http.StatusTooManyRequests {
		t.Fatalf("signed in during the wait: %d", res.StatusCode)
	}
}

// The dashboard used to talk over two WebSockets. They are gone.
func TestThereAreNoSocketsOrDeviceEraRoutes(t *testing.T) {
	_, base := testServer(t)
	for _, route := range []string{"/ws/control", "/ws/media", "/sd/Music/a.mp3", "/lfs/config.json"} {
		req, _ := http.NewRequest(http.MethodGet, base+route, nil)
		req.Header.Set("Connection", "Upgrade")
		req.Header.Set("Upgrade", "websocket")
		req.Header.Set("Sec-WebSocket-Version", "13")
		req.Header.Set("Sec-WebSocket-Key", "dGhlIHNhbXBsZSBub25jZQ==")
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		if res.StatusCode == http.StatusSwitchingProtocols || res.StatusCode == http.StatusOK && res.Header.Get("Content-Type") != "text/html; charset=utf-8" {
			t.Errorf("%s answered %d %s", route, res.StatusCode, res.Header.Get("Content-Type"))
		}
	}
}

func TestDashboardIsServed(t *testing.T) {
	s, base := testServer(t)
	if err := os.MkdirAll(s.Dashboard, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(s.Dashboard, "index.html"), []byte("Living Room Cloud"), 0o644); err != nil {
		t.Fatal(err)
	}
	page, err := http.Get(base + "/player")
	if err != nil {
		t.Fatal(err)
	}
	defer page.Body.Close()
	body, _ := io.ReadAll(page.Body)
	if page.StatusCode != http.StatusOK || !strings.Contains(string(body), "Living Room Cloud") {
		t.Fatalf("dashboard status %d body %s", page.StatusCode, body)
	}
	health, err := http.Get(base + "/api/health")
	if err != nil {
		t.Fatal(err)
	}
	defer health.Body.Close()
	if health.StatusCode != http.StatusOK || !strings.Contains(health.Header.Get("Content-Type"), "application/json") {
		t.Fatalf("health %d %s", health.StatusCode, health.Header.Get("Content-Type"))
	}
}

func TestVideoShelfRenamesMovies(t *testing.T) {
	data := t.TempDir()
	movies := filepath.Join(data, "movies")
	if err := os.Mkdir(movies, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(movies, "clip.mp4"), []byte("video"), 0o644); err != nil {
		t.Fatal(err)
	}
	got := videoShelf(data)
	if got != filepath.Join(data, "videos") {
		t.Fatalf("shelf = %s", got)
	}
	if _, err := os.Stat(filepath.Join(data, "videos", "clip.mp4")); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(movies); !os.IsNotExist(err) {
		t.Fatal("movies directory still exists")
	}
}

func toneWAV() []byte {
	const samples = 800
	data := make([]byte, 44+samples)
	copy(data[0:4], "RIFF")
	binary.LittleEndian.PutUint32(data[4:8], uint32(36+samples))
	copy(data[8:12], "WAVE")
	copy(data[12:16], "fmt ")
	binary.LittleEndian.PutUint32(data[16:20], 16)
	binary.LittleEndian.PutUint16(data[20:22], 1)
	binary.LittleEndian.PutUint16(data[22:24], 1)
	binary.LittleEndian.PutUint32(data[24:28], 8000)
	binary.LittleEndian.PutUint32(data[28:32], 8000)
	binary.LittleEndian.PutUint16(data[32:34], 1)
	binary.LittleEndian.PutUint16(data[34:36], 8)
	copy(data[36:40], "data")
	binary.LittleEndian.PutUint32(data[40:44], uint32(samples))
	return data
}

// The viewer password lets a person watch and listen. What changes the
// device is for the admin. Through the relay, a guest the owner made a
// viewer is a viewer whatever password they type.
func TestAdminAndViewer(t *testing.T) {
	s, base := testServer(t)
	if err := s.Config.Merge(map[string]any{
		"auth": map[string]any{"enabled": true, "password": "secret", "viewerPassword": "popcorn"},
	}); err != nil {
		t.Fatal(err)
	}
	signIn := func(password string) (string, string) {
		t.Helper()
		res, body := send(t, http.MethodPost, base+"/api/auth/login", "", `{"password":"`+password+`"}`)
		token, _ := body["token"].(string)
		role, _ := body["role"].(string)
		if res.StatusCode != http.StatusOK || token == "" {
			t.Fatalf("login with %q: %d %#v", password, res.StatusCode, body)
		}
		return token, role
	}
	admin, adminRole := signIn("secret")
	viewer, viewerRole := signIn("popcorn")
	if adminRole != "admin" || viewerRole != "viewer" {
		t.Fatalf("roles = %q %q", adminRole, viewerRole)
	}
	// A dashboard from before there were two passwords still sends a username.
	if res, _ := send(t, http.MethodPost, base+"/api/auth/login", "", `{"username":"old","password":"secret"}`); res.StatusCode != http.StatusOK {
		t.Fatalf("a login with a username: %d", res.StatusCode)
	}
	_, ping := send(t, http.MethodGet, base+"/api/ping", viewer, "")
	if ping["role"] != "viewer" {
		t.Fatalf("ping for a viewer = %#v", ping)
	}

	watching := []struct{ method, path, body string }{
		{http.MethodGet, "/api/videos", ""},
		{http.MethodGet, "/api/files?path=/Music", ""},
		{http.MethodPost, "/api/videos/progress?path=/Videos/a.mp4&seconds=30", ""},
		{http.MethodGet, "/api/config", ""},
	}
	changing := []struct{ method, path, body string }{
		{http.MethodPut, "/api/config", `{"deviceName":"Mine now"}`},
		{http.MethodPost, "/api/files/mkdir", `{"path":"/Music","name":"x"}`},
		{http.MethodPost, "/api/files/delete", `{"path":"/Music/a.mp3"}`},
		{http.MethodPost, "/api/videos/delete?path=/Videos/a.mp4", ""},
		{http.MethodPost, "/api/music/delete", `{"songs":["/Music/a.mp3"]}`},
		{http.MethodPost, "/api/music/rename", `{"songs":["/Music/a.mp3"],"title":"A"}`},
		{http.MethodPost, "/api/videos/convert?path=/Videos/a.mkv", ""},
		{http.MethodPost, "/api/videos/group/convert?title=Courage&season=1", ""},
		{http.MethodGet, "/api/torrents", ""},
		{http.MethodGet, "/api/logs", ""},
		{http.MethodPost, "/api/restart", ""},
		{http.MethodPost, "/api/shutdown", ""},
		{http.MethodPost, "/api/update/install", ""},
		{http.MethodPost, "/api/update/upgrade", ""},
		{http.MethodPost, "/api/tv/wallpaper/reset", ""},
		{http.MethodGet, "/api/remote/guests", ""},
	}
	for _, c := range watching {
		if res, _ := send(t, c.method, base+c.path, viewer, c.body); res.StatusCode == http.StatusUnauthorized || res.StatusCode == http.StatusForbidden {
			t.Errorf("a viewer was refused %s %s: %d", c.method, c.path, res.StatusCode)
		}
	}
	for _, c := range changing {
		if res, _ := send(t, c.method, base+c.path, viewer, c.body); res.StatusCode != http.StatusForbidden {
			t.Errorf("a viewer got %d for %s %s, want 403", res.StatusCode, c.method, c.path)
		}
		if res, _ := send(t, c.method, base+c.path, admin, c.body); res.StatusCode == http.StatusForbidden || res.StatusCode == http.StatusUnauthorized {
			t.Errorf("the admin was refused %s %s: %d", c.method, c.path, res.StatusCode)
		}
	}

	// Through the relay. The relay says what the owner made each guest.
	tunneled := remote.Tunneled(s.Handler())
	through := func(token, role, method, path string) int {
		t.Helper()
		req := httptest.NewRequest(method, path, nil)
		req.Header.Set("Authorization", "Bearer "+token)
		if role != "" {
			req.Header.Set("X-Livingroom-Remote-Role", role)
		}
		rec := httptest.NewRecorder()
		tunneled.ServeHTTP(rec, req)
		return rec.Code
	}
	if code := through(admin, "viewer", http.MethodGet, "/api/torrents"); code != http.StatusForbidden {
		t.Fatalf("a guest made a viewer, with the admin password: %d, want 403", code)
	}
	if code := through(admin, "admin", http.MethodGet, "/api/torrents"); code == http.StatusForbidden {
		t.Fatal("a guest made an admin, with the admin password, was refused")
	}
	if code := through(viewer, "admin", http.MethodGet, "/api/torrents"); code != http.StatusForbidden {
		t.Fatalf("a guest made an admin, with the viewer password: %d, want 403", code)
	}
	// A relay from before there were roles says nothing: the password decides.
	if code := through(admin, "", http.MethodGet, "/api/torrents"); code == http.StatusForbidden {
		t.Fatal("a relay with no roles took the admin's reach away")
	}
	// On this network, the header is nobody's to send.
	req := httptest.NewRequest(http.MethodGet, "/api/torrents", nil)
	req.Header.Set("Authorization", "Bearer "+viewer)
	req.Header.Set("X-Livingroom-Remote-Role", "admin")
	rec := httptest.NewRecorder()
	s.Handler().ServeHTTP(rec, req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("a viewer on this network claiming the relay's admin: %d", rec.Code)
	}

	// With no password required, a guest the owner made a viewer is still one.
	if err := s.Config.Merge(map[string]any{"auth": map[string]any{"enabled": false}}); err != nil {
		t.Fatal(err)
	}
	if code := through("", "viewer", http.MethodPost, "/api/restart"); code != http.StatusForbidden {
		t.Fatalf("a viewer guest with no password required: %d, want 403", code)
	}
}

func TestADownloaderFindsAndDownloadsAndNoMore(t *testing.T) {
	s, base := testServer(t)
	if err := s.Config.Merge(map[string]any{
		"auth": map[string]any{"enabled": true, "password": "secret", "downloaderPassword": "magnet", "viewerPassword": "popcorn"},
	}); err != nil {
		t.Fatal(err)
	}
	signIn := func(password string) (string, string) {
		t.Helper()
		res, body := send(t, http.MethodPost, base+"/api/auth/login", "", `{"password":"`+password+`"}`)
		token, _ := body["token"].(string)
		role, _ := body["role"].(string)
		if res.StatusCode != http.StatusOK || token == "" {
			t.Fatalf("login with %q: %d %#v", password, res.StatusCode, body)
		}
		return token, role
	}
	downloader, role := signIn("magnet")
	viewer, _ := signIn("popcorn")
	if role != "downloader" {
		t.Fatalf("role = %q", role)
	}
	if _, ping := send(t, http.MethodGet, base+"/api/ping", downloader, ""); ping["role"] != "downloader" {
		t.Fatalf("ping for a downloader = %#v", ping)
	}
	refused := func(code int) bool { return code == http.StatusForbidden || code == http.StatusUnauthorized }

	// What a viewer may do, and finding and bringing in a video.
	allowed := []struct{ method, path, body string }{
		{http.MethodGet, "/api/videos", ""},
		{http.MethodGet, "/api/files?path=/Music", ""},
		{http.MethodGet, "/api/torrents", ""},
		{http.MethodGet, "/api/torrents/files?hash=abc", ""},
		{http.MethodPost, "/api/torrents/search", `{"query":"big buck bunny"}`},
		{http.MethodGet, "/api/torrents/search?id=1", ""},
		{http.MethodPost, "/api/torrents/stage", `{"url":"magnet:?xt=urn:btih:abc"}`},
		{http.MethodPost, "/api/torrents/begin", `{"hash":"abc","dir":"/Videos","files":[0]}`},
		{http.MethodPost, "/api/torrents/add", `{"url":"magnet:?xt=urn:btih:abc","dir":"/Videos"}`},
		{http.MethodPost, "/api/videos/convert?path=/Videos/a.mkv", ""},
		{http.MethodPost, "/api/videos/group/convert?title=Courage&season=1", ""},
	}
	for _, c := range allowed {
		if res, _ := send(t, c.method, base+c.path, downloader, c.body); refused(res.StatusCode) {
			t.Errorf("a downloader was refused %s %s: %d", c.method, c.path, res.StatusCode)
		}
	}
	// Those that a viewer may not are refused to a viewer still.
	for _, c := range allowed[2:] {
		if res, _ := send(t, c.method, base+c.path, viewer, c.body); res.StatusCode != http.StatusForbidden {
			t.Errorf("a viewer got %d for %s %s, want 403", res.StatusCode, c.method, c.path)
		}
	}
	// The download queue, the library and the device stay with an admin.
	kept := []struct{ method, path, body string }{
		{http.MethodPost, "/api/torrents/control", `{"hash":"abc","action":"remove"}`},
		{http.MethodPost, "/api/torrents/priority", `{"hash":"abc","direction":"up"}`},
		{http.MethodPost, "/api/videos/delete?path=/Videos/a.mp4", ""},
		{http.MethodPost, "/api/music/delete", `{"songs":["/Music/a.mp3"]}`},
		{http.MethodPost, "/api/music/rename", `{"songs":["/Music/a.mp3"],"title":"A"}`},
		{http.MethodPost, "/api/videos/pause?path=/Videos/a.mp4", ""},
		{http.MethodPost, "/api/files/delete", `{"path":"/Music/a.mp3"}`},
		{http.MethodPut, "/api/config", `{"deviceName":"Mine now"}`},
		{http.MethodGet, "/api/logs", ""},
		{http.MethodPost, "/api/restart", ""},
		{http.MethodGet, "/api/remote/guests", ""},
	}
	for _, c := range kept {
		if res, _ := send(t, c.method, base+c.path, downloader, c.body); res.StatusCode != http.StatusForbidden {
			t.Errorf("a downloader got %d for %s %s, want 403", res.StatusCode, c.method, c.path)
		}
	}

	// Through the relay a guest has the lesser of the password's reach and
	// what the owner made them.
	tunneled := remote.Tunneled(s.Handler())
	through := func(token, role, method, path string) int {
		t.Helper()
		req := httptest.NewRequest(method, path, nil)
		req.Header.Set("Authorization", "Bearer "+token)
		// The relay sends a downloader as a viewer with a mark beside it.
		if role == "downloader" {
			req.Header.Set("X-Livingroom-Remote-Role", "viewer")
			req.Header.Set("X-Livingroom-Remote-Downloader", "1")
		} else {
			req.Header.Set("X-Livingroom-Remote-Role", role)
		}
		rec := httptest.NewRecorder()
		tunneled.ServeHTTP(rec, req)
		return rec.Code
	}
	admin, _ := signIn("secret")
	if code := through(admin, "downloader", http.MethodGet, "/api/torrents"); refused(code) {
		t.Fatalf("a guest made a downloader could not see the downloads: %d", code)
	}
	if code := through(admin, "downloader", http.MethodGet, "/api/logs"); code != http.StatusForbidden {
		t.Fatalf("a guest made a downloader read the logs: %d, want 403", code)
	}
	if code := through(downloader, "viewer", http.MethodGet, "/api/torrents"); code != http.StatusForbidden {
		t.Fatalf("a guest made a viewer, with the downloader password: %d, want 403", code)
	}
	// On this network the mark is nobody's to send.
	local := httptest.NewRequest(http.MethodGet, "/api/torrents", nil)
	local.Header.Set("Authorization", "Bearer "+viewer)
	local.Header.Set("X-Livingroom-Remote-Role", "viewer")
	local.Header.Set("X-Livingroom-Remote-Downloader", "1")
	rec := httptest.NewRecorder()
	s.Handler().ServeHTTP(rec, local)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("a viewer at home who sent the relay's mark: %d, want 403", rec.Code)
	}

	// Each role needs a password of its own.
	for _, same := range []map[string]any{
		{"downloaderPassword": "secret"},
		{"downloaderPassword": "popcorn"},
	} {
		if err := s.Config.Merge(map[string]any{"auth": same}); err == nil {
			t.Fatalf("two roles were given one password: %v", same)
		}
	}
	// Taking the downloader password away ends what was signed in with it.
	if err := s.Config.Merge(map[string]any{"auth": map[string]any{"removeDownloaderPassword": true}}); err != nil {
		t.Fatal(err)
	}
	if res, _ := send(t, http.MethodGet, base+"/api/ping", downloader, ""); res.StatusCode != http.StatusUnauthorized {
		t.Fatalf("a removed password still signs in: %d", res.StatusCode)
	}
}

func TestRenamingTheDevice(t *testing.T) {
	s, base := testServer(t)
	if got := s.deviceName(); got != "Living Room" {
		t.Fatalf("a new device is called %q", got)
	}
	for _, bad := range []string{`""`, `"   "`, `42`, `"` + strings.Repeat("a", 41) + `"`} {
		if res, reply := send(t, http.MethodPut, base+"/api/config", "", `{"deviceName":`+bad+`}`); res.StatusCode != http.StatusBadRequest || reply["error"] == "" {
			t.Fatalf("the name %s: %d %v", bad, res.StatusCode, reply)
		}
	}
	res, reply := send(t, http.MethodPut, base+"/api/config", "", `{"deviceName":"  Kevin's   Den  "}`)
	if res.StatusCode != http.StatusOK || reply["deviceName"] != "Kevin's Den" {
		t.Fatalf("renaming: %d %v", res.StatusCode, reply)
	}
	if got := s.deviceName(); got != "Kevin's Den" {
		t.Fatalf("the relay would be told %q", got)
	}
}

func TestTheMachineFollowsTheName(t *testing.T) {
	s, base := testServer(t)
	var named []string
	s.NameMachine = func(_ context.Context, label string) error {
		named = append(named, label)
		return nil
	}
	if res, reply := send(t, http.MethodPut, base+"/api/config", "", `{"deviceName":"Someone's New Cloud"}`); res.StatusCode != http.StatusOK {
		t.Fatalf("renaming: %d %v", res.StatusCode, reply)
	}
	if len(named) != 1 || named[0] != "someones-new-cloud" {
		t.Fatalf("the machine was named %v", named)
	}

	// With remote access on, the name stays: a new one would not have been
	// checked with livingroom.cloud. No relay answers in tests, which is no
	// reason to stay off.
	if res, reply := send(t, http.MethodPost, base+"/api/remote", "", `{"enabled":true}`); res.StatusCode != http.StatusOK {
		t.Fatalf("turning remote access on: %d %v", res.StatusCode, reply)
	}
	res, reply := send(t, http.MethodPut, base+"/api/config", "", `{"deviceName":"Den"}`)
	if res.StatusCode != http.StatusConflict || reply["error"] == "" || s.deviceName() != "Someone's New Cloud" || len(named) != 1 {
		t.Fatalf("renaming with remote access on: %d %v, now %q", res.StatusCode, reply, s.deviceName())
	}
	// The same name again, with other settings, is no rename.
	if res, reply := send(t, http.MethodPut, base+"/api/config", "", `{"deviceName":"Someone's New Cloud"}`); res.StatusCode != http.StatusOK {
		t.Fatalf("saving the same name: %d %v", res.StatusCode, reply)
	}
}
