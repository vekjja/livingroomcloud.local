// Package terminal runs shells on this machine for the dashboard's terminal.
//
// A shell is a session. It runs as the user the server runs as, in a
// terminal of its own, and keeps running while nobody watches it: a phone
// that locks its screen, or a page that is loaded again, comes back to the
// same shell and to what it printed in the meantime. A session that nobody
// has watched for a while is ended.
//
// Who may open one is not decided here. See httpapi.
package terminal

import (
	"bufio"
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"io"
	"os"
	"os/exec"
	"os/user"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/creack/pty"
)

const (
	// kept is how much of what a shell printed is held for whoever comes
	// back to it.
	kept = 512 << 10
	// behind is how far a watcher may fall back before the shell is made to
	// wait for it. That is what keeps Ctrl+C quick while a command floods
	// the screen: there is never much left to draw.
	behind = 128 << 10
	// chunk is the most that is handed to a watcher at once.
	chunk = 32 << 10
)

// ErrFull is returned when as many shells are open as are allowed.
var ErrFull = errors.New("too many terminals are open")

// ErrMoved is what a watcher gets when the session was opened somewhere else.
var ErrMoved = errors.New("the terminal was opened somewhere else")

// Manager holds the sessions.
type Manager struct {
	// Max is how many shells may run at once.
	Max int
	// Linger is how long a shell runs on with nobody watching it.
	Linger time.Duration
	// Shell is the program to run. Empty is the user's own shell.
	Shell string

	mu       sync.Mutex
	sessions map[string]*Session
	closed   bool
}

// NewManager allows a handful of shells, and keeps one that nobody watches
// for a quarter of an hour.
func NewManager() *Manager {
	return &Manager{Max: 4, Linger: 15 * time.Minute}
}

// Session is one shell.
type Session struct {
	ID    string
	Shell string

	manager *Manager
	tty     *os.File
	cmd     *exec.Cmd

	mu   sync.Mutex
	cond *sync.Cond
	// held is the last of what the shell printed, and total how much it has
	// printed in all, so held starts at total minus its length.
	held    []byte
	total   int64
	watcher *Stream
	// left is when the last watcher went, or when the shell was started.
	left   time.Time
	linger *time.Timer
	ended  bool
	code   int
}

// Open starts a shell in a terminal of cols by rows.
func (m *Manager) Open(cols, rows int) (*Session, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.closed {
		return nil, errors.New("the server is stopping")
	}
	if len(m.sessions) >= m.Max {
		// A shell nobody is watching is only kept in case somebody comes
		// back to it. The one left longest makes way for a new one.
		left := m.leftLongest()
		if left == nil {
			return nil, ErrFull
		}
		delete(m.sessions, left.ID)
		go left.End()
	}
	shell := m.Shell
	if shell == "" {
		shell = userShell()
	}
	home := homeDir()
	cmd := exec.Command(shell, "-l")
	cmd.Dir = home
	cmd.Env = environment(shell, home)
	tty, err := pty.StartWithSize(cmd, size(cols, rows))
	if err != nil {
		return nil, err
	}
	s := &Session{ID: newID(), Shell: filepath.Base(shell), manager: m, tty: tty, cmd: cmd, left: time.Now()}
	s.cond = sync.NewCond(&s.mu)
	if m.sessions == nil {
		m.sessions = map[string]*Session{}
	}
	m.sessions[s.ID] = s
	// Nobody watches it yet. If nobody ever does, it must not stay.
	s.linger = time.AfterFunc(m.Linger, s.End)
	go s.read()
	return s, nil
}

// leftLongest is the session that has gone unwatched for the longest, or
// nil when every one of them is being watched.
func (m *Manager) leftLongest() *Session {
	var found *Session
	var since time.Time
	for _, s := range m.sessions {
		s.mu.Lock()
		watched, left := s.watcher != nil, s.left
		s.mu.Unlock()
		if !watched && (found == nil || left.Before(since)) {
			found, since = s, left
		}
	}
	return found
}

// Find is the running session with this id, or nil.
func (m *Manager) Find(id string) *Session {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.sessions[id]
}

// Count is how many shells are running.
func (m *Manager) Count() int {
	m.mu.Lock()
	defer m.mu.Unlock()
	return len(m.sessions)
}

// Close ends every shell, and no more are started.
func (m *Manager) Close() {
	m.mu.Lock()
	m.closed = true
	all := make([]*Session, 0, len(m.sessions))
	for _, s := range m.sessions {
		all = append(all, s)
	}
	m.mu.Unlock()
	for _, s := range all {
		s.End()
	}
}

// read takes what the shell prints until the shell is gone.
func (s *Session) read() {
	buf := make([]byte, chunk)
	for {
		n, err := s.tty.Read(buf)
		if n > 0 {
			s.mu.Lock()
			s.held = append(s.held, buf[:n]...)
			if len(s.held) > 2*kept {
				s.held = append(s.held[:0], s.held[len(s.held)-kept:]...)
			}
			s.total += int64(n)
			s.cond.Broadcast()
			// A watcher that is far behind is waited for, a little. One that
			// has stopped reading altogether does not hold the shell up: it
			// misses what no longer fits in held.
			deadline := time.Now().Add(250 * time.Millisecond)
			for s.watcher != nil && s.total-s.watcher.at > behind && time.Now().Before(deadline) {
				wake := time.AfterFunc(time.Until(deadline), s.cond.Broadcast)
				s.cond.Wait()
				wake.Stop()
			}
			s.mu.Unlock()
		}
		if err != nil {
			break
		}
	}
	// The terminal closed: the shell has exited, or is about to be made to.
	code := 0
	if err := s.cmd.Wait(); err != nil {
		code = -1
		var exit *exec.ExitError
		if errors.As(err, &exit) {
			code = exit.ExitCode()
		}
	}
	_ = s.tty.Close()
	s.manager.mu.Lock()
	delete(s.manager.sessions, s.ID)
	s.manager.mu.Unlock()
	s.mu.Lock()
	s.ended = true
	s.code = code
	if s.linger != nil {
		s.linger.Stop()
	}
	s.cond.Broadcast()
	s.mu.Unlock()
}

// Write types into the shell.
func (s *Session) Write(p []byte) error {
	_, err := s.tty.Write(p)
	return err
}

// Resize tells the shell how big its terminal is now.
func (s *Session) Resize(cols, rows int) {
	_ = pty.Setsize(s.tty, size(cols, rows))
}

// Redraw has a program that fills the screen, such as an editor, draw it
// again. It is told so by a change of size, so the size is changed and put
// back.
func (s *Session) Redraw(cols, rows int) {
	if rows < 2 {
		return
	}
	s.Resize(cols, rows-1)
	s.Resize(cols, rows)
}

// End hangs up on the shell, as closing a terminal window does, and kills
// whatever is still running in it a moment later.
func (s *Session) End() {
	s.mu.Lock()
	ended := s.ended
	s.mu.Unlock()
	if ended || s.cmd.Process == nil {
		return
	}
	pid := s.cmd.Process.Pid
	// The shell leads its own process group, which Start gave it.
	_ = syscall.Kill(-pid, syscall.SIGHUP)
	time.AfterFunc(2*time.Second, func() {
		s.mu.Lock()
		gone := s.ended
		s.mu.Unlock()
		if !gone {
			_ = syscall.Kill(-pid, syscall.SIGKILL)
			_ = s.tty.Close()
		}
	})
}

// Ended reports whether the shell has exited, and with what.
func (s *Session) Ended() (code int, ended bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.code, s.ended
}

// Stream is one watcher's place in what a session prints.
type Stream struct {
	s  *Session
	at int64
}

// Watch starts reading what the shell prints, from the oldest that is still
// held. A session has one watcher: whoever watched before gets ErrMoved.
func (s *Session) Watch() *Stream {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.linger != nil {
		s.linger.Stop()
	}
	st := &Stream{s: s, at: s.total - int64(len(s.held))}
	s.watcher = st
	s.cond.Broadcast()
	return st
}

// Next waits for more of what the shell prints. It returns io.EOF once the
// shell has exited and everything was read, ErrMoved when somebody else
// watches now, and the context's error when that is over.
func (st *Stream) Next(ctx context.Context) ([]byte, error) {
	s := st.s
	stop := context.AfterFunc(ctx, func() {
		s.mu.Lock()
		s.cond.Broadcast()
		s.mu.Unlock()
	})
	defer stop()
	s.mu.Lock()
	defer s.mu.Unlock()
	for {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		if s.watcher != st {
			return nil, ErrMoved
		}
		start := s.total - int64(len(s.held))
		if st.at < start {
			st.at = start
		}
		if st.at < s.total {
			from := int(st.at - start)
			to := min(from+chunk, len(s.held))
			out := append([]byte(nil), s.held[from:to]...)
			st.at += int64(len(out))
			// The shell may be waiting for this watcher to catch up.
			s.cond.Broadcast()
			return out, nil
		}
		if s.ended {
			return nil, io.EOF
		}
		s.cond.Wait()
	}
}

// Stop ends the watching. With nobody left, the shell runs on for a while
// and is then ended.
func (st *Stream) Stop() {
	s := st.s
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.watcher != st {
		return
	}
	s.watcher = nil
	s.left = time.Now()
	s.cond.Broadcast()
	if !s.ended {
		if s.linger != nil {
			s.linger.Stop()
		}
		s.linger = time.AfterFunc(s.manager.Linger, s.End)
	}
}

func size(cols, rows int) *pty.Winsize {
	clamp := func(n, low, high int) uint16 { return uint16(max(low, min(high, n))) }
	return &pty.Winsize{Cols: clamp(cols, 20, 500), Rows: clamp(rows, 5, 200)}
}

func newID() string {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		panic(err)
	}
	return hex.EncodeToString(b[:])
}

func homeDir() string {
	if home, err := os.UserHomeDir(); err == nil && home != "" {
		return home
	}
	return "/"
}

// userShell is the shell the user logs in with. A service is started
// without SHELL, so the password file is asked.
func userShell() string {
	usable := func(path string) bool {
		st, err := os.Stat(path)
		return err == nil && !st.IsDir() && st.Mode()&0o111 != 0
	}
	if shell := os.Getenv("SHELL"); filepath.IsAbs(shell) && usable(shell) {
		return shell
	}
	if me, err := user.Current(); err == nil {
		if shell := shellFromPasswd("/etc/passwd", me.Uid); usable(shell) && !strings.HasSuffix(shell, "/nologin") && !strings.HasSuffix(shell, "/false") {
			return shell
		}
	}
	for _, shell := range []string{"/bin/bash", "/usr/bin/bash", "/bin/sh"} {
		if usable(shell) {
			return shell
		}
	}
	return "/bin/sh"
}

func shellFromPasswd(path, uid string) string {
	f, err := os.Open(path)
	if err != nil {
		return ""
	}
	defer f.Close()
	lines := bufio.NewScanner(f)
	for lines.Scan() {
		// name:password:uid:gid:comment:home:shell
		fields := strings.Split(lines.Text(), ":")
		if len(fields) >= 7 && fields[2] == uid {
			return fields[6]
		}
	}
	return ""
}

// environment is what a shell is started with. It is made new and not
// copied from the server, whose own environment can hold keys and tokens.
func environment(shell, home string) []string {
	name := "user"
	if me, err := user.Current(); err == nil && me.Username != "" {
		name = me.Username
	}
	env := []string{
		"TERM=xterm-256color",
		"COLORTERM=truecolor",
		"HOME=" + home,
		"USER=" + name,
		"LOGNAME=" + name,
		"SHELL=" + shell,
		"PATH=" + envOr("PATH", "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"),
		"LANG=" + envOr("LANG", "C.UTF-8"),
		"LIVINGROOM_TERMINAL=1",
	}
	for _, key := range []string{"TZ", "LC_ALL", "LC_CTYPE", "XDG_RUNTIME_DIR"} {
		if value := os.Getenv(key); value != "" {
			env = append(env, key+"="+value)
		}
	}
	return env
}

func envOr(key, fallback string) string {
	if value := os.Getenv(key); value != "" {
		return value
	}
	return fallback
}
