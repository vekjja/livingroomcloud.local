package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/user"
	"strings"
	"time"

	"github.com/coder/websocket"

	"livingroom.cloud/server/internal/auth"
	"livingroom.cloud/server/internal/remote"
	"livingroom.cloud/server/internal/terminal"
)

// The terminal is a shell on the device, in the dashboard. It is the one
// thing here that can do anything the device's user can, so more is asked
// before it opens than of anything else:
//
//   - Only an admin gets it.
//   - Only on the device's own network. It is not offered through the relay.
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

// terminalBar is why the terminal is not offered for this request: "remote",
// or "address" on a device without a password that was reached by a name
// that is not a local one. Empty is no reason.
func (s *Server) terminalBar(r *http.Request) string {
	if remote.Via(r) {
		return "remote"
	}
	if !s.Auth.Enabled() && !localAddress(r.Host) {
		return "address"
	}
	return ""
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
			bar := s.terminalBar(r)
			// Without a password the dashboard asks before it goes on.
			writeJSON(w, http.StatusOK, map[string]any{"available": bar == "", "reason": bar, "password": s.Auth.Enabled()})
		})(w, r)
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
// server serves. A page under development on this same computer counts too.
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
	Cols  int    `json:"cols,omitempty"`
	Rows  int    `json:"rows,omitempty"`
	// From the server.
	ID      string `json:"id,omitempty"`
	Resumed bool   `json:"resumed,omitempty"`
	User    string `json:"user,omitempty"`
	Host    string `json:"host,omitempty"`
	Shell   string `json:"shell,omitempty"`
	Sudo    *bool  `json:"sudo,omitempty"`
	Code    *int   `json:"code,omitempty"`
	Error   string `json:"error,omitempty"`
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
	refuse := func(reason string) {
		_ = say(terminalMessage{Type: "error", Error: reason})
		_ = conn.Close(websocket.StatusPolicyViolation, reason)
	}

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
		return ok && role == auth.Admin
	}
	if !signedIn() {
		slog.Warn("⌨️ terminal refused", "reason", "unauthorized", "client", clientIP(r))
		refuse("unauthorized")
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
	slog.Info("⌨️ terminal opened", "session", short, "resumed", resumed, "shell", session.Shell, "client", clientIP(r))
	defer slog.Info("⌨️ terminal left", "session", short, "client", clientIP(r))

	sudo := canSudo()
	if err := say(terminalMessage{Type: "ready", ID: session.ID, Resumed: resumed, User: userName(), Host: hostName(), Shell: session.Shell, Sudo: &sudo}); err != nil {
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
	// for good. A sign-in that has ended, by a changed password, ends this.
	go func() {
		ticker := time.NewTicker(terminalCheck)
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
			if err != nil || !signedIn() {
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
