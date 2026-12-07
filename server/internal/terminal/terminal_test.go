package terminal

import (
	"context"
	"errors"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"time"
)

func manager(t *testing.T) *Manager {
	t.Helper()
	m := NewManager()
	m.Shell = "/bin/sh"
	t.Cleanup(m.Close)
	return m
}

// until reads the stream until what it printed contains want.
func until(t *testing.T, st *Stream, want string) string {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	var seen strings.Builder
	for !strings.Contains(seen.String(), want) {
		out, err := st.Next(ctx)
		if err != nil {
			t.Fatalf("waiting for %q: %v, after %q", want, err, seen.String())
		}
		seen.Write(out)
	}
	return seen.String()
}

func TestAShellRunsWhatIsTyped(t *testing.T) {
	m := manager(t)
	s, err := m.Open(100, 30)
	if err != nil {
		t.Fatal(err)
	}
	st := s.Watch()
	// The sum is what the shell answers. The text typed is echoed as typed.
	_ = s.Write([]byte("echo sum-$((40+2))\n"))
	until(t, st, "sum-42")

	_ = s.Write([]byte("stty size\n"))
	until(t, st, "30 100")
	s.Resize(120, 40)
	time.Sleep(2 * resizeChecks[0])
	_ = s.Write([]byte("stty size\n"))
	until(t, st, "40 120")

	_ = s.Write([]byte("test -t 0 && echo is-a-$TERM\n"))
	until(t, st, "is-a-xterm-256color")
}

func TestTheEnvironmentIsNotTheServers(t *testing.T) {
	t.Setenv("LIVINGROOM_SECRET_FOR_TEST", "do-not-leak")
	m := manager(t)
	s, err := m.Open(80, 24)
	if err != nil {
		t.Fatal(err)
	}
	st := s.Watch()
	_ = s.Write([]byte("echo \"[${LIVINGROOM_SECRET_FOR_TEST:-none}]\" \"<$LIVINGROOM_TERMINAL>\"\n"))
	if out := until(t, st, "<1>"); !strings.Contains(out, "[none]") {
		t.Errorf("the shell saw the server's environment: %q", out)
	}
}

func TestComingBackToAShell(t *testing.T) {
	m := manager(t)
	s, err := m.Open(80, 24)
	if err != nil {
		t.Fatal(err)
	}
	first := s.Watch()
	_ = s.Write([]byte("echo before-$((1+1))\n"))
	until(t, first, "before-2")
	first.Stop()

	// It runs on with nobody watching.
	_ = s.Write([]byte("echo while-away-$((2+2))\n"))
	time.Sleep(200 * time.Millisecond)

	again := m.Find(s.ID)
	if again != s {
		t.Fatal("the session was not found again")
	}
	second := s.Watch()
	out := until(t, second, "while-away-4")
	if !strings.Contains(out, "before-2") {
		t.Errorf("what was printed before was not shown again: %q", out)
	}

	// Opened a third time, the second watcher is told so.
	third := s.Watch()
	if _, err := second.Next(context.Background()); !errors.Is(err, ErrMoved) {
		t.Errorf("the old watcher got %v", err)
	}
	_ = s.Write([]byte("exit 3\n"))
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	for {
		if _, err := third.Next(ctx); err != nil {
			if !errors.Is(err, io.EOF) {
				t.Fatalf("at the end: %v", err)
			}
			break
		}
	}
	if code, ended := s.Ended(); !ended || code != 3 {
		t.Errorf("ended %v with %d", ended, code)
	}
	if m.Find(s.ID) != nil || m.Count() != 0 {
		t.Error("the session is still listed")
	}
}

// Shells differ in what they do when they are hung up on, and sh is not the
// same one everywhere, so this is tried with each that is here.
func TestAShellNobodyWatchesIsEnded(t *testing.T) {
	for _, shell := range []string{"/bin/sh", "/bin/bash", "/bin/dash"} {
		if _, err := os.Stat(shell); err != nil {
			continue
		}
		t.Run(filepath.Base(shell), func(t *testing.T) {
			t.Parallel()
			testNobodyWatches(t, shell)
		})
	}
}

func testNobodyWatches(t *testing.T, shell string) {
	m := manager(t)
	m.Shell = shell
	m.Linger = 300 * time.Millisecond
	dir := t.TempDir()
	mark := filepath.Join(dir, "hup")

	s, err := m.Open(80, 24)
	if err != nil {
		t.Fatal(err)
	}
	st := s.Watch()
	// It waits in a command and not at its prompt. Some shells, such as the
	// sh of Debian, only get to a trap once they are past the prompt.
	_ = s.Write([]byte("trap 'touch " + mark + "; exit' HUP; echo ready-$((3+3)); while :; do sleep 1 & wait; done\n"))
	until(t, st, "ready-6")
	// While it is watched it stays, however long.
	time.Sleep(500 * time.Millisecond)
	if _, ended := s.Ended(); ended {
		t.Fatal("ended while it was watched")
	}
	st.Stop()
	deadline := time.Now().Add(5 * time.Second)
	for {
		if _, ended := s.Ended(); ended {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("still running")
		}
		time.Sleep(50 * time.Millisecond)
	}
	if _, err := os.Stat(mark); err != nil {
		t.Errorf("the shell was not hung up on: %v", err)
	}

	// One that is never watched goes the same way.
	never, err := m.Open(80, 24)
	if err != nil {
		t.Fatal(err)
	}
	time.Sleep(time.Second)
	if _, ended := never.Ended(); !ended {
		t.Error("a shell nobody ever watched is still running")
	}
}

func TestOnlySoManyShells(t *testing.T) {
	m := manager(t)
	m.Max = 2
	first, err := m.Open(80, 24)
	if err != nil {
		t.Fatal(err)
	}
	second, err := m.Open(80, 24)
	if err != nil {
		t.Fatal(err)
	}
	watching := first.Watch()
	second.Watch()
	// Both are in use, so there is no room.
	if _, err := m.Open(80, 24); !errors.Is(err, ErrFull) {
		t.Errorf("a third shell: %v", err)
	}
	// One that nobody watches any more makes way.
	watching.Stop()
	third, err := m.Open(80, 24)
	if err != nil {
		t.Fatalf("a third shell, with one left alone: %v", err)
	}
	if m.Find(first.ID) != nil || m.Find(second.ID) != second || m.Find(third.ID) != third {
		t.Error("the wrong shell made way")
	}
	deadline := time.Now().Add(5 * time.Second)
	for {
		if _, ended := first.Ended(); ended {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("the shell that made way is still running")
		}
		time.Sleep(50 * time.Millisecond)
	}

	m.Close()
	for m.Count() > 0 && time.Now().Before(deadline) {
		time.Sleep(50 * time.Millisecond)
	}
	if m.Count() != 0 {
		t.Errorf("%d shells outlived the manager", m.Count())
	}
	if _, err := m.Open(80, 24); err == nil {
		t.Error("a shell was started after the manager closed")
	}
}

// A command that prints without end must not use memory without end, and
// Ctrl+C must still get through.
func TestAFloodIsHeldBack(t *testing.T) {
	m := manager(t)
	s, err := m.Open(80, 24)
	if err != nil {
		t.Fatal(err)
	}
	st := s.Watch()
	_ = s.Write([]byte("yes flood-of-text\n"))
	until(t, st, "flood-of-text")
	// Nobody reads for a moment.
	time.Sleep(700 * time.Millisecond)
	s.mu.Lock()
	held := len(s.held)
	s.mu.Unlock()
	if held > 2*kept {
		t.Errorf("%d bytes are held", held)
	}
	_ = s.Write([]byte{3})
	_ = s.Write([]byte("echo stopped-$((5+5))\n"))
	until(t, st, "stopped-10")
}

func TestShellFromPasswd(t *testing.T) {
	path := filepath.Join(t.TempDir(), "passwd")
	body := "root:x:0:0:root:/root:/bin/bash\n# a comment\npi:x:1000:1000:,,,:/home/pi:/usr/bin/zsh\n"
	if err := os.WriteFile(path, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
	if got := shellFromPasswd(path, "1000"); got != "/usr/bin/zsh" {
		t.Errorf("got %q", got)
	}
	if got := shellFromPasswd(path, "7"); got != "" {
		t.Errorf("got %q for a user who is not there", got)
	}
}

// Closing the terminal while something runs in it ends that too.
func TestEndingTakesWhatIsRunningAlong(t *testing.T) {
	m := manager(t)
	s, err := m.Open(80, 24)
	if err != nil {
		t.Fatal(err)
	}
	st := s.Watch()
	pidFile := filepath.Join(t.TempDir(), "pid")
	_ = s.Write([]byte("sh -c 'echo $$ > " + pidFile + "; echo started-$((6+1)); exec sleep 300'\n"))
	until(t, st, "started-7")
	body, err := os.ReadFile(pidFile)
	if err != nil {
		t.Fatal(err)
	}
	s.End()
	deadline := time.Now().Add(6 * time.Second)
	for {
		_, ended := s.Ended()
		// Signal 0 only asks whether the process is there.
		running := exec.Command("kill", "-0", strings.TrimSpace(string(body))).Run() == nil
		if ended && !running {
			return
		}
		if time.Now().After(deadline) {
			t.Fatalf("after ending: the shell ended %v, sleep still running %v", ended, running)
		}
		time.Sleep(100 * time.Millisecond)
	}
}

// bash reads the size of its terminal and writes it back at every prompt. A
// resize that came in between was undone, and the shell was left with the
// wrong size.
func TestAResizeIsKept(t *testing.T) {
	if _, err := os.Stat("/bin/bash"); err != nil {
		t.Skip("there is no bash here")
	}
	m := manager(t)
	m.Shell = "/bin/bash"
	s, err := m.Open(80, 24)
	if err != nil {
		t.Fatal(err)
	}
	st := s.Watch()
	_ = s.Write([]byte("echo ready-$((4+4))\n"))
	until(t, st, "ready-8")
	go func() {
		for {
			if _, err := st.Next(t.Context()); err != nil {
				return
			}
		}
	}()
	for i := range 400 {
		cols, rows := 60+i%100, 20+i%30
		_ = s.Write([]byte("\n"))
		time.Sleep(time.Duration(i%9) * 100 * time.Microsecond)
		s.Resize(cols, rows)
		// Long enough for the shell to have shown its prompt.
		time.Sleep(4 * time.Millisecond)
		deadline := time.Now().Add(2 * time.Second)
		for {
			gotCols, gotRows, err := getSize(s.tty)
			if err == nil && gotRows == rows && gotCols == cols {
				break
			}
			if time.Now().After(deadline) {
				t.Fatalf("resize %d to %d by %d was left at %d by %d (%v)", i, cols, rows, gotCols, gotRows, err)
			}
			time.Sleep(10 * time.Millisecond)
		}
	}
}

// A shell that takes no notice of being hung up on must not outlive the
// server, which is about to exit and cannot come back to it.
func TestCloseLeavesNothingRunning(t *testing.T) {
	m := manager(t)
	s, err := m.Open(80, 24)
	if err != nil {
		t.Fatal(err)
	}
	st := s.Watch()
	_ = s.Write([]byte("trap '' HUP; echo deaf-$((5+4))\n"))
	until(t, st, "deaf-9")
	start := time.Now()
	m.Close()
	if took := time.Since(start); took > 3*time.Second {
		t.Errorf("closing took %v", took)
	}
	// Signal 0 only asks whether the process is there.
	if syscall.Kill(s.cmd.Process.Pid, 0) == nil {
		t.Error("the shell is still running")
	}
	if m.Count() != 0 {
		t.Errorf("%d shells are still listed", m.Count())
	}
}

// Leaving a shell with something still running in the background is leaving
// it. The terminal does not wait for that program, which holds it open.
func TestExitDoesNotWaitForWhatWasLeftRunning(t *testing.T) {
	m := manager(t)
	s, err := m.Open(80, 24)
	if err != nil {
		t.Fatal(err)
	}
	st := s.Watch()
	_ = s.Write([]byte("(trap '' HUP; sleep 20 &); echo bye-$((6+6)); exit 5\n"))
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	var seen strings.Builder
	for {
		out, err := st.Next(ctx)
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			t.Fatalf("the shell did not end: %v", err)
		}
		seen.Write(out)
	}
	if !strings.Contains(seen.String(), "bye-12") {
		t.Errorf("its last output is missing: %q", seen.String())
	}
	if code, ended := s.Ended(); !ended || code != 5 {
		t.Errorf("ended %v with %d", ended, code)
	}
}
