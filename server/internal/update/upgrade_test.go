package update

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestParseUpgradeStatus(t *testing.T) {
	cases := []struct {
		name, text string
		want       UpgradeStatus
	}{
		{"fetching", "phase:downloading\n", UpgradeStatus{Running: true, Phase: SystemDownloading}},
		{"before the first step", "phase:downloading\nphase:installing\ncount:4\n", UpgradeStatus{Running: true, Phase: SystemInstalling}},
		{
			"half way",
			"phase:downloading\nphase:installing\ncount:4\ntask:1:Install every package\ntask:2:Install the TV unit\ntask:3:Mount: a drive\n",
			UpgradeStatus{Running: true, Phase: SystemInstalling, Progress: 0.5, Detail: "Mount: a drive"},
		},
		{"done", "phase:installing\ncount:2\ntask:1:a\ntask:2:b\ndone:0\n", UpgradeStatus{Phase: SystemDone, Progress: 1}},
		{
			"failed",
			"phase:installing\ncount:2\ntask:1:a\ntask:2:b\nerror:b: no space left on device\ndone:2\n",
			UpgradeStatus{Phase: SystemFailed, Progress: 0.5, Error: "B: no space left on device."},
		},
		{"more steps than it counted", "phase:installing\ncount:2\ntask:9:c\n", UpgradeStatus{Running: true, Phase: SystemInstalling, Progress: 1, Detail: "c"}},
		{"nothing", "", UpgradeStatus{}},
	}
	for _, c := range cases {
		var got UpgradeStatus
		parseUpgradeStatus(c.text, &got)
		if got != c.want {
			t.Errorf("%s: got %+v, want %+v", c.name, got, c.want)
		}
	}
}

// device is a machine with the helper installed. Starting its unit calls run,
// in the place of the helper.
type device struct {
	*Upgrade
	mu      sync.Mutex
	started []string
	run     func()
	refuse  bool
}

func (d *device) write(t *testing.T, path, text string) {
	t.Helper()
	if err := os.WriteFile(path, []byte(text), 0o644); err != nil {
		t.Error(err)
	}
}

func (d *device) starts() []string {
	d.mu.Lock()
	defer d.mu.Unlock()
	return append([]string(nil), d.started...)
}

func newDevice(t *testing.T, installed, wanted string) *device {
	t.Helper()
	dir := t.TempDir()
	d := &device{}
	d.Upgrade = &Upgrade{
		Wanted:      wanted,
		UnitFile:    filepath.Join(dir, "unit"),
		VersionFile: filepath.Join(dir, "version"),
		After:       time.Millisecond,
		Look:        time.Millisecond,
		Retry:       5 * time.Millisecond,
		job: job{
			StatusFile: filepath.Join(dir, "status"),
			LogFile:    filepath.Join(dir, "log"),
			Systemctl: func(_ context.Context, args ...string) (string, error) {
				if args[0] == "is-active" {
					return "inactive", nil
				}
				d.mu.Lock()
				defer d.mu.Unlock()
				d.started = append(d.started, args[len(args)-1])
				if d.refuse {
					return "Access denied", errors.New("exit status 1")
				}
				if d.run != nil {
					d.run()
				}
				return "", nil
			},
		},
	}
	d.write(t, d.UnitFile, "")
	if installed != "" {
		d.write(t, d.VersionFile, installed+"\n")
	}
	return d
}

func TestUpgradeIsNeededOnlyForANewerSystem(t *testing.T) {
	cases := []struct {
		installed, wanted string
		needed            bool
		unit              string
	}{
		{"0.16.0", "0.17.0", true, "livingroom-upgrade@0.17.0.service"},
		{"0.16.0", "0.17.0-rc.1", true, "livingroom-upgrade@0.17.0-rc.1.service"},
		// The releases since 0.16.0 only changed the app.
		{"0.16.0", "0.16.0", false, ""},
		// Provisioned from a checkout that is ahead of the last release.
		{"0.16.0+4.gabc1234", "0.16.0", false, ""},
		{"0.16.0+4.gabc1234", "0.17.0", true, "livingroom-upgrade@0.17.0.service"},
		// A build that is ahead of the last release. Its own steps are not
		// published, so there is nothing to upgrade to but the release.
		{"0.16.0", "0.16.0+4.gabc1234", false, ""},
		{"0.15.0", "0.16.0+4.gabc1234", true, "livingroom-upgrade@0.16.0.service"},
		// Somebody went back to an older app. The system stays.
		{"0.17.0", "0.16.0", false, ""},
		// Only the helper was set up, or the file was lost with the power.
		{"", "0.16.0", true, "livingroom-upgrade@0.16.0.service"},
		{"what is this", "0.16.0", true, "livingroom-upgrade@0.16.0.service"},
		// A development build takes the system as it is.
		{"0.16.0", "", false, ""},
		{"", "", false, ""},
	}
	for _, c := range cases {
		d := newDevice(t, c.installed, c.wanted)
		if st := d.Status(); st.Needed != c.needed || st.Wanted != c.wanted || st.Running || st.Error != "" {
			t.Errorf("installed %q, wanted %q: %+v", c.installed, c.wanted, st)
		}
		err := d.Start(context.Background())
		if started := strings.Join(d.starts(), " "); started != c.unit || (err == nil) != c.needed {
			t.Errorf("installed %q, wanted %q: started %q, err %v", c.installed, c.wanted, started, err)
		}
	}
}

func TestAServerUpgradesItsSystemOnItsOwn(t *testing.T) {
	d := newDevice(t, "0.16.0", "0.17.0")
	d.run = func() {
		d.write(t, d.VersionFile, "0.17.0\n")
		d.write(t, d.StatusFile, "phase:downloading\nphase:installing\ncount:1\ntask:1:a\ndone:0\n")
	}
	m := &Manager{Upgrade: d.Upgrade}
	finished := make(chan struct{})
	go func() { m.RunUpgrades(context.Background()); close(finished) }()
	select {
	case <-finished:
	case <-time.After(10 * time.Second):
		t.Fatal("the upgrade did not finish")
	}
	if started := d.starts(); len(started) != 1 || started[0] != "livingroom-upgrade@0.17.0.service" {
		t.Fatalf("started %q", started)
	}
	st := m.Status().Upgrade
	if st.Needed || st.Running || st.Phase != SystemDone || st.Installed != "0.17.0" || st.FinishedAt == nil {
		t.Fatalf("status after the upgrade = %+v", st)
	}
	// There is nothing left to do for the next server.
	(&Manager{Upgrade: d.Upgrade}).RunUpgrades(context.Background())
	if started := d.starts(); len(started) != 1 {
		t.Fatalf("started again: %q", started)
	}
}

func TestAFailedUpgradeIsTriedAgain(t *testing.T) {
	d := newDevice(t, "0.16.0", "0.17.0")
	tries := 0
	d.run = func() {
		tries++
		if tries < 3 {
			d.write(t, d.StatusFile, "phase:downloading\nerror:GitHub could not be reached to fetch the upgrade.\ndone:1\n")
			return
		}
		d.write(t, d.VersionFile, "0.17.0\n")
		d.write(t, d.StatusFile, "phase:installing\ndone:0\n")
	}
	m := &Manager{Upgrade: d.Upgrade}
	if err := m.StartUpgrade(context.Background()); err != nil {
		t.Fatal(err)
	}
	st := m.Status().Upgrade
	if !st.Needed || st.Phase != SystemFailed || st.Error != "GitHub could not be reached to fetch the upgrade." {
		t.Fatalf("status after a failure = %+v", st)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	m.RunUpgrades(ctx)
	if ctx.Err() != nil || tries != 3 {
		t.Fatalf("tried %d times, %v", tries, ctx.Err())
	}
}

// Linux stamps a file with a clock that is a few milliseconds behind, so what a
// quick helper wrote can look older than the moment it was started.
func TestAQuickHelperIsNotTakenForTheLastRun(t *testing.T) {
	d := newDevice(t, "0.16.0", "0.17.0")
	stamp := func(text string, lag time.Duration) {
		d.write(t, d.StatusFile, text)
		at := time.Now().Add(-lag)
		if err := os.Chtimes(d.StatusFile, at, at); err != nil {
			t.Error(err)
		}
	}
	stamp("phase:installing\nerror:a: an old reason\ndone:2\n", time.Second)
	if err := d.Start(context.Background()); err != nil {
		t.Fatal(err)
	}
	if st := d.Status(); !st.Running || st.Error != "" {
		t.Fatalf("status before the helper has said anything = %+v", st)
	}
	stamp("phase:downloading\nerror:a new reason\ndone:1\n", 10*time.Millisecond)
	if st := d.Status(); st.Running || st.Error != "A new reason." {
		t.Fatalf("status of a helper that was done at once = %+v", st)
	}
}

// One that was killed has no last word, and for a while it looks as if it is
// still running. The server that finds it that way starts over, and does not
// wait as it would after a failure of its own.
func TestAnUpgradeThatWasKilledIsStartedOver(t *testing.T) {
	d := newDevice(t, "0.16.0", "0.17.0")
	d.Retry = time.Hour
	d.Since = time.Now()
	d.write(t, d.StatusFile, "phase:installing\ncount:9\ntask:3:a\n")
	// It has been quiet for almost as long as it may be.
	at := time.Now().Add(-quietFor + 50*time.Millisecond)
	if err := os.Chtimes(d.StatusFile, at, at); err != nil {
		t.Fatal(err)
	}
	if st := d.Status(); !st.Running {
		t.Fatalf("status of one that went quiet a moment ago = %+v", st)
	}
	d.run = func() {
		d.write(t, d.VersionFile, "0.17.0\n")
		d.write(t, d.StatusFile, "phase:installing\ndone:0\n")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	(&Manager{Upgrade: d.Upgrade}).RunUpgrades(ctx)
	if started := d.starts(); ctx.Err() != nil || len(started) != 1 {
		t.Fatalf("started %q, %v", started, ctx.Err())
	}
}

// A failure is history once the next server has started, and once somebody has
// put it right with "pnpm provision".
func TestAnOldFailureIsForgotten(t *testing.T) {
	d := newDevice(t, "0.16.0", "0.17.0")
	d.write(t, d.StatusFile, "phase:installing\ndone:2\n")
	d.write(t, d.LogFile, "PLAY [a]\n\nsomething broke\n")
	if st := d.Status(); st.Phase != SystemFailed || st.Error != "something broke" {
		t.Fatalf("status after a failure with no reason = %+v", st)
	}
	// A server that starts after that tries for itself, and does not say what
	// went wrong for the one before it.
	d.Since = time.Now().Add(time.Second)
	if st := d.Status(); st.Phase != "" || st.Error != "" || st.FinishedAt != nil || !st.Needed {
		t.Fatalf("status for the next server = %+v", st)
	}
	d.Since = time.Time{}
	d.write(t, d.VersionFile, "0.17.0\n")
	if st := d.Status(); st.Phase != "" || st.Error != "" || st.Needed {
		t.Fatalf("status once it was put right = %+v", st)
	}
}

func TestAnUpgradeThatIsRefusedSaysSo(t *testing.T) {
	d := newDevice(t, "0.16.0", "0.17.0")
	d.refuse = true
	m := &Manager{Upgrade: d.Upgrade}
	if err := m.StartUpgrade(context.Background()); err == nil {
		t.Fatal("a refused upgrade was reported as started")
	}
	if st := d.Status(); st.Running || st.Phase != SystemFailed || !strings.Contains(st.Error, "not allowed") {
		t.Fatalf("status of a refused upgrade = %+v", st)
	}
	d.refuse = false
	if err := m.StartUpgrade(context.Background()); err != nil {
		t.Fatal(err)
	}
	if st := d.Status(); !st.Running || st.Phase != SystemDownloading || st.Error != "" {
		t.Fatalf("status once it was allowed = %+v", st)
	}
}

// Without the helper there is nothing to start, and the dashboard says what to
// do about it.
func TestAnUpgradeNeedsTheHelper(t *testing.T) {
	d := newDevice(t, "", "0.17.0")
	if err := os.Remove(d.UnitFile); err != nil {
		t.Fatal(err)
	}
	if st := d.Status(); st.Available || !st.Needed {
		t.Fatalf("status without the helper = %+v", st)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
	defer cancel()
	m := &Manager{Upgrade: d.Upgrade}
	m.RunUpgrades(ctx)
	if started := d.starts(); len(started) != 0 {
		t.Fatalf("started %q", started)
	}
}

// An upgrade may restart the server and needs apt to itself, so nothing else
// is started while one runs, and it waits for what is already running.
func TestOneKindOfUpdateAtATime(t *testing.T) {
	dir := t.TempDir()
	packages := &System{Unit: "packages.service", UnitFile: filepath.Join(dir, "unit"), job: job{
		StatusFile: filepath.Join(dir, "status"),
		Systemctl:  func(context.Context, ...string) (string, error) { return "active", nil },
	}}
	d := newDevice(t, "0.16.0", "0.17.0")
	d.write(t, packages.UnitFile, "")
	d.write(t, packages.StatusFile, "phase:refreshing\n")

	data := bundle(t, map[string]string{"livingroom": "server 0.5.0", "dashboard/index.html": "new"})
	m, restarted := installed(t, release(t, "0.5.0", data, sumOf(data)))
	m.System, m.Upgrade = packages, d.Upgrade
	if _, err := m.Check(context.Background()); err != nil {
		t.Fatal(err)
	}

	if err := m.StartUpgrade(context.Background()); err == nil {
		t.Error("the system was upgraded while its packages were being updated")
	}
	d.write(t, packages.StatusFile, "phase:refreshing\ncount:0\ndone:0\n")
	d.run = func() { d.write(t, d.StatusFile, "phase:downloading\n") }
	if err := m.StartUpgrade(context.Background()); err != nil {
		t.Fatal(err)
	}
	if err := m.StartSystem(context.Background()); err == nil {
		t.Error("the packages were updated while the system was being upgraded")
	}
	if st := m.Status(); !st.Available || st.CanInstall || !strings.Contains(st.Blocked, "upgraded") {
		t.Errorf("status during an upgrade = %+v", st)
	}
	if err := m.Install(); err == nil {
		t.Error("the app was updated while the system was being upgraded")
	}
	d.write(t, d.StatusFile, "phase:downloading\ndone:1\n")
	if err := m.Install(); err != nil {
		t.Error(err)
	}
	<-restarted
}

// The notes of a release say which system it was made for, so the dashboard
// can tell beforehand that an update brings an upgrade.
func TestAReleaseSaysWhichSystemItIsFor(t *testing.T) {
	cases := []struct {
		notes, system, next string
	}{
		{"## New\n\n- A thing\n\n<!-- system: 0.17.0 -->\n", "0.17.0", "0.17.0"},
		// It only changes the app, but the device missed the one before it.
		{"- A thing\n<!-- system: 0.16.1 -->", "0.16.1", "0.16.1"},
		{"- A thing\n<!-- system: 0.16.0 -->", "0.16.0", ""},
		{"- A thing\n" + strings.Repeat("- And another\n", 1000) + "<!-- system: 0.17.0 -->", "0.17.0", "0.17.0"},
		{"- A release from before this", "", ""},
	}
	for _, c := range cases {
		ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			_ = json.NewEncoder(w).Encode(map[string]any{"tag_name": "v0.17.0", "body": c.notes})
		}))
		d := newDevice(t, "0.16.0", "0.16.0")
		m := &Manager{Current: "0.16.0", Upgrade: d.Upgrade, Source: &Source{Repo: "me/app", API: ts.URL}, Dir: t.TempDir()}
		st, err := m.Check(context.Background())
		ts.Close()
		if err != nil {
			t.Fatal(err)
		}
		if st.Latest.System != c.system || st.Upgrade.Next != c.next || st.Upgrade.Needed {
			t.Errorf("notes %.40q: system %q, next %q, needed %v", c.notes, st.Latest.System, st.Upgrade.Next, st.Upgrade.Needed)
		}
	}
}
