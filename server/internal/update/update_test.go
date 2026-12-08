package update

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestNewer(t *testing.T) {
	cases := []struct {
		candidate, current string
		want               bool
	}{
		{"0.5.0", "0.4.0", true},
		{"v0.5.0", "0.4.9", true},
		{"0.10.0", "0.9.0", true},
		{"1.0.0", "1.0.0", false},
		{"0.4.0", "0.5.0", false},
		// A build made a few commits after a tag is that tag for ordering.
		{"0.5.0", "0.5.0+3.gabc1234", false},
		{"0.5.1", "0.5.0+3.gabc1234", true},
		{"1.0.0", "1.0.0-rc.1", true},
		{"1.0.0-rc.1", "1.0.0", false},
		{"1.0.0-rc.10", "1.0.0-rc.2", true},
		{"1.0.0-rc.1", "1.0.0-beta.4", true},
		// A development build is never replaced on its own.
		{"9.9.9", "dev", false},
		{"latest", "0.1.0", false},
		{"1.2", "1.1.0", false},
	}
	for _, c := range cases {
		if got := Newer(c.candidate, c.current); got != c.want {
			t.Errorf("Newer(%q, %q) = %v, want %v", c.candidate, c.current, got, c.want)
		}
	}
}

func TestParseSystemStatus(t *testing.T) {
	cases := []struct {
		name, text string
		want       SystemStatus
	}{
		{"refreshing", "phase:refreshing\n", SystemStatus{Running: true, Phase: SystemRefreshing, Packages: -1}},
		{
			"downloading",
			"phase:refreshing\ncount:12\nphase:installing\ndlstatus:3:50.0000:Retrieving file 3 of 12\n",
			SystemStatus{Running: true, Phase: SystemDownloading, Packages: 12, Progress: 0.225, Detail: "Retrieving file 3 of 12"},
		},
		{
			"installing",
			"phase:refreshing\ncount:12\nphase:installing\ndlstatus:12:100:done\npmstatus:libc6:50.0000:Unpacking libc6 (arm64)\n",
			SystemStatus{Running: true, Phase: SystemInstalling, Packages: 12, Progress: 0.70, Detail: "Unpacking libc6 (arm64)"},
		},
		{"nothing to do", "phase:refreshing\ncount:0\ndone:0\n", SystemStatus{Phase: SystemDone, Packages: 0, Progress: 1}},
		{"failed", "phase:refreshing\ndone:100\n", SystemStatus{Phase: SystemFailed, Packages: -1}},
	}
	for _, c := range cases {
		got := SystemStatus{Packages: -1}
		parseSystemStatus(c.text, &got)
		if got.Running != c.want.Running || got.Phase != c.want.Phase || got.Packages != c.want.Packages ||
			got.Detail != c.want.Detail || got.Progress < c.want.Progress-1e-9 || got.Progress > c.want.Progress+1e-9 {
			t.Errorf("%s: got %+v, want %+v", c.name, got, c.want)
		}
	}
}

func bundle(t *testing.T, files map[string]string) []byte {
	t.Helper()
	var buf bytes.Buffer
	zw := gzip.NewWriter(&buf)
	tw := tar.NewWriter(zw)
	for name, body := range files {
		if err := tw.WriteHeader(&tar.Header{Name: name, Mode: 0o644, Size: int64(len(body)), Typeflag: tar.TypeReg}); err != nil {
			t.Fatal(err)
		}
		if _, err := tw.Write([]byte(body)); err != nil {
			t.Fatal(err)
		}
	}
	if err := tw.Close(); err != nil {
		t.Fatal(err)
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

// release serves one GitHub release whose bundle is the given bytes.
func release(t *testing.T, version string, data []byte, sum string) *Source {
	t.Helper()
	name := "livingroom-" + version + "-linux-arm64.tar.gz"
	mux := http.NewServeMux()
	var base string
	mux.HandleFunc("GET /repos/me/app/releases/latest", func(w http.ResponseWriter, _ *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{
			"tag_name":     "v" + version,
			"name":         "Version " + version,
			"body":         "What changed",
			"published_at": time.Now().UTC(),
			"assets": []map[string]any{
				{"name": name, "url": base + "/asset/bundle", "size": len(data)},
				{"name": "livingroom-" + version + "-linux-arm.tar.gz", "url": base + "/asset/other", "size": 1},
				{"name": SumsName, "url": base + "/asset/sums", "size": 1},
			},
		})
	})
	mux.HandleFunc("GET /asset/bundle", func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Accept") != "application/octet-stream" {
			http.Error(w, "wrong accept", http.StatusBadRequest)
			return
		}
		_, _ = w.Write(data)
	})
	mux.HandleFunc("GET /asset/sums", func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte("0000  other.tar.gz\n" + sum + "  " + name + "\n"))
	})
	ts := httptest.NewServer(mux)
	t.Cleanup(ts.Close)
	base = ts.URL
	return &Source{Repo: "me/app", API: ts.URL, OS: "linux", Arch: "arm64"}
}

func sumOf(data []byte) string {
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}

func installed(t *testing.T, source *Source) (*Manager, chan struct{}) {
	t.Helper()
	dir := t.TempDir()
	exe := filepath.Join(dir, "server", "livingroom")
	dash := filepath.Join(dir, "dashboard")
	for path, body := range map[string]string{exe: "old server", filepath.Join(dash, "index.html"): "old dashboard"} {
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(body), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	restarted := make(chan struct{})
	return &Manager{
		Current:    "0.4.0",
		Source:     source,
		Exe:        exe,
		Dashboard:  dash,
		Dir:        filepath.Join(dir, "updates"),
		Supervised: true,
		Restart:    func() { close(restarted) },
		Smoke: func(_ context.Context, exe string) (string, error) {
			b, err := os.ReadFile(exe)
			return strings.TrimPrefix(string(b), "server "), err
		},
	}, restarted
}

func read(t *testing.T, path string) string {
	t.Helper()
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func waitIdle(t *testing.T, m *Manager) Status {
	t.Helper()
	deadline := time.Now().Add(10 * time.Second)
	for time.Now().Before(deadline) {
		if st := m.Status(); st.Phase == "" || st.Phase == PhaseRestarting {
			return st
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal("install did not finish")
	return Status{}
}

func TestInstallReplacesServerAndDashboard(t *testing.T) {
	data := bundle(t, map[string]string{
		"livingroom":                 "server 0.5.0",
		"dashboard/index.html":       "new dashboard",
		"dashboard/static/js/app.js": "code",
	})
	m, restarted := installed(t, release(t, "0.5.0", data, sumOf(data)))

	st, err := m.Check(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if !st.Available || !st.CanInstall || st.Latest.Version != "0.5.0" || st.Latest.Bundle.Name != "livingroom-0.5.0-linux-arm64.tar.gz" {
		t.Fatalf("status after check = %+v", st)
	}
	if err := m.Install(); err != nil {
		t.Fatal(err)
	}
	if st := waitIdle(t, m); st.Phase != PhaseRestarting || st.Error != "" {
		t.Fatalf("status after install = %+v", st)
	}
	select {
	case <-restarted:
	case <-time.After(10 * time.Second):
		t.Fatal("the server was not restarted")
	}
	if got := read(t, m.Exe); got != "server 0.5.0" {
		t.Errorf("server = %q", got)
	}
	if info, _ := os.Stat(m.Exe); info.Mode().Perm()&0o100 == 0 {
		t.Errorf("server is not executable: %v", info.Mode())
	}
	if got := read(t, filepath.Join(m.Dashboard, "index.html")); got != "new dashboard" {
		t.Errorf("dashboard = %q", got)
	}
	if got := read(t, filepath.Join(m.Dashboard, "static", "js", "app.js")); got != "code" {
		t.Errorf("dashboard script = %q", got)
	}
	// The replaced version stays on disk for a manual rollback.
	if got := read(t, m.Exe+".previous"); got != "old server" {
		t.Errorf("previous server = %q", got)
	}
	if got := read(t, filepath.Join(m.Dashboard+".previous", "index.html")); got != "old dashboard" {
		t.Errorf("previous dashboard = %q", got)
	}

	// A new process reads the saved check and does not offer its own version.
	next := &Manager{Current: "0.5.0", Source: m.Source, Dir: m.Dir}
	if st := next.Status(); st.Available || st.Latest == nil || st.CheckedAt == nil {
		t.Errorf("status after restart = %+v", st)
	}
}

func TestInstallKeepsOldVersionOnFailure(t *testing.T) {
	good := bundle(t, map[string]string{"livingroom": "server 0.5.0", "dashboard/index.html": "new"})
	cases := []struct {
		name string
		data []byte
		sum  string
		want string
	}{
		{"wrong checksum", good, strings.Repeat("0", 64), "checksum"},
		{"wrong version inside", bundle(t, map[string]string{"livingroom": "server 0.4.9", "dashboard/index.html": "new"}), "", "not 0.5.0"},
		{"no dashboard", bundle(t, map[string]string{"livingroom": "server 0.5.0"}), "", "no dashboard"},
		{"path outside the install", bundle(t, map[string]string{"livingroom": "server 0.5.0", "dashboard/../../evil": "x"}), "", "unpacked"},
		{"stray file", bundle(t, map[string]string{"livingroom": "server 0.5.0", "dashboard/index.html": "new", "etc/passwd": "x"}), "", "unexpected file"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			sum := c.sum
			if sum == "" {
				sum = sumOf(c.data)
			}
			m, restarted := installed(t, release(t, "0.5.0", c.data, sum))
			if _, err := m.Check(context.Background()); err != nil {
				t.Fatal(err)
			}
			if err := m.Install(); err != nil {
				t.Fatal(err)
			}
			st := waitIdle(t, m)
			if st.Phase != "" || !strings.Contains(st.Error, c.want) {
				t.Fatalf("status = %+v, want an error about %q", st, c.want)
			}
			select {
			case <-restarted:
				t.Fatal("restarted after a failed install")
			default:
			}
			if got := read(t, m.Exe); got != "old server" {
				t.Errorf("server = %q", got)
			}
			if got := read(t, filepath.Join(m.Dashboard, "index.html")); got != "old dashboard" {
				t.Errorf("dashboard = %q", got)
			}
			for _, leftover := range []string{m.Exe + ".new", m.Dashboard + ".new", filepath.Join(m.Dir, "bundle.tar.gz")} {
				if _, err := os.Stat(leftover); err == nil {
					t.Errorf("%s was left behind", leftover)
				}
			}
			if _, err := os.Stat(filepath.Join(filepath.Dir(m.Dir), "evil")); err == nil {
				t.Error("a file was written outside the install")
			}
		})
	}
}

func TestInstallRefusals(t *testing.T) {
	data := bundle(t, map[string]string{"livingroom": "server 0.5.0", "dashboard/index.html": "new"})

	m, _ := installed(t, release(t, "0.5.0", data, sumOf(data)))
	m.Current = "0.5.0"
	if _, err := m.Check(context.Background()); err != nil {
		t.Fatal(err)
	}
	if err := m.Install(); err == nil {
		t.Error("installed the version that is already running")
	}

	m, _ = installed(t, release(t, "0.5.0", data, sumOf(data)))
	m.Supervised = false
	st, _ := m.Check(context.Background())
	if !st.Available || st.CanInstall || st.Blocked == "" {
		t.Errorf("unsupervised status = %+v", st)
	}
	if err := m.Install(); err == nil {
		t.Error("installed without a supervisor to restart the server")
	}

	m, _ = installed(t, release(t, "0.5.0", data, sumOf(data)))
	m.Source.Arch = "riscv64"
	st, _ = m.Check(context.Background())
	if !st.Available || st.CanInstall || !strings.Contains(st.Blocked, "linux/riscv64") {
		t.Errorf("status without a build = %+v", st)
	}
}

func TestCheckWithoutReleases(t *testing.T) {
	ts := httptest.NewServer(http.NotFoundHandler())
	defer ts.Close()
	m := &Manager{Current: "0.4.0", Source: &Source{Repo: "me/app", API: ts.URL, OS: "linux", Arch: "arm64"}, Dir: t.TempDir()}
	st, err := m.Check(context.Background())
	if err != nil || st.Available || st.CheckError != "" || st.CheckedAt == nil {
		t.Errorf("status = %+v, err = %v", st, err)
	}
}

func TestANudgeLooksSoonForANewerRelease(t *testing.T) {
	var asked atomic.Int32
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		asked.Add(1)
		http.NotFound(w, r)
	}))
	defer ts.Close()
	m := &Manager{
		Current: "0.4.0",
		Source:  &Source{Repo: "me/app", API: ts.URL, OS: "linux", Arch: "arm64"},
		Dir:     t.TempDir(),
		Spread:  time.Millisecond,
	}
	// An older or the same release is not worth a look.
	if m.Nudge("v0.3.9") || m.Nudge("v0.4.0") {
		t.Fatal("a release that is not newer planned a look")
	}
	if !m.Nudge("v0.5.0") {
		t.Fatal("a newer release did not plan a look")
	}
	deadline := time.Now().Add(5 * time.Second)
	for asked.Load() == 0 || m.Status().CheckedAt == nil {
		if time.Now().After(deadline) {
			t.Fatal("the device did not look")
		}
		time.Sleep(10 * time.Millisecond)
	}
	// Once the look is done, the next announcement plans another.
	deadline = time.Now().Add(5 * time.Second)
	for !m.Nudge("v0.5.1") {
		if time.Now().After(deadline) {
			t.Fatal("a later announcement was ignored")
		}
		time.Sleep(10 * time.Millisecond)
	}
	// With no repository there is nothing to look at.
	if (&Manager{Current: "0.4.0"}).Nudge("v9.0.0") {
		t.Fatal("a manager with no source planned a look")
	}
}

func TestNudgesWhileOneWaitsAddNothing(t *testing.T) {
	m := &Manager{Current: "0.4.0", Source: &Source{Repo: "me/app", API: "http://127.0.0.1:1"}, Dir: t.TempDir(), Spread: time.Hour}
	if !m.Nudge("v0.5.0") {
		t.Fatal("the first announcement did not plan a look")
	}
	if m.Nudge("v0.5.0") || m.Nudge("v0.6.0") {
		t.Fatal("a second announcement planned a second look")
	}
}

// While apt is quiet, the status asks systemd whether the helper is still
// there. Asked every second, that must not start a systemctl every second.
func TestQuietSystemUpdateAsksSystemdNowAndThen(t *testing.T) {
	dir := t.TempDir()
	unit := filepath.Join(dir, "unit")
	status := filepath.Join(dir, "status")
	for _, file := range []string{unit, status} {
		if err := os.WriteFile(file, []byte("phase:refreshing\n"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	quiet := time.Now().Add(-time.Minute)
	if err := os.Chtimes(status, quiet, quiet); err != nil {
		t.Fatal(err)
	}
	asked := 0
	answer := "active"
	sys := &System{Unit: "x.service", UnitFile: unit, job: job{StatusFile: status, LogFile: filepath.Join(dir, "log"),
		Systemctl: func(_ context.Context, args ...string) (string, error) {
			if len(args) > 0 && args[0] == "is-active" {
				asked++
			}
			return answer, nil
		}}}
	first := sys.Status()
	if !first.Running {
		t.Skipf("the status file does not read as running here: %+v", first)
	}
	for i := 0; i < 20; i++ {
		if !sys.Status().Running {
			t.Fatal("a running update was reported as stopped")
		}
	}
	if asked != 1 {
		t.Fatalf("systemd was asked %d times for 21 looks at the status", asked)
	}
	// Once the answer is old, systemd is asked again, and a helper that is
	// gone is reported.
	answer = "inactive"
	sys.mu.Lock()
	sys.askedAt = time.Now().Add(-activeFor - time.Second)
	sys.mu.Unlock()
	if st := sys.Status(); st.Running || st.Phase != SystemFailed {
		t.Fatalf("a helper that is gone = %+v", st)
	}
	if asked != 2 {
		t.Fatalf("systemd was asked %d times", asked)
	}
}
