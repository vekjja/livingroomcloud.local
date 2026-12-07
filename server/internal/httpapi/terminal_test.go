package httpapi

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"

	"livingroom.cloud/server/internal/remote"
)

// terminalServer is a server with an admin and a viewer password, and a
// plain shell for its terminal.
func terminalServer(t *testing.T) (s *Server, base, admin, viewer string) {
	t.Helper()
	s, base = testServer(t)
	s.Terminals.Shell = "/bin/sh"
	t.Cleanup(s.Terminals.Close)
	admin, viewer = passwords(t, s, base)
	return s, base, admin, viewer
}

// passwords gives the server an admin and a viewer password, and signs in
// with each.
func passwords(t *testing.T, s *Server, base string) (admin, viewer string) {
	t.Helper()
	if err := s.Config.Merge(map[string]any{
		"auth": map[string]any{"enabled": true, "password": "secret", "viewerPassword": "popcorn"},
	}); err != nil {
		t.Fatal(err)
	}
	signIn := func(password string) string {
		t.Helper()
		_, body := send(t, http.MethodPost, base+"/api/auth/login", "", `{"password":"`+password+`"}`)
		token, _ := body["token"].(string)
		if token == "" {
			t.Fatalf("no token for %q", password)
		}
		return token
	}
	return signIn("secret"), signIn("popcorn")
}

// dial opens the terminal's WebSocket, as a browser showing the page at
// origin would. An empty origin is the dashboard's own.
func dial(t *testing.T, base, origin string) (*websocket.Conn, *http.Response, error) {
	t.Helper()
	if origin == "" {
		origin = base
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	conn, res, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(base, "http")+"/api/terminal", &websocket.DialOptions{
		HTTPHeader: http.Header{"Origin": {origin}},
	})
	if conn != nil {
		t.Cleanup(func() { conn.CloseNow() })
	}
	return conn, res, err
}

func tell(t *testing.T, conn *websocket.Conn, m terminalMessage) {
	t.Helper()
	body, _ := json.Marshal(m)
	if err := conn.Write(context.Background(), websocket.MessageText, body); err != nil {
		t.Fatal(err)
	}
}

// hear reads until a message of this type comes, and returns it with what
// the shell printed on the way.
func hear(t *testing.T, conn *websocket.Conn, kind string) (terminalMessage, string) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	var printed strings.Builder
	for {
		typ, body, err := conn.Read(ctx)
		if err != nil {
			t.Fatalf("waiting for %q: %v, after %q", kind, err, printed.String())
		}
		if typ == websocket.MessageBinary {
			printed.Write(body)
			continue
		}
		var m terminalMessage
		if err := json.Unmarshal(body, &m); err != nil {
			t.Fatal(err)
		}
		if m.Type == kind {
			return m, printed.String()
		}
	}
}

// printed reads until the shell has printed want.
func printed(t *testing.T, conn *websocket.Conn, want string) string {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	var seen strings.Builder
	for !strings.Contains(seen.String(), want) {
		typ, body, err := conn.Read(ctx)
		if err != nil {
			t.Fatalf("waiting for %q: %v, after %q", want, err, seen.String())
		}
		if typ == websocket.MessageBinary {
			seen.Write(body)
		}
	}
	return seen.String()
}

func typeIn(t *testing.T, conn *websocket.Conn, text string) {
	t.Helper()
	if err := conn.Write(context.Background(), websocket.MessageBinary, []byte(text)); err != nil {
		t.Fatal(err)
	}
}

func TestTerminalRunsAShellForAnAdmin(t *testing.T) {
	s, base, admin, _ := terminalServer(t)

	res, status := send(t, http.MethodGet, base+"/api/terminal", admin, "")
	if res.StatusCode != http.StatusOK || status["available"] != true {
		t.Fatalf("status: %d %#v", res.StatusCode, status)
	}

	conn, _, err := dial(t, base, "")
	if err != nil {
		t.Fatal(err)
	}
	tell(t, conn, terminalMessage{Type: "open", Token: admin, Cols: 90, Rows: 20})
	ready, _ := hear(t, conn, "ready")
	if ready.ID == "" || ready.Resumed || ready.Shell != "sh" || ready.Sudo == nil {
		t.Fatalf("ready: %+v", ready)
	}
	typeIn(t, conn, "echo sum-$((40+2)); stty size\n")
	printed(t, conn, "sum-42")
	printed(t, conn, "20 90")
	tell(t, conn, terminalMessage{Type: "resize", Cols: 100, Rows: 33})
	// The shell can undo a resize as it shows its prompt. It is put back
	// within this time: see terminal.Session.Resize.
	time.Sleep(150 * time.Millisecond)
	typeIn(t, conn, "stty size\n")
	printed(t, conn, "33 100")

	// The page is loaded again: the same shell, with what it printed.
	conn.CloseNow()
	typed := s.Terminals.Find(ready.ID)
	if typed == nil {
		t.Fatal("the shell did not outlive its connection")
	}
	again, _, err := dial(t, base, "")
	if err != nil {
		t.Fatal(err)
	}
	tell(t, again, terminalMessage{Type: "open", Token: admin, ID: ready.ID, Cols: 100, Rows: 33})
	back, _ := hear(t, again, "ready")
	if back.ID != ready.ID || !back.Resumed {
		t.Fatalf("came back to %+v", back)
	}
	printed(t, again, "sum-42")

	typeIn(t, again, "exit 7\n")
	exit, _ := hear(t, again, "exit")
	if exit.Code == nil || *exit.Code != 7 {
		t.Errorf("exit: %+v", exit)
	}
	if s.Terminals.Count() != 0 {
		t.Errorf("%d shells are left", s.Terminals.Count())
	}
}

func TestTerminalEndsWhenAsked(t *testing.T) {
	s, base, admin, _ := terminalServer(t)
	conn, _, err := dial(t, base, "")
	if err != nil {
		t.Fatal(err)
	}
	tell(t, conn, terminalMessage{Type: "open", Token: admin, Cols: 80, Rows: 24})
	hear(t, conn, "ready")
	tell(t, conn, terminalMessage{Type: "end"})
	hear(t, conn, "exit")
	if s.Terminals.Count() != 0 {
		t.Errorf("%d shells are left", s.Terminals.Count())
	}
}

// A shell is the whole device. These are the people who do not get one.
func TestTerminalTurnsAway(t *testing.T) {
	s, base, admin, viewer := terminalServer(t)
	refused := func(name, token string) {
		t.Helper()
		conn, _, err := dial(t, base, "")
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		tell(t, conn, terminalMessage{Type: "open", Token: token, Cols: 80, Rows: 24})
		if m, _ := hear(t, conn, "error"); m.Error != "unauthorized" {
			t.Errorf("%s: %+v", name, m)
		}
		if s.Terminals.Count() != 0 {
			t.Errorf("%s: a shell was started", name)
		}
	}
	refused("a viewer", viewer)
	refused("no token", "")
	refused("a made-up token", "0123456789abcdef")

	if res, _ := send(t, http.MethodGet, base+"/api/terminal", viewer, ""); res.StatusCode != http.StatusForbidden {
		t.Errorf("a viewer's status: %d", res.StatusCode)
	}
	if res, _ := send(t, http.MethodGet, base+"/api/terminal", "", ""); res.StatusCode != http.StatusUnauthorized {
		t.Errorf("status without a token: %d", res.StatusCode)
	}

	// Something other than "open" first, or nothing a shell understands.
	conn, _, err := dial(t, base, "")
	if err != nil {
		t.Fatal(err)
	}
	typeIn(t, conn, "id\n")
	hear(t, conn, "error")

	// Another website's page, in the browser of somebody who is signed in.
	for _, origin := range []string{"https://example.com", "http://livingroom.local.example.com", "null"} {
		if conn, res, err := dial(t, base, origin); err == nil || res == nil || res.StatusCode != http.StatusForbidden {
			t.Errorf("a page at %s got in: %v", origin, conn != nil)
		}
	}
	// The dashboard under development on this computer is let in.
	if _, _, err := dial(t, base, "http://localhost:3000"); err != nil {
		t.Errorf("a page on localhost: %v", err)
	}

	// Through the relay, from outside the network.
	tunneled := httptest.NewServer(remote.Tunneled(s.Handler()))
	defer tunneled.Close()
	res, status := send(t, http.MethodGet, tunneled.URL+"/api/terminal", admin, "")
	if res.StatusCode != http.StatusOK || status["available"] != false || status["reason"] != "remote" {
		t.Errorf("status through the relay: %d %#v", res.StatusCode, status)
	}
	if _, res, err := dial(t, tunneled.URL, ""); err == nil || res == nil || res.StatusCode != http.StatusForbidden {
		t.Errorf("a shell through the relay: %v", err)
	}

	// A changed password ends the sign-in, and a new shell needs a new one.
	if err := s.Config.Merge(map[string]any{"auth": map[string]any{"enabled": true, "password": "another"}}); err != nil {
		t.Fatal(err)
	}
	refused("a token from before the password changed", admin)
	if s.Terminals.Count() != 0 {
		t.Errorf("%d shells were started", s.Terminals.Count())
	}
}

// Without a password everyone on the network is an admin, and the owner
// chose that: the dashboard warns them and lets them go on. A website that
// has pointed a name of its own at the device is still not the dashboard.
func TestTerminalWithoutAPassword(t *testing.T) {
	s, base := testServer(t)
	s.Terminals.Shell = "/bin/sh"
	t.Cleanup(s.Terminals.Close)

	res, status := send(t, http.MethodGet, base+"/api/terminal", "", "")
	if res.StatusCode != http.StatusOK || status["available"] != true || status["password"] != false {
		t.Errorf("status: %d %#v", res.StatusCode, status)
	}
	conn, _, err := dial(t, base, "")
	if err != nil {
		t.Fatal(err)
	}
	tell(t, conn, terminalMessage{Type: "open", Cols: 80, Rows: 24})
	hear(t, conn, "ready")
	typeIn(t, conn, "echo open-$((1+2))\n")
	printed(t, conn, "open-3")

	// The same device, asked for by a name a website could own.
	named := func(host string) (*http.Response, map[string]any, error) {
		t.Helper()
		req, _ := http.NewRequest(http.MethodGet, base+"/api/terminal", nil)
		req.Host = host
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		var body map[string]any
		_ = json.NewDecoder(res.Body).Decode(&body)

		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		conn, _, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(base, "http")+"/api/terminal", &websocket.DialOptions{
			Host:       host,
			HTTPHeader: http.Header{"Origin": {"http://" + host}},
		})
		if conn != nil {
			conn.CloseNow()
		}
		return res, body, err
	}
	if _, status, err := named("rebound.example.com"); status["available"] != false || status["reason"] != "address" || err == nil {
		t.Errorf("by a website's name: %#v, shell refused: %v", status, err != nil)
	}
	if _, status, err := named("livingroom.local"); status["available"] != true || err != nil {
		t.Errorf("by its local name: %#v %v", status, err)
	}

	// Once a password is set, a shell that was opened without one ends at
	// the next check, and the name no longer matters: the sign-in does.
	if err := s.Config.Merge(map[string]any{"auth": map[string]any{"enabled": true, "password": "secret"}}); err != nil {
		t.Fatal(err)
	}
	late, _, err := dial(t, base, "")
	if err != nil {
		t.Fatal(err)
	}
	tell(t, late, terminalMessage{Type: "open", Cols: 80, Rows: 24})
	if m, _ := hear(t, late, "error"); m.Error != "unauthorized" {
		t.Errorf("without a token, after a password was set: %+v", m)
	}
	_, login := send(t, http.MethodPost, base+"/api/auth/login", "", `{"password":"secret"}`)
	token, _ := login["token"].(string)
	req, _ := http.NewRequest(http.MethodGet, base+"/api/terminal", nil)
	req.Host = "pi.example.com"
	req.Header.Set("Authorization", "Bearer "+token)
	answer, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer answer.Body.Close()
	var withPassword map[string]any
	_ = json.NewDecoder(answer.Body).Decode(&withPassword)
	if withPassword["available"] != true || withPassword["password"] != true {
		t.Errorf("with a password, by any name: %#v", withPassword)
	}
}

func TestLocalAddress(t *testing.T) {
	for host, want := range map[string]bool{
		"livingroom.local":             true,
		"livingroomcloud.local.":       true,
		"LivingRoom.Local:8080":        true,
		"192.168.1.20":                 true,
		"192.168.1.20:8080":            true,
		"[fe80::1]:8080":               true,
		"::1":                          true,
		"localhost:3000":               true,
		"raspberrypi":                  true,
		"pi.lan":                       true,
		"pi.home.arpa":                 true,
		"example.com":                  false,
		"livingroom.local.example.com": false,
		"192.168.1.20.example.com":     false,
		"local":                        true,
		"":                             false,
	} {
		if got := localAddress(host); got != want {
			t.Errorf("%q: %v, want %v", host, got, want)
		}
	}
}

// Hidden files are for an admin who asks. Nobody gets the server's own
// settings or the keys beside them.
func TestHiddenFilesAreForAnAdmin(t *testing.T) {
	s, base := testServer(t)
	disk, _ := onDisk(t, s)
	admin, viewer := passwords(t, s, base)
	for name, body := range map[string]string{
		".DS_Store":               "junk",
		"film.mkv":                "film",
		".ssh/id_ed25519":         "key",
		".livingroomcloud.config": "{}",
		"Shows/.nomedia":          "",
		"Shows/episode.mkv":       "e",
	} {
		full := filepath.Join(disk, name)
		if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(full, []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	names := func(token, query string) string {
		t.Helper()
		req, _ := http.NewRequest(http.MethodGet, base+"/api/files?path="+disk+query, nil)
		req.Header.Set("Authorization", "Bearer "+token)
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		var got listing
		if err := json.NewDecoder(res.Body).Decode(&got); err != nil {
			t.Fatal(err)
		}
		var out []string
		for _, file := range got.Files {
			out = append(out, file.Name)
		}
		return strings.Join(out, " ")
	}
	if got := names(admin, ""); got != "Shows film.mkv" {
		t.Errorf("an admin who did not ask sees %q", got)
	}
	if got := names(admin, "&hidden=1"); got != "Shows .DS_Store film.mkv" {
		t.Errorf("an admin who asked sees %q", got)
	}
	if got := names(viewer, "&hidden=1"); got != "Shows film.mkv" {
		t.Errorf("a viewer who asked sees %q", got)
	}
	status := func(token, name, query string) int {
		t.Helper()
		req, _ := http.NewRequest(http.MethodGet, base+"/api/stream?path="+filepath.Join(disk, name)+query, nil)
		req.Header.Set("Authorization", "Bearer "+token)
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		return res.StatusCode
	}
	for _, c := range []struct {
		who, token, name, query string
		want                    int
	}{
		{"an admin who asked", admin, ".DS_Store", "&hidden=1", http.StatusOK},
		{"an admin who did not", admin, ".DS_Store", "", http.StatusBadRequest},
		{"a viewer who asked", viewer, ".DS_Store", "&hidden=1", http.StatusBadRequest},
		{"an admin, for a key", admin, ".ssh/id_ed25519", "&hidden=1", http.StatusBadRequest},
		{"an admin, for the settings", admin, ".livingroomcloud.config", "&hidden=1", http.StatusBadRequest},
	} {
		if got := status(c.token, c.name, c.query); got != c.want {
			t.Errorf("%s opening %s: %d, want %d", c.who, c.name, got, c.want)
		}
	}

	// A file goes into a folder, and a viewer cannot make it.
	move := `{"path":"` + filepath.Join(disk, "film.mkv") + `","to":"` + filepath.Join(disk, "Shows") + `"}`
	if res, _ := send(t, http.MethodPost, base+"/api/files/move", viewer, move); res.StatusCode != http.StatusForbidden {
		t.Errorf("a viewer moved a file: %d", res.StatusCode)
	}
	if res, body := send(t, http.MethodPost, base+"/api/files/move", admin, move); res.StatusCode != http.StatusOK {
		t.Errorf("move: %d %#v", res.StatusCode, body)
	}
	if _, err := os.Stat(filepath.Join(disk, "Shows", "film.mkv")); err != nil {
		t.Errorf("the file did not arrive: %v", err)
	}
	back := `{"path":"` + filepath.Join(disk, "Shows", "film.mkv") + `","to":"` + filepath.Join(disk, ".ssh") + `"}`
	if res, body := send(t, http.MethodPost, base+"/api/files/move?hidden=1", admin, back); res.StatusCode != http.StatusBadRequest || body["error"] != "invalid_path" {
		t.Errorf("a file moved in beside the keys: %d %#v", res.StatusCode, body)
	}
}
