package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/user"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/coder/websocket"

	"livingroom.cloud/server/internal/auth"
	"livingroom.cloud/server/internal/remote"
	"livingroom.cloud/server/internal/terminal"
)

// The terminal is a shell on the device, in the dashboard. It is the one
// thing here that can do anything the device's user can, so more is asked
// before it opens than of anything else:
//
//   - It is off until somebody turns it on, at home: see terminalOn.
//   - Only an admin gets it.
//   - It can have a password of its own, which is asked for each time.
//   - Through the relay it is only offered when it has one. The same password
//     is what hidden files take there: see hiddenBar. Whoever gets
//     into the owner's account at livingroom.cloud does not get a shell with
//     that alone. Only somebody on the device's own network can set, change
//     or remove the password, or they would choose one and walk in. While
//     remote access is on that also takes the password there is now.
//   - The page that asks must be the dashboard itself. A WebSocket is not
//     held back by the rules that keep other websites from reading this
//     one, so the origin is checked here, and the token travels in the
//     first message, not in the address, where it would end up in logs.
//   - On a device without a password, everyone on the network is an admin,
//     and the owner has chosen that. The dashboard says so before it opens
//     a terminal, and lets them go on. There is then no sign-in to tell the
//     dashboard from a website that has pointed a name of its own at this
//     device, so the terminal only answers at an address such a website
//     cannot have: see localAddress.
//
// The shell runs as the user the server runs as, and sudo works in it with
// that user's password, as it does over SSH. A device set up before that was
// allowed starts the service with NoNewPrivileges, which keeps sudo from
// running: canSudo tells the dashboard, and it says so.

// How long a new connection has to say who it is.
const terminalHello = 10 * time.Second

// How often a connection is checked: that the other end is still there, and
// that its sign-in still holds.
const terminalCheck = 30 * time.Second

// terminalBar is why the terminal is not offered for this request: "remote"
// through the relay while the terminal has no password, or "address" on a
// device without a password that was reached by a name that is not a local
// one. Empty is no reason.
func (s *Server) terminalBar(r *http.Request) string {
	if remote.Via(r) {
		if !s.TerminalGate.Closed() {
			return "remote"
		}
		return ""
	}
	if !s.Auth.Enabled() && !localAddress(r.Host) {
		return "address"
	}
	return ""
}

// terminalOn is whether the device has a terminal at all. It has none until
// an admin turns it on under Settings › Security.
func (s *Server) terminalOn() bool {
	return s.Config != nil && s.Config.TerminalEnabled()
}

// localSuffixes are the ends of names that only a home network gives out.
var localSuffixes = []string{".local", ".lan", ".home", ".home.arpa", ".internal", ".localdomain"}

// localAddress reports whether host, as a request named this device, is an
// address only somebody on its network can have used: a number, a name
// without a dot, or a name that only a home network gives out.
//
// A website can point a name of its own at this device's number, and a
// browser on the network will then let its page talk to the device as if to
// that website. Such a name is none of these.
func localAddress(host string) bool {
	if name, _, err := net.SplitHostPort(host); err == nil {
		host = name
	}
	host = strings.ToLower(strings.TrimSuffix(strings.Trim(host, "[]"), "."))
	if host == "" {
		return false
	}
	if net.ParseIP(host) != nil || !strings.Contains(host, ".") {
		return true
	}
	for _, suffix := range localSuffixes {
		if strings.HasSuffix(host, suffix) {
			return true
		}
	}
	return false
}

// terminal answers a plain request with whether the terminal can be opened,
// and takes a WebSocket as one.
func (s *Server) terminal(w http.ResponseWriter, r *http.Request) {
	if !strings.EqualFold(r.Header.Get("Upgrade"), "websocket") {
		s.admin(func(w http.ResponseWriter, r *http.Request) {
			bar, on := s.terminalBar(r), s.terminalOn()
			// Without a password the dashboard asks before it goes on. A
			// terminal that is locked has a password of its own.
			writeJSON(w, http.StatusOK, map[string]any{
				"enabled": on, "available": on && bar == "", "reason": bar, "password": s.Auth.Enabled(),
				"locked": s.TerminalGate.Closed(), "remote": remote.Via(r), "kept": s.terminalPasswordKept(),
			})
		})(w, r)
		return
	}
	if !s.terminalOn() {
		slog.Warn("⌨️ terminal refused", "reason", "off", "client", clientIP(r))
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "off"})
		return
	}
	if bar := s.terminalBar(r); bar != "" {
		slog.Warn("⌨️ terminal refused", "reason", bar, "client", clientIP(r))
		writeJSON(w, http.StatusForbidden, map[string]string{"error": bar})
		return
	}
	if !ownPage(r) {
		slog.Warn("⌨️ terminal refused", "reason", "origin", "origin", r.Header.Get("Origin"), "client", clientIP(r))
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "origin"})
		return
	}
	// The origin was checked above, by rules of this server's own.
	conn, err := websocket.Accept(w, r, &websocket.AcceptOptions{InsecureSkipVerify: true})
	if err != nil {
		return
	}
	defer conn.CloseNow()
	conn.SetReadLimit(1 << 20)
	s.serveTerminal(r, conn)
}

// ownPage reports whether a WebSocket was opened by the dashboard this
// server serves. A page under development on this same computer counts too,
// but not through the relay: there "this same computer" is the browser's, and
// any other device's page is on a name next to this one's.
func ownPage(r *http.Request) bool {
	origin := r.Header.Get("Origin")
	if origin == "" {
		// Not a browser. It still has to sign in.
		return true
	}
	u, err := url.Parse(origin)
	if err != nil {
		return false
	}
	if strings.EqualFold(u.Host, r.Host) {
		return true
	}
	if remote.Via(r) {
		return false
	}
	host := u.Hostname()
	ip := net.ParseIP(host)
	return host == "localhost" || (ip != nil && ip.IsLoopback())
}

// terminalMessage is what the two ends say to each other besides what is
// typed and printed, which goes as binary messages.
type terminalMessage struct {
	Type string `json:"type"`
	// From the dashboard.
	Token string `json:"token,omitempty"`
	// Password is the terminal's own.
	Password string `json:"password,omitempty"`
	Cols     int    `json:"cols,omitempty"`
	Rows     int    `json:"rows,omitempty"`
	// From both. Pass is what the server gives for the password, and what
	// the dashboard comes back with.
	Pass string `json:"pass,omitempty"`
	ID   string `json:"id,omitempty"`
	// From the server.
	Resumed bool   `json:"resumed,omitempty"`
	User    string `json:"user,omitempty"`
	Host    string `json:"host,omitempty"`
	Shell   string `json:"shell,omitempty"`
	Sudo    *bool  `json:"sudo,omitempty"`
	Code    *int   `json:"code,omitempty"`
	Error   string `json:"error,omitempty"`
	// Wait is how many seconds it is until another password is looked at.
	Wait int `json:"wait,omitempty"`
}

func (s *Server) serveTerminal(r *http.Request, conn *websocket.Conn) {
	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	say := func(m terminalMessage) error {
		body, _ := json.Marshal(m)
		writeCtx, done := context.WithTimeout(ctx, 10*time.Second)
		defer done()
		return conn.Write(writeCtx, websocket.MessageText, body)
	}
	refuseFor := func(reason string, wait int) {
		_ = say(terminalMessage{Type: "error", Error: reason, Wait: wait})
		_ = conn.Close(websocket.StatusPolicyViolation, reason)
	}
	refuse := func(reason string) { refuseFor(reason, 0) }

	// The first message says who this is and which shell they want.
	helloCtx, helloDone := context.WithTimeout(ctx, terminalHello)
	kind, body, err := conn.Read(helloCtx)
	helloDone()
	var hello terminalMessage
	if err != nil || kind != websocket.MessageText || json.Unmarshal(body, &hello) != nil || hello.Type != "open" {
		refuse("unauthorized")
		return
	}
	// On a device without a password this is everybody, until one is set.
	signedIn := func() bool {
		role, ok := s.Auth.Valid(hello.Token)
		if remote.Via(r) {
			// The relay's word on who this is, as for any other request.
			role = auth.Lesser(role, remote.Role(r))
		}
		return ok && role == auth.Admin
	}
	if !signedIn() {
		slog.Warn("⌨️ terminal refused", "reason", "unauthorized", "client", clientIP(r))
		refuse("unauthorized")
		return
	}

	// The terminal's own password, or the pass that was given for it.
	pass := hello.Pass
	unlocked := func() bool { return !s.TerminalGate.Closed() || s.TerminalGate.Valid(pass) }
	if hello.Password != "" && s.TerminalGate.Closed() {
		var locked *auth.LockedError
		pass, err = s.TerminalGate.Enter(terminalGuesser(r), hello.Password)
		switch {
		case errors.As(err, &locked):
			slog.Warn("⌨️ terminal password locked", "client", clientIP(r), "remote", remote.Via(r), "wait_seconds", waitSeconds(locked))
			refuseFor("locked", waitSeconds(locked))
			return
		case err != nil:
			slog.Warn("⌨️ terminal password wrong", "client", clientIP(r), "remote", remote.Via(r))
			refuse("password")
			return
		}
	}
	hello.Password = ""
	if !unlocked() {
		refuse("password")
		return
	}

	session := s.Terminals.Find(hello.ID)
	resumed := session != nil
	if session == nil {
		if session, err = s.Terminals.Open(hello.Cols, hello.Rows); err != nil {
			reason := "failed"
			if errors.Is(err, terminal.ErrFull) {
				reason = "full"
			}
			slog.Warn("⌨️ terminal failed", "err", err, "client", clientIP(r))
			refuse(reason)
			return
		}
	}
	short := session.ID[:8]
	slog.Info("⌨️ terminal opened", "session", short, "resumed", resumed, "shell", session.Shell, "client", clientIP(r), "remote", remote.Via(r))
	defer slog.Info("⌨️ terminal left", "session", short, "client", clientIP(r))

	sudo := canSudo()
	if err := say(terminalMessage{Type: "ready", ID: session.ID, Resumed: resumed, User: userName(), Host: hostName(), Shell: session.Shell, Sudo: &sudo, Pass: pass}); err != nil {
		return
	}
	stream := session.Watch()
	defer stream.Stop()
	if resumed {
		session.Resize(hello.Cols, hello.Rows)
		session.Redraw(hello.Cols, hello.Rows)
	}

	// What the shell prints goes out as it comes.
	go func() {
		defer cancel()
		for {
			out, err := stream.Next(ctx)
			if err != nil {
				switch {
				case errors.Is(err, io.EOF):
					code, _ := session.Ended()
					_ = say(terminalMessage{Type: "exit", Code: &code})
					_ = conn.Close(websocket.StatusNormalClosure, "exit")
				case errors.Is(err, terminal.ErrMoved):
					_ = say(terminalMessage{Type: "moved"})
					_ = conn.Close(websocket.StatusNormalClosure, "moved")
				}
				return
			}
			writeCtx, done := context.WithTimeout(ctx, 30*time.Second)
			err = conn.Write(writeCtx, websocket.MessageBinary, out)
			done()
			if err != nil {
				return
			}
		}
	}()

	// A phone that walks away says nothing, and its connection would stay
	// for good. A sign-in that has ended, by a changed password, ends this,
	// and so does a terminal password that was set, changed or removed.
	go func() {
		ticker := time.NewTicker(s.terminalCheck)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
			}
			pingCtx, done := context.WithTimeout(ctx, 10*time.Second)
			err := conn.Ping(pingCtx)
			done()
			if err != nil || !signedIn() || !unlocked() || !s.terminalOn() || s.terminalBar(r) != "" {
				cancel()
				_ = conn.Close(websocket.StatusPolicyViolation, "gone")
				return
			}
		}
	}()

	for {
		kind, body, err := conn.Read(ctx)
		if err != nil {
			return
		}
		if kind == websocket.MessageBinary {
			if session.Write(body) != nil {
				return
			}
			continue
		}
		var m terminalMessage
		if json.Unmarshal(body, &m) != nil {
			continue
		}
		switch m.Type {
		case "resize":
			session.Resize(m.Cols, m.Rows)
		case "end":
			slog.Info("⌨️ terminal ended", "session", short, "client", clientIP(r))
			session.End()
		}
	}
}

// terminalGuesser is who a guess at the terminal's password is counted
// against. Everybody outside counts as one: an address there is easily
// changed for another, and what is being guessed at is a shell.
func terminalGuesser(r *http.Request) string {
	if remote.Via(r) {
		return "relay"
	}
	return clientIP(r)
}

// terminalPass is the pass a request carries. A browser that loads a file by
// itself, as a link does, cannot send a header.
func terminalPass(r *http.Request) string {
	if pass := r.Header.Get("X-Terminal-Pass"); pass != "" {
		return pass
	}
	return r.URL.Query().Get("pass")
}

// wrongTerminalPassword answers a request whose password did not open the
// gate.
func wrongTerminalPassword(w http.ResponseWriter, r *http.Request, err error, wrong string) {
	var locked *auth.LockedError
	if errors.As(err, &locked) {
		seconds := waitSeconds(locked)
		slog.Warn("⌨️ terminal password locked", "client", clientIP(r), "remote", remote.Via(r), "wait_seconds", seconds)
		w.Header().Set("Retry-After", strconv.Itoa(seconds))
		writeJSON(w, http.StatusTooManyRequests, map[string]string{"error": fmt.Sprintf("That's a lot of guesses. Try again in %d seconds", seconds)})
		return
	}
	slog.Warn("⌨️ terminal password wrong", "client", clientIP(r), "remote", remote.Via(r))
	// Not a 401, which would have the dashboard ask for a sign-in.
	writeJSON(w, http.StatusForbidden, map[string]string{"error": wrong})
}

// unlockTerminal takes the terminal's password and answers with a pass, for
// what asks for it besides a terminal: hidden files, away from home.
func (s *Server) unlockTerminal(w http.ResponseWriter, r *http.Request) {
	if !ownPage(r) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "origin"})
		return
	}
	var body struct {
		Password string `json:"password"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<12)).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "The password could not be read"})
		return
	}
	if !s.TerminalGate.Closed() {
		writeJSON(w, http.StatusConflict, map[string]string{"error": "The terminal has no password"})
		return
	}
	pass, err := s.TerminalGate.Enter(terminalGuesser(r), body.Password)
	if err != nil {
		wrongTerminalPassword(w, r, err, "That's not it. Have another go")
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"pass": pass})
}

// setTerminalEnabled turns the terminal on or off.
//
// Off is for an admin anywhere: it only takes something away. On is for one
// at home, as setting its password is. Whoever got into the owner's account
// at livingroom.cloud must not be able to give themselves a shell, and on a
// device without a password the address is all that tells the dashboard from
// a website: see terminalBar.
func (s *Server) setTerminalEnabled(w http.ResponseWriter, r *http.Request) {
	fail := func(status int, message string) { writeJSON(w, status, map[string]string{"error": message}) }
	if !ownPage(r) {
		fail(http.StatusForbidden, "Open the dashboard at the device's own address to change this")
		return
	}
	var body struct {
		Enabled *bool `json:"enabled"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<12)).Decode(&body); err != nil || body.Enabled == nil {
		fail(http.StatusBadRequest, "Say whether the terminal is on or off")
		return
	}
	on := *body.Enabled
	if on {
		if remote.Via(r) {
			fail(http.StatusForbidden, "The terminal can only be turned on at home")
			return
		}
		if !s.Auth.Enabled() && !localAddress(r.Host) {
			fail(http.StatusForbidden, "Open the dashboard at the device's own address to change this")
			return
		}
	}
	if err := s.Config.SetTerminalEnabled(on); err != nil {
		slog.Error("⌨️ could not save whether the terminal is on", "err", err)
		fail(http.StatusInternalServerError, "That could not be saved")
		return
	}
	if !on {
		// The shells that are open go with it. Their connections notice.
		s.Terminals.EndAll()
	}
	slog.Info("⌨️ terminal turned", "on", on, "client", clientIP(r), "remote", remote.Via(r))
	writeJSON(w, http.StatusOK, map[string]any{"enabled": on})
}

// The shortest password the terminal may have.
const shortestTerminalPassword = 8

// terminalPasswordKept reports whether changing the terminal's password takes
// the one there is now. While remote access is off it does not: the terminal
// cannot be reached from outside then, and an owner who has forgotten the
// password has a way back in.
func (s *Server) terminalPasswordKept() bool {
	return s.TerminalGate.Closed() && s.Remote != nil && s.Remote.Enabled()
}

// setTerminalPassword sets, changes or removes the terminal's password, at
// home. An empty new one removes it.
func (s *Server) setTerminalPassword(w http.ResponseWriter, r *http.Request) {
	fail := func(status int, message string) { writeJSON(w, status, map[string]string{"error": message}) }
	if remote.Via(r) {
		fail(http.StatusForbidden, "The terminal's password can only be changed at home")
		return
	}
	// On a device without a password this is the only thing that tells the
	// dashboard from a website: see terminalBar.
	if s.terminalBar(r) != "" || !ownPage(r) {
		fail(http.StatusForbidden, "Open the dashboard at the device's own address to change this")
		return
	}
	var body struct {
		Current  string `json:"current"`
		Password string `json:"password"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<12)).Decode(&body); err != nil {
		fail(http.StatusBadRequest, "The password could not be read")
		return
	}
	if n := utf8.RuneCountInString(body.Password); body.Password != "" && (n < shortestTerminalPassword || len(body.Password) > 512) {
		fail(http.StatusBadRequest, fmt.Sprintf("Make it at least %d characters", shortestTerminalPassword))
		return
	}
	if s.terminalPasswordKept() {
		if err := s.TerminalGate.Check(terminalGuesser(r), body.Current); err != nil {
			wrongTerminalPassword(w, r, err, "That's not the current terminal password")
			return
		}
	}
	hash := ""
	if body.Password != "" {
		var err error
		if hash, err = auth.HashPassword(body.Password); err != nil {
			slog.Error("⌨️ could not hash the terminal password", "err", err)
			fail(http.StatusInternalServerError, "The password could not be saved")
			return
		}
	}
	if err := s.Config.SetTerminalHash(hash); err != nil {
		slog.Error("⌨️ could not save the terminal password", "err", err)
		fail(http.StatusInternalServerError, "The password could not be saved")
		return
	}
	slog.Info("⌨️ terminal password saved", "set", hash != "", "client", clientIP(r))
	writeJSON(w, http.StatusOK, map[string]any{"locked": hash != ""})
}

func waitSeconds(locked *auth.LockedError) int {
	return max(1, int(locked.Wait.Round(time.Second)/time.Second))
}

func userName() string {
	if me, err := user.Current(); err == nil {
		return me.Username
	}
	return ""
}

func hostName() string {
	name, _ := os.Hostname()
	return strings.TrimSuffix(name, ".local")
}

// canSudo reports whether sudo can run in a shell started by this server.
// It cannot where the service was started with NoNewPrivileges.
func canSudo() bool {
	status, err := os.ReadFile("/proc/self/status")
	if err != nil {
		return true
	}
	for _, line := range strings.Split(string(status), "\n") {
		if value, ok := strings.CutPrefix(line, "NoNewPrivs:"); ok {
			return strings.TrimSpace(value) != "1"
		}
	}
	return true
}
