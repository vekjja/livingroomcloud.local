package httpapi

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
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
	// The terminal is off until somebody turns it on.
	if err := s.Config.SetTerminalEnabled(true); err != nil {
		t.Fatal(err)
	}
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
	// The two answers may come in one message. Waiting for the first and
	// then for the second would miss a second that came along with it.
	if seen := printed(t, conn, "20 90"); !strings.Contains(seen, "sum-42") {
		t.Fatalf("the shell printed %q, without the sum", seen)
	}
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

// A device has no terminal until an admin turns it on, at home.
func TestTheTerminalIsOffUntilItIsTurnedOn(t *testing.T) {
	s, base := testServer(t)
	s.Terminals.Shell = "/bin/sh"
	t.Cleanup(s.Terminals.Close)
	admin, viewer := passwords(t, s, base)
	tunneled := httptest.NewServer(remote.Tunneled(s.Handler()))
	defer tunneled.Close()

	status := func() map[string]any {
		t.Helper()
		_, body := send(t, http.MethodGet, base+"/api/terminal", admin, "")
		return body
	}
	if got := status(); got["enabled"] != false || got["available"] != false {
		t.Fatalf("a new device says %#v", got)
	}
	if _, res, err := dial(t, base, ""); err == nil || res == nil || res.StatusCode != http.StatusForbidden {
		t.Fatalf("a terminal that is off was opened: %v", err)
	}

	turn := func(at, token, body string, change func(*http.Request)) int {
		t.Helper()
		req, _ := http.NewRequest(http.MethodPut, at+"/api/terminal/enabled", strings.NewReader(body))
		if token != "" {
			req.Header.Set("Authorization", "Bearer "+token)
		}
		if change != nil {
			change(req)
		}
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		return res.StatusCode
	}

	// Not by a viewer, not from another website, not from away, and not by
	// saving the other settings.
	if code := turn(base, viewer, `{"enabled":true}`, nil); code != http.StatusForbidden {
		t.Errorf("a viewer: %d", code)
	}
	if code := turn(base, admin, `{"enabled":true}`, func(r *http.Request) { r.Header.Set("Origin", "https://example.com") }); code != http.StatusForbidden {
		t.Errorf("another site: %d", code)
	}
	if code := turn(tunneled.URL, admin, `{"enabled":true}`, nil); code != http.StatusForbidden {
		t.Errorf("through livingroom.cloud: %d", code)
	}
	if res, _ := send(t, http.MethodPut, base+"/api/config", admin, `{"auth":{"terminalEnabled":true}}`); res.StatusCode != http.StatusOK {
		t.Errorf("saving settings: %d", res.StatusCode)
	}
	if code := turn(base, admin, `{}`, nil); code != http.StatusBadRequest {
		t.Errorf("saying neither: %d", code)
	}
	if s.Config.TerminalEnabled() {
		t.Fatal("the terminal was turned on by one who may not")
	}

	// By an admin at home.
	if code := turn(base, admin, `{"enabled":true}`, nil); code != http.StatusOK {
		t.Fatalf("an admin at home: %d", code)
	}
	if got := status(); got["enabled"] != true || got["available"] != true {
		t.Fatalf("turned on, it says %#v", got)
	}
	_, settings := send(t, http.MethodGet, base+"/api/config", admin, "")
	if auth, _ := settings["auth"].(map[string]any); auth["terminalEnabled"] != true {
		t.Errorf("the settings say %#v", settings["auth"])
	}
	conn, _, err := dial(t, base, "")
	if err != nil {
		t.Fatal(err)
	}
	tell(t, conn, terminalMessage{Type: "open", Token: admin, Cols: 80, Rows: 24})
	hear(t, conn, "ready")
	typeIn(t, conn, "echo on-$((1+2))\n")
	printed(t, conn, "on-3")

	// Off is for an admin anywhere, and takes the open shells with it.
	if code := turn(tunneled.URL, admin, `{"enabled":false}`, nil); code != http.StatusOK {
		t.Fatalf("turning it off from away: %d", code)
	}
	hear(t, conn, "exit")
	if s.Terminals.Count() != 0 || s.Config.TerminalEnabled() {
		t.Errorf("turned off, %d shells are left and enabled=%v", s.Terminals.Count(), s.Config.TerminalEnabled())
	}
	if _, res, err := dial(t, base, ""); err == nil || res == nil || res.StatusCode != http.StatusForbidden {
		t.Errorf("turned off, a terminal was opened: %v", err)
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

// open says hello to a new connection and returns what comes back: "ready",
// or the error.
func open(t *testing.T, base string, hello terminalMessage, header http.Header) (*websocket.Conn, terminalMessage) {
	t.Helper()
	if header == nil {
		header = http.Header{}
	}
	header.Set("Origin", base)
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	conn, _, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(base, "http")+"/api/terminal", &websocket.DialOptions{HTTPHeader: header})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.CloseNow() })
	hello.Type, hello.Cols, hello.Rows = "open", 80, 24
	tell(t, conn, hello)
	for {
		typ, body, err := conn.Read(ctx)
		if err != nil {
			t.Fatal(err)
		}
		var m terminalMessage
		if typ == websocket.MessageText && json.Unmarshal(body, &m) == nil && (m.Type == "ready" || m.Type == "error") {
			return conn, m
		}
	}
}

// closes waits for the server to hang up.
func closes(t *testing.T, conn *websocket.Conn) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	for {
		if _, _, err := conn.Read(ctx); err != nil {
			if ctx.Err() != nil {
				t.Error("the terminal stayed open")
			}
			return
		}
	}
}

func TestTheTerminalsOwnPassword(t *testing.T) {
	s, base, admin, viewer := terminalServer(t)
	s.terminalCheck = 50 * time.Millisecond
	tunneled := httptest.NewServer(remote.Tunneled(s.Handler()))
	t.Cleanup(tunneled.Close)
	put := func(where, token, body string) (int, map[string]any) {
		t.Helper()
		res, got := send(t, http.MethodPut, where+"/api/terminal/password", token, body)
		return res.StatusCode, got
	}
	status := func(where string) map[string]any {
		t.Helper()
		_, got := send(t, http.MethodGet, where+"/api/terminal", admin, "")
		return got
	}

	// A shell opened while there is no password.
	early, ready := open(t, base, terminalMessage{Token: admin}, nil)
	if ready.Type != "ready" {
		t.Fatalf("with no terminal password: %+v", ready)
	}

	// Who cannot set one.
	for name, got := range map[string]int{
		"a viewer":            first(put(base, viewer, `{"password":"open sesame"}`)),
		"nobody":              first(put(base, "", `{"password":"open sesame"}`)),
		"an admin, from away": first(put(tunneled.URL, admin, `{"password":"open sesame"}`)),
		"a short one":         first(put(base, admin, `{"password":"sesame"}`)),
	} {
		if got < 400 {
			t.Errorf("%s set the terminal's password: %d", name, got)
		}
	}
	if status(base)["locked"] != false {
		t.Fatal("it was set all the same")
	}

	if code, body := put(base, admin, `{"password":"open sesame"}`); code != http.StatusOK || body["locked"] != true {
		t.Fatalf("set: %d %#v", code, body)
	}
	if got := status(base); got["locked"] != true || got["available"] != true {
		t.Fatalf("status: %#v", got)
	}
	// The shell from before ends.
	closes(t, early)
	// The settings neither show it nor change it.
	_, cfg := send(t, http.MethodPut, base+"/api/config", admin, `{"auth":{"terminalPasswordHash":""}}`)
	if text, _ := json.Marshal(cfg); strings.Contains(string(text), "terminalPassword") || strings.Contains(string(text), "pbkdf2") {
		t.Errorf("the settings show it: %s", text)
	}

	// It is asked for, here and from away.
	for _, where := range []string{base, tunneled.URL} {
		if got := status(where); got["available"] != true || got["locked"] != true || got["remote"] != (where != base) {
			t.Errorf("status at %s: %#v", where, got)
		}
		for name, hello := range map[string]terminalMessage{
			"none":         {Token: admin},
			"a wrong one":  {Token: admin, Password: "open barley"},
			"a wrong pass": {Token: admin, Pass: "0123456789abcdef"},
		} {
			if _, m := open(t, where, hello, nil); m.Error != "password" {
				t.Errorf("with %s: %+v", name, m)
			}
		}
		// The right one is no use to somebody who is not an admin.
		if _, m := open(t, where, terminalMessage{Token: viewer, Password: "open sesame"}, nil); m.Error != "unauthorized" {
			t.Errorf("a viewer with the password: %+v", m)
		}
	}
	guest := http.Header{"X-Livingroom-Remote-Role": {"viewer"}}
	if _, m := open(t, tunneled.URL, terminalMessage{Token: admin, Password: "open sesame"}, guest); m.Error != "unauthorized" {
		t.Errorf("a guest on the couch, with every password: %+v", m)
	}
	// Away from home only this device's own page gets one.
	for _, origin := range []string{"http://localhost:3000", "https://other.device.livingroom.cloud"} {
		if _, res, err := dial(t, tunneled.URL, origin); err == nil || res == nil || res.StatusCode != http.StatusForbidden {
			t.Errorf("a page at %s got in through the relay", origin)
		}
	}

	away, m := open(t, tunneled.URL, terminalMessage{Token: admin, Password: "open sesame"}, nil)
	if m.Type != "ready" || m.Pass == "" {
		t.Fatalf("from away with the password: %+v", m)
	}
	typeIn(t, away, "echo away-$((40+2))\n")
	printed(t, away, "away-42")
	// It is not asked for again by a page that lost its connection.
	away.CloseNow()
	away, back := open(t, tunneled.URL, terminalMessage{Token: admin, Pass: m.Pass, ID: m.ID}, nil)
	if back.Type != "ready" || !back.Resumed {
		t.Fatalf("back with the pass: %+v", back)
	}

	// With remote access on, changing it takes the one there is, at home. The
	// old one's pass ends.
	if err := s.Remote.SetEnabled(true); err != nil {
		t.Fatal(err)
	}
	if code, _ := put(tunneled.URL, admin, `{"current":"open sesame","password":"another one"}`); code != http.StatusForbidden {
		t.Errorf("changed from away: %d", code)
	}
	if code, _ := put(base, admin, `{"current":"open barley","password":"another one"}`); code != http.StatusForbidden {
		t.Errorf("changed with a wrong one: %d", code)
	}
	if code, _ := put(base, admin, `{"password":""}`); code != http.StatusForbidden {
		t.Errorf("removed without it: %d", code)
	}
	if code, body := put(base, admin, `{"current":"open sesame","password":"another one"}`); code != http.StatusOK {
		t.Fatalf("change: %d %#v", code, body)
	}
	closes(t, away)
	if _, m := open(t, tunneled.URL, terminalMessage{Token: admin, Pass: m.Pass}, nil); m.Error != "password" {
		t.Errorf("the old password's pass: %+v", m)
	}

	// Without one the terminal stays at home again, also the one that is open.
	away, m = open(t, tunneled.URL, terminalMessage{Token: admin, Password: "another one"}, nil)
	if m.Type != "ready" {
		t.Fatalf("with the new one: %+v", m)
	}
	if code, body := put(base, admin, `{"current":"another one","password":""}`); code != http.StatusOK || body["locked"] != false {
		t.Fatalf("remove: %d %#v", code, body)
	}
	closes(t, away)
	if got := status(tunneled.URL); got["available"] != false || got["reason"] != "remote" {
		t.Errorf("from away without a password: %#v", got)
	}
	if _, m := open(t, base, terminalMessage{Token: admin}, nil); m.Type != "ready" {
		t.Errorf("at home without a password: %+v", m)
	}
}

func first(code int, _ map[string]any) int { return code }

// Somebody outside who keeps guessing is stopped, whatever address each
// guess comes from, and does not stop the people at home.
func TestGuessingTheTerminalsPassword(t *testing.T) {
	s, base, admin, _ := terminalServer(t)
	tunneled := httptest.NewServer(remote.Tunneled(s.Handler()))
	t.Cleanup(tunneled.Close)
	if res, _ := send(t, http.MethodPut, base+"/api/terminal/password", admin, `{"password":"open sesame"}`); res.StatusCode != http.StatusOK {
		t.Fatal(res.Status)
	}
	var last terminalMessage
	for _, address := range []string{"198.51.100.1", "198.51.100.2", "198.51.100.3", "198.51.100.4", "198.51.100.5"} {
		_, last = open(t, tunneled.URL, terminalMessage{Token: admin, Password: "guess"}, http.Header{"X-Forwarded-For": {address}})
	}
	if last.Error != "locked" || last.Wait < 1 {
		t.Fatalf("the fifth guess: %+v", last)
	}
	// Signing in again does not wipe the slate.
	send(t, http.MethodPost, tunneled.URL+"/api/auth/login", "", `{"password":"secret"}`)
	if _, m := open(t, tunneled.URL, terminalMessage{Token: admin, Password: "open sesame"}, http.Header{"X-Forwarded-For": {"198.51.100.9"}}); m.Error != "locked" {
		t.Errorf("the right one, during the wait: %+v", m)
	}
	if _, m := open(t, base, terminalMessage{Token: admin, Password: "open sesame"}, nil); m.Type != "ready" {
		t.Errorf("at home meanwhile: %+v", m)
	}
}

// The shell reads files whose names start with a dot. Away from home they
// take the password the terminal takes, or they would be a way around it.
func TestHiddenFilesAwayFromHomeTakeTheTerminalsPassword(t *testing.T) {
	s, base, admin, viewer := terminalServer(t)
	disk, _ := onDisk(t, s)
	tunneled := httptest.NewServer(remote.Tunneled(s.Handler()))
	t.Cleanup(tunneled.Close)
	rc := filepath.Join(disk, ".bashrc")
	if err := os.WriteFile(rc, []byte("mine"), 0o644); err != nil {
		t.Fatal(err)
	}
	ask := func(method, url, token, pass, body string) (int, map[string]any) {
		t.Helper()
		req, _ := http.NewRequest(method, url, strings.NewReader(body))
		req.Header.Set("Authorization", "Bearer "+token)
		if pass != "" {
			req.Header.Set("X-Terminal-Pass", pass)
		}
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		var got map[string]any
		_ = json.NewDecoder(res.Body).Decode(&got)
		return res.StatusCode, got
	}
	// list is how many files are shown, and why hidden ones are not.
	list := func(where, token, pass string) (int, any) {
		t.Helper()
		_, got := ask(http.MethodGet, where+"/api/files?hidden=1&path="+disk, token, pass, "")
		files, _ := got["files"].([]any)
		return len(files), got["hiddenBar"]
	}
	// reach is every other way to one, none of which may work.
	reach := func(name, token, pass string) {
		t.Helper()
		at := tunneled.URL
		for what, code := range map[string]int{
			"read":    first(ask(http.MethodGet, at+"/api/stream?hidden=1&path="+rc, token, pass, "")),
			"replace": first(ask(http.MethodPut, at+"/api/files/upload?hidden=1&name=.bashrc&path="+disk, token, pass, "theirs")),
			"delete":  first(ask(http.MethodPost, at+"/api/files/delete?hidden=1", token, pass, `{"path":"`+rc+`"}`)),
			"rename":  first(ask(http.MethodPost, at+"/api/files/rename?hidden=1", token, pass, `{"path":"`+rc+`","name":"x"}`)),
			"move":    first(ask(http.MethodPost, at+"/api/files/move?hidden=1", token, pass, `{"path":"`+rc+`","to":"`+disk+`"}`)),
			"mkdir":   first(ask(http.MethodPost, at+"/api/files/mkdir?hidden=1", token, pass, `{"path":"`+disk+`","name":".config"}`)),
		} {
			if code < 400 {
				t.Errorf("%s: could %s a hidden file: %d", name, what, code)
			}
		}
		if body, err := os.ReadFile(rc); err != nil || string(body) != "mine" {
			t.Fatalf("%s: the file is %q %v", name, body, err)
		}
	}

	// With no terminal password they stay at home.
	if n, bar := list(base, admin, ""); n != 1 || bar != nil {
		t.Errorf("at home: %d %v", n, bar)
	}
	if n, bar := list(tunneled.URL, admin, ""); n != 0 || bar != "home" {
		t.Errorf("away, with no password set: %d %v", n, bar)
	}
	reach("no password set", admin, "")
	if code, _ := ask(http.MethodPost, tunneled.URL+"/api/terminal/unlock", admin, "", `{"password":"open sesame"}`); code != http.StatusConflict {
		t.Errorf("unlocked with none set: %d", code)
	}

	if code, _ := ask(http.MethodPut, base+"/api/terminal/password", admin, "", `{"password":"open sesame"}`); code != http.StatusOK {
		t.Fatal(code)
	}
	if n, bar := list(base, admin, ""); n != 1 || bar != nil {
		t.Errorf("at home, with one set: %d %v", n, bar)
	}
	for name, pass := range map[string]string{"no pass": "", "a made-up pass": "0123456789abcdef"} {
		if n, bar := list(tunneled.URL, admin, pass); n != 0 || bar != "password" {
			t.Errorf("%s: %d %v", name, n, bar)
		}
		reach(name, admin, pass)
	}
	if code, got := ask(http.MethodPost, tunneled.URL+"/api/terminal/unlock", admin, "", `{"password":"open barley"}`); code != http.StatusForbidden || got["pass"] != nil {
		t.Errorf("a wrong password: %d %v", code, got)
	}
	if code, _ := ask(http.MethodPost, tunneled.URL+"/api/terminal/unlock", viewer, "", `{"password":"open sesame"}`); code != http.StatusForbidden {
		t.Errorf("a viewer with the password: %d", code)
	}

	_, got := ask(http.MethodPost, tunneled.URL+"/api/terminal/unlock", admin, "", `{"password":"open sesame"}`)
	pass, _ := got["pass"].(string)
	if pass == "" {
		t.Fatalf("unlock: %v", got)
	}
	if n, bar := list(tunneled.URL, admin, pass); n != 1 || bar != nil {
		t.Errorf("with the password: %d %v", n, bar)
	}
	// A link carries it in its address.
	if code, _ := ask(http.MethodGet, tunneled.URL+"/api/stream?hidden=1&pass="+pass+"&path="+rc, admin, "", ""); code != http.StatusOK {
		t.Errorf("a link with the pass: %d", code)
	}
	// It is the password that makes the difference, not who has the pass.
	if n, bar := list(tunneled.URL, viewer, pass); n != 0 || bar != "role" {
		t.Errorf("a viewer with the pass: %d %v", n, bar)
	}
	reach("a viewer with the pass", viewer, pass)

	// Another password ends it.
	if code, _ := ask(http.MethodPut, base+"/api/terminal/password", admin, "", `{"current":"open sesame","password":"another one"}`); code != http.StatusOK {
		t.Fatal(code)
	}
	reach("the old password's pass", admin, pass)
}

func TestThePassStaysOutOfTheLog(t *testing.T) {
	u, _ := url.Parse("/api/stream?hidden=1&pass=abc123&path=%2Fx")
	if got := logQuery(u); strings.Contains(got, "abc123") {
		t.Errorf("logged %q", got)
	}
}

// On a device without a sign-in, a website that has pointed a name of its own
// at it must not choose the terminal's password, and neither must a page on
// another site.
func TestOnlyTheDashboardSetsTheTerminalsPassword(t *testing.T) {
	s, base := testServer(t)
	for name, change := range map[string]func(*http.Request){
		"a name of its own": func(r *http.Request) {
			r.Host = "rebound.example.com"
			r.Header.Set("Origin", "http://rebound.example.com")
		},
		"another site": func(r *http.Request) { r.Header.Set("Origin", "https://example.com") },
	} {
		req, _ := http.NewRequest(http.MethodPut, base+"/api/terminal/password", strings.NewReader(`{"password":"open sesame"}`))
		change(req)
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		if res.StatusCode != http.StatusForbidden || s.TerminalGate.Closed() {
			t.Errorf("%s: %d", name, res.StatusCode)
		}
	}
	if res, _ := send(t, http.MethodPut, base+"/api/terminal/password", "", `{"password":"open sesame"}`); res.StatusCode != http.StatusOK {
		t.Errorf("the dashboard: %d", res.StatusCode)
	}
}

// At home, with remote access off, a forgotten password is replaced or
// removed without it.
func TestAForgottenTerminalPassword(t *testing.T) {
	s, base, admin, viewer := terminalServer(t)
	tunneled := httptest.NewServer(remote.Tunneled(s.Handler()))
	t.Cleanup(tunneled.Close)
	put := func(where, token, body string) int {
		t.Helper()
		res, _ := send(t, http.MethodPut, where+"/api/terminal/password", token, body)
		return res.StatusCode
	}
	kept := func() any {
		t.Helper()
		_, got := send(t, http.MethodGet, base+"/api/terminal", admin, "")
		return got["kept"]
	}
	if code := put(base, admin, `{"password":"open sesame"}`); code != http.StatusOK || kept() != false {
		t.Fatalf("set: %d, kept %v", code, kept())
	}
	if code := put(tunneled.URL, admin, `{"password":"another one"}`); code != http.StatusForbidden {
		t.Errorf("replaced from away: %d", code)
	}
	if code := put(base, viewer, `{"password":"another one"}`); code != http.StatusForbidden {
		t.Errorf("replaced by a viewer: %d", code)
	}
	if code := put(base, admin, `{"password":"another one"}`); code != http.StatusOK {
		t.Errorf("replaced at home: %d", code)
	}
	if _, m := open(t, base, terminalMessage{Token: admin, Password: "another one"}, nil); m.Type != "ready" {
		t.Errorf("with the new one: %+v", m)
	}

	// With remote access on it takes the one there is.
	if err := s.Remote.SetEnabled(true); err != nil {
		t.Fatal(err)
	}
	if kept() != true {
		t.Error("the dashboard is not told that it takes the current one")
	}
	for _, body := range []string{`{"password":"a third one"}`, `{"password":""}`, `{"current":"open sesame","password":""}`} {
		if code := put(base, admin, body); code != http.StatusForbidden {
			t.Errorf("%s with remote access on: %d", body, code)
		}
	}
	if err := s.Remote.SetEnabled(false); err != nil {
		t.Fatal(err)
	}
	if code := put(base, admin, `{"password":""}`); code != http.StatusOK || s.TerminalGate.Closed() {
		t.Errorf("removed at home: %d", code)
	}
}

// Without a password everyone on the network is an admin, and the owner
// chose that: the dashboard warns them and lets them go on. A website that
// has pointed a name of its own at the device is still not the dashboard.
func TestTerminalWithoutAPassword(t *testing.T) {
	s, base := testServer(t)
	s.Terminals.Shell = "/bin/sh"
	t.Cleanup(s.Terminals.Close)
	if err := s.Config.SetTerminalEnabled(true); err != nil {
		t.Fatal(err)
	}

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
