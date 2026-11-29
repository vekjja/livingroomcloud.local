package httpapi

import (
	"context"
	"encoding/binary"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"

	"livingroom.cloud/server/internal/fsys"
)

func testServer(t *testing.T) (*Server, string) {
	t.Helper()
	dir := t.TempDir()
	s, err := New(Layout{
		Data: filepath.Join(dir, "data"),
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
	})
	if err != nil {
		t.Fatal(err)
	}
	ts := httptest.NewServer(s.Handler())
	t.Cleanup(ts.Close)
	return s, ts.URL
}

func TestLoginInfoAndFiles(t *testing.T) {
	s, base := testServer(t)
	res, err := http.Post(base+"/api/auth/login", "application/json", strings.NewReader(`{"username":"","password":""}`))
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		t.Fatalf("login status %d", res.StatusCode)
	}
	var login map[string]any
	if err := json.NewDecoder(res.Body).Decode(&login); err != nil {
		t.Fatal(err)
	}
	if login["token"] != "" {
		t.Fatalf("token = %#v", login["token"])
	}

	info, err := http.Get(base + "/api/info")
	if err != nil {
		t.Fatal(err)
	}
	defer info.Body.Close()
	var snap map[string]any
	if err := json.NewDecoder(info.Body).Decode(&snap); err != nil {
		t.Fatal(err)
	}
	if snap["fw_version"] != "0.1.0" || snap["app_version"] != "0.1.0" || snap["sd_total"] == nil {
		t.Fatalf("info = %#v", snap)
	}

	wav := toneWAV()
	if err := os.WriteFile(filepath.Join(s.Files.Libraries[0].Path, "tone.wav"), wav, 0o644); err != nil {
		t.Fatal(err)
	}
	list, err := http.Get(base + "/api/files?fs=sd&path=/Music")
	if err != nil {
		t.Fatal(err)
	}
	defer list.Body.Close()
	var listing struct {
		Files []struct {
			Name string `json:"name"`
			Path string `json:"path"`
			Size int64  `json:"size"`
		} `json:"files"`
	}
	if err := json.NewDecoder(list.Body).Decode(&listing); err != nil {
		t.Fatal(err)
	}
	if len(listing.Files) != 1 || listing.Files[0].Name != "tone.wav" {
		t.Fatalf("files = %#v", listing.Files)
	}

	req, _ := http.NewRequest(http.MethodGet, base+"/sd/Music/tone.wav", nil)
	req.Header.Set("Range", "bytes=0-15")
	ranged, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer ranged.Body.Close()
	if ranged.StatusCode != http.StatusPartialContent {
		t.Fatalf("range status %d", ranged.StatusCode)
	}
	body, _ := io.ReadAll(ranged.Body)
	if len(body) != 16 {
		t.Fatalf("range len %d", len(body))
	}

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	conn, _, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(base, "http")+"/ws/control", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close(websocket.StatusNormalClosure, "")
	if err := conn.Write(ctx, websocket.MessageText, []byte(`{"cmd":"list_files","fs":"sd","path":"/music"}`)); err != nil {
		t.Fatal(err)
	}
	var reply struct {
		Cmd   string `json:"cmd"`
		OK    bool   `json:"ok"`
		Files []struct {
			Name string `json:"name"`
		} `json:"files"`
	}
	if err := readJSON(ctx, conn, &reply); err != nil {
		t.Fatal(err)
	}
	if reply.Cmd != "list_files" || !reply.OK || len(reply.Files) != 1 {
		t.Fatalf("list reply %#v", reply)
	}

	mediaConn, _, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(base, "http")+"/ws/media", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer mediaConn.Close(websocket.StatusNormalClosure, "")
	start := `{"cmd":"media_start","fs":"sd","path":"/music/tone.wav","mime":"audio/wav","chunkSize":64}`
	if err := mediaConn.Write(ctx, websocket.MessageText, []byte(start)); err != nil {
		t.Fatal(err)
	}
	var started struct {
		Type       string `json:"type"`
		OK         bool   `json:"ok"`
		Size       int64  `json:"size"`
		DurationMs int64  `json:"durationMs"`
	}
	if err := readJSON(ctx, mediaConn, &started); err != nil {
		t.Fatal(err)
	}
	if started.Type != "media_start" || !started.OK || started.Size != int64(len(wav)) || started.DurationMs != 100 {
		t.Fatalf("start %#v", started)
	}
	if err := mediaConn.Write(ctx, websocket.MessageText, []byte(`{"cmd":"media_read","offset":44,"maxBytes":8}`)); err != nil {
		t.Fatal(err)
	}
	var chunk struct {
		Type string `json:"type"`
		Len  int    `json:"len"`
	}
	if err := readJSON(ctx, mediaConn, &chunk); err != nil {
		t.Fatal(err)
	}
	if chunk.Type != "media_chunk" || chunk.Len != 8 {
		t.Fatalf("chunk %#v", chunk)
	}
	kind, payload, err := mediaConn.Read(ctx)
	if err != nil || kind != websocket.MessageBinary || len(payload) != 8 {
		t.Fatalf("binary kind %v len %d err %v", kind, len(payload), err)
	}
}

func TestAuthRejectsMissingToken(t *testing.T) {
	s, base := testServer(t)
	if err := s.Config.Merge(map[string]any{
		"auth": map[string]any{"enabled": true, "username": "admin", "password": "secret"},
	}); err != nil {
		t.Fatal(err)
	}
	res, err := http.Get(base + "/api/info")
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != http.StatusUnauthorized {
		t.Fatalf("status %d", res.StatusCode)
	}
	login, err := http.Post(base+"/api/auth/login", "application/json", strings.NewReader(`{"username":"admin","password":"secret"}`))
	if err != nil {
		t.Fatal(err)
	}
	defer login.Body.Close()
	var body struct {
		Token string `json:"token"`
	}
	if err := json.NewDecoder(login.Body).Decode(&body); err != nil || body.Token == "" {
		t.Fatalf("login %#v %v", body, err)
	}
	req, _ := http.NewRequest(http.MethodGet, base+"/api/info", nil)
	req.Header.Set("Authorization", "Bearer "+body.Token)
	ok, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	ok.Body.Close()
	if ok.StatusCode != http.StatusOK {
		t.Fatalf("authed status %d", ok.StatusCode)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	conn, _, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(base, "http")+"/ws/control", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close(websocket.StatusNormalClosure, "")
	_, _, err = conn.Read(ctx)
	if websocket.CloseStatus(err) != websocket.StatusPolicyViolation {
		t.Fatalf("close = %v", err)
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

func readJSON(ctx context.Context, conn *websocket.Conn, dest any) error {
	_, data, err := conn.Read(ctx)
	if err != nil {
		return err
	}
	return json.Unmarshal(data, dest)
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
