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
	"golang.org/x/sys/unix"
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

	// endWait is how long a shell that was hung up on has to go by itself.
	// closeWait is the same when the server is stopping.
	endWait   = 2 * time.Second
	closeWait = time.Second
	// drainWait is how long the last output of a shell that has exited is
	// waited for, when a program it left behind holds the terminal.
	drainWait = 500 * time.Millisecond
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
	// done is closed once the session has ended, and drained once there is
	// nothing more to read from its terminal.
	done    chan struct{}
	drained chan struct{}

	mu   sync.Mutex
	cond *sync.Cond
	// held is the last of what the shell printed, and total how much it has
	// printed in all, so held starts at total minus its length.
	held  []byte
	total int64
	// size is the last one the terminal was given.
	size    *pty.Winsize
	watcher *Stream
	// left is when the last watcher went, or when the shell was started.
	left   time.Time
	linger *time.Timer
	// exited is the shell being gone, and ended its last output being in
	// held as well.
	exited bool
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
	s := &Session{ID: newID(), Shell: filepath.Base(shell), manager: m, tty: tty, cmd: cmd, done: make(chan struct{}), drained: make(chan struct{}), left: time.Now()}
	s.cond = sync.NewCond(&s.mu)
	if m.sessions == nil {
		m.sessions = map[string]*Session{}
	}
	m.sessions[s.ID] = s
	// Nobody watches it yet. If nobody ever does, it must not stay.
	s.linger = time.AfterFunc(m.Linger, s.End)
	go s.read()
	go s.wait()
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

// EndAll ends every shell that is running. New ones can still be started.
func (m *Manager) EndAll() {
	m.mu.Lock()
	all := make([]*Session, 0, len(m.sessions))
	for id, s := range m.sessions {
		all = append(all, s)
		delete(m.sessions, id)
	}
	m.mu.Unlock()
	for _, s := range all {
		s.End()
	}
}

// Close ends every shell and waits for them to be gone. No more are started.
func (m *Manager) Close() {
	m.mu.Lock()
	m.closed = true
	all := make([]*Session, 0, len(m.sessions))
	for _, s := range m.sessions {
		all = append(all, s)
	}
	m.mu.Unlock()
	for _, s := range all {
		s.hangUp()
	}
	// The server is about to exit, so one that stays is not left for later.
	patience := time.After(closeWait)
	for _, s := range all {
		select {
		case <-s.done:
			continue
		case <-patience:
		}
		for _, s := range all {
			s.kill()
		}
		break
	}
	for _, s := range all {
		select {
		case <-s.done:
		case <-time.After(closeWait):
		}
	}
}

// read takes what the shell prints until the terminal is closed.
func (s *Session) read() {
	defer close(s.drained)
	buf := make([]byte, chunk)
	for {
		n, err := s.tty.Read(buf)
		if n > 0 {
			s.mu.Lock()
			if s.ended {
				// Something the shell left running still prints. Nobody is
				// there to read it.
				s.mu.Unlock()
				return
			}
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
			for !s.exited && s.watcher != nil && s.total-s.watcher.at > behind && time.Now().Before(deadline) {
				wake := time.AfterFunc(time.Until(deadline), s.cond.Broadcast)
				s.cond.Wait()
				wake.Stop()
			}
			s.mu.Unlock()
		}
		if err != nil {
			return
		}
	}
}

// wait ends the session when the shell has exited. That is not when its
// terminal closes: a program the shell left running in the background can
// hold the terminal for as long as it likes.
func (s *Session) wait() {
	code := 0
	if err := s.cmd.Wait(); err != nil {
		code = -1
		var exit *exec.ExitError
		if errors.As(err, &exit) {
			code = exit.ExitCode()
		}
	}
	// What it printed last may still be on its way.
	s.mu.Lock()
	s.exited = true
	s.cond.Broadcast()
	s.mu.Unlock()
	select {
	case <-s.drained:
	case <-time.After(drainWait):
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
	close(s.done)
}

// Write types into the shell.
func (s *Session) Write(p []byte) error {
	_, err := s.tty.Write(p)
	return err
}

// resizeChecks are when a resize is looked at again: soon, for somebody who
// is watching, and once more for a machine that is slow or busy.
var resizeChecks = []time.Duration{40 * time.Millisecond, 300 * time.Millisecond}

// Resize tells the shell how big its terminal is now.
//
// A shell that edits its own line, as bash does, reads the size and writes
// it back each time it shows a prompt. A resize that comes between the two
// is undone, so it is looked at again a moment later and put back.
func (s *Session) Resize(cols, rows int) {
	want := size(cols, rows)
	s.mu.Lock()
	s.size = want
	s.mu.Unlock()
	_ = setSize(s.tty, want)
	for _, after := range resizeChecks {
		time.AfterFunc(after, func() { s.keepSize(want) })
	}
}

// keepSize puts a size back that was undone, unless there has been another
// resize since.
func (s *Session) keepSize(want *pty.Winsize) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.ended || s.size != want {
		return
	}
	cols, rows, err := getSize(s.tty)
	if err == nil && (cols != int(want.Cols) || rows != int(want.Rows)) {
		_ = setSize(s.tty, want)
	}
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
	s.hangUp()
	go func() {
		select {
		case <-s.done:
		case <-time.After(endWait):
			s.kill()
		}
	}()
}

func (s *Session) hangUp() { s.signal(syscall.SIGHUP) }

func (s *Session) kill() { s.signal(syscall.SIGKILL) }

// signal sends a signal to the shell and what runs in its process group,
// which Start made it the leader of. Once the shell is gone nothing is sent:
// its number can be another program's by then.
func (s *Session) signal(sig syscall.Signal) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.exited {
		_ = syscall.Kill(-s.cmd.Process.Pid, sig)
	}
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

// setSize and getSize do what the pty package's own do, in a way that is
// safe while the terminal is being closed.
func setSize(tty *os.File, to *pty.Winsize) error {
	return onTerminal(tty, func(fd int) error {
		return unix.IoctlSetWinsize(fd, unix.TIOCSWINSZ, &unix.Winsize{Row: to.Rows, Col: to.Cols})
	})
}

func getSize(tty *os.File) (cols, rows int, err error) {
	err = onTerminal(tty, func(fd int) error {
		got, err := unix.IoctlGetWinsize(fd, unix.TIOCGWINSZ)
		if err == nil {
			cols, rows = int(got.Col), int(got.Row)
		}
		return err
	})
	return cols, rows, err
}

func onTerminal(tty *os.File, do func(fd int) error) error {
	conn, err := tty.SyscallConn()
	if err != nil {
		return err
	}
	var failed error
	if err := conn.Control(func(fd uintptr) { failed = do(int(fd)) }); err != nil {
		return err
	}
	return failed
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
