package update

import (
	"context"
	"errors"
	"log/slog"
	"os"
	"strconv"
	"strings"
	"time"
)

// SystemVersion is the release whose system this server was built for: the
// packages, units, and settings around it. It is older than the server itself
// when the releases since then only changed the app. A release build sets it
// with -ldflags. Without it the server takes the system as it finds it.
var SystemVersion = ""

// Where provisioning installs the system upgrade helper. The unit is started
// with the release to upgrade to after the "@".
const (
	UpgradeUnit        = "livingroom-upgrade@"
	UpgradeUnitFile    = "/etc/systemd/system/" + UpgradeUnit + ".service"
	UpgradeStatusFile  = "/run/livingroom-upgrade/status"
	UpgradeLogFile     = "/run/livingroom-upgrade/log"
	UpgradeVersionFile = "/etc/livingroom/system-version"
)

// UpgradeStatus is the state of the system around the server.
type UpgradeStatus struct {
	// Available is false until provisioning has installed the helper.
	Available bool `json:"available"`
	// Installed is the release the system is from, and Wanted the one whose
	// system this server was built for. Needed is true when Installed is
	// behind.
	Installed string `json:"installed,omitempty"`
	Wanted    string `json:"wanted,omitempty"`
	Needed    bool   `json:"needed"`
	// Next is the system the latest release comes with, when installing that
	// release brings an upgrade.
	Next     string  `json:"next,omitempty"`
	Running  bool    `json:"running"`
	Phase    string  `json:"phase"`
	Progress float64 `json:"progress"`
	// Detail is the step an upgrade is at.
	Detail     string     `json:"detail,omitempty"`
	Error      string     `json:"error,omitempty"`
	FinishedAt *time.Time `json:"finishedAt,omitempty"`
}

// Upgrade brings the system around the server up to a release. Not every
// release needs it: most change only the app.
type Upgrade struct {
	Wanted      string
	UnitFile    string
	VersionFile string
	// After is how long a server that just started waits before it starts an
	// upgrade, Look how often it looks at one that is running, and Retry how
	// long it leaves one that failed, which doubles each time.
	After, Look, Retry time.Duration
	// Since is when this server started.
	Since time.Time
	job

	// refused is why the last upgrade did not even start.
	refused string
}

// NewUpgrade uses the paths provisioning installs.
func NewUpgrade() *Upgrade {
	return &Upgrade{
		Wanted:      SystemVersion,
		UnitFile:    UpgradeUnitFile,
		VersionFile: UpgradeVersionFile,
		// A dashboard that waited for the restart is back by then.
		After: 10 * time.Second,
		Look:  5 * time.Second,
		Retry: 30 * time.Minute,
		Since: time.Now(),
		job:   job{StatusFile: UpgradeStatusFile, LogFile: UpgradeLogFile, Systemctl: systemctl},
	}
}

func (u *Upgrade) available() bool {
	_, err := os.Stat(u.UnitFile)
	return err == nil
}

// installed is the release the system is from. It is empty on a device that
// was set up before anybody kept count, or that only got the helper.
func (u *Upgrade) installed() string {
	b, err := os.ReadFile(u.VersionFile)
	if err != nil {
		return ""
	}
	version := strings.TrimSpace(string(b))
	if _, ok := Parse(version); !ok {
		return ""
	}
	return version
}

// behind reports whether a system from the installed release is older than
// the given one.
func behind(installed, wanted string) bool {
	if installed == "" {
		installed = "0.0.0"
	}
	return Newer(wanted, installed)
}

// release is the published release to upgrade to. A build from a few commits
// after a release asks for that release.
func (u *Upgrade) release() string {
	version, _, _ := strings.Cut(u.Wanted, "+")
	return version
}

var (
	errRefused   = errors.New("this server is not allowed to start a system upgrade")
	errUpgrading = errors.New("the system is being upgraded, which takes a few minutes")
)

// Start begins an upgrade to the system this server was built for. It returns
// as soon as systemd accepts it.
func (u *Upgrade) Start(ctx context.Context) error {
	if !u.available() {
		return errors.New("system upgrades are not set up on this machine")
	}
	switch st := u.Status(); {
	case st.Running:
		return errors.New("the system is already being upgraded")
	case !st.Needed:
		return errors.New("the system is already up to date")
	}
	out, err := u.begin(ctx, UpgradeUnit+u.release()+".service")
	u.mu.Lock()
	defer u.mu.Unlock()
	if err != nil {
		slog.Warn("🧰 could not start the system upgrade", "to", u.Wanted, "err", err, "output", out)
		u.refused = Sentence(errRefused)
		return errRefused
	}
	u.refused = ""
	slog.Info("🧰 system upgrade started", "to", u.Wanted)
	return nil
}

// Status reads which system the device has, and the helper's progress file.
func (u *Upgrade) Status() UpgradeStatus {
	st := UpgradeStatus{Available: u.available(), Installed: u.installed(), Wanted: u.Wanted}
	st.Needed = behind(st.Installed, st.Wanted)
	if !st.Available {
		return st
	}
	text, at, starting := u.report()
	if starting {
		st.Running, st.Phase = true, SystemDownloading
		return st
	}
	if !at.IsZero() {
		parseUpgradeStatus(text, &st)
		switch {
		case st.Running && u.gone(UpgradeUnit+"*", at):
			st.Running, st.Phase, st.Detail = false, SystemFailed, ""
			st.Error = "The system upgrade stopped before it finished."
		case !st.Running:
			st.FinishedAt = &at
			if st.Phase == SystemFailed && st.Error == "" {
				if st.Error = u.lastWords(); st.Error == "" {
					st.Error = "The system upgrade failed."
				}
			}
		}
	}
	if st.Running {
		return st
	}
	u.mu.Lock()
	refused := u.refused
	u.mu.Unlock()
	stale := false
	switch {
	case st.Needed && refused != "":
		st.Phase, st.Error = SystemFailed, refused
	case st.Phase == SystemFailed:
		// Somebody has seen to it since, from a computer. Or it was the
		// server before this one that failed, maybe at another release, and
		// this one is about to try for itself.
		stale = !st.Needed || at.Before(u.Since)
	case st.Phase == SystemDone:
		// That was to an older release.
		stale = st.Needed
	}
	if stale {
		st.Phase, st.Error, st.Progress, st.FinishedAt = "", "", 0, nil
	}
	return st
}

// parseUpgradeStatus reads the helper's progress lines:
//
//	phase:downloading
//	phase:installing
//	count:52
//	task:17:Install the USB drive unit
//	error:Install the TV unit: No space left on device
//	done:2
func parseUpgradeStatus(text string, st *UpgradeStatus) {
	st.Running = false
	steps := 0
	for _, line := range strings.Split(text, "\n") {
		kind, rest, ok := strings.Cut(strings.TrimSpace(line), ":")
		if !ok {
			continue
		}
		switch kind {
		case "phase":
			st.Running, st.Phase, st.Detail = true, rest, ""
		case "count":
			if n, err := strconv.Atoi(rest); err == nil {
				steps = n
			}
		case "task":
			number, name, _ := strings.Cut(rest, ":")
			st.Detail = name
			// The step it is at has started. The ones before it are done.
			if n, err := strconv.Atoi(number); err == nil && n > 0 && steps > 0 {
				st.Progress = min(1, float64(n-1)/float64(steps))
			}
		case "error":
			st.Error = Sentence(errors.New(rest))
		case "done":
			st.Running, st.Detail = false, ""
			if rest == "0" {
				st.Phase, st.Progress, st.Error = SystemDone, 1, ""
			} else {
				st.Phase = SystemFailed
			}
		}
	}
}

// StartUpgrade begins a system upgrade, unless the app or the packages are
// being updated. An upgrade may restart the server, and needs apt to itself.
func (m *Manager) StartUpgrade(ctx context.Context) error {
	if m.Upgrade == nil {
		return errors.New("system upgrades are not set up on this machine")
	}
	m.mu.Lock()
	installing := m.phase != ""
	m.mu.Unlock()
	if installing {
		return errors.New("an update is being installed")
	}
	if m.System != nil && m.System.Status().Running {
		return errors.New("the system packages are being updated")
	}
	return m.Upgrade.Start(ctx)
}

// StartSystem begins a package upgrade, unless the system is being upgraded.
func (m *Manager) StartSystem(ctx context.Context) error {
	if m.upgrading() {
		return errUpgrading
	}
	return m.System.Start(ctx)
}

func (m *Manager) upgrading() bool {
	return m.Upgrade != nil && m.Upgrade.Status().Running
}

// RunUpgrades brings the system up to what this server was built for, and
// returns once it is. It asks nobody: whoever installed the release asked for
// all of it. An upgrade that did not work out, as when the device is offline,
// is tried again, less and less often.
func (m *Manager) RunUpgrades(ctx context.Context) {
	u := m.Upgrade
	if u == nil || u.Wanted == "" {
		return
	}
	wait, retry := u.After, u.Retry
	running := false
	for {
		select {
		case <-ctx.Done():
			return
		case <-time.After(wait):
		}
		st := u.Status()
		if st.Running {
			// Started here, from the dashboard, or by the server before
			// this one: an upgrade may restart the server half way.
			running, wait = true, u.Look
			continue
		}
		if running {
			running = false
			if st.Phase == SystemFailed {
				slog.Warn("🧰 system upgrade failed", "to", u.Wanted, "err", st.Error, "again_in", retry.String())
				wait, retry = retry, min(2*retry, CheckInterval)
				continue
			}
			if !st.Needed {
				slog.Info("🧰 system upgraded", "to", st.Installed)
			}
			// Otherwise it was cut short before this server started, and
			// only looked as if it was still running.
		}
		if !st.Needed {
			return
		}
		if !st.Available {
			// Provisioning has to set this up first, from a computer.
			wait = 120 * u.Look
			continue
		}
		switch err := m.StartUpgrade(ctx); {
		case err == nil:
			wait = u.Look
		case errors.Is(err, errRefused):
			wait, retry = retry, min(2*retry, CheckInterval)
		default:
			// An update has to finish first.
			wait = 12 * u.Look
		}
	}
}
