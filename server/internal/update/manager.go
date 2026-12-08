package update

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"math/rand/v2"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

// CheckInterval is how often the server looks for a release on its own:
// twice a day.
const CheckInterval = 12 * time.Hour

// Install phases, in order. An empty phase means nothing is being installed.
const (
	PhaseDownloading = "downloading"
	PhaseVerifying   = "verifying"
	PhaseInstalling  = "installing"
	PhaseRestarting  = "restarting"
)

// Status is what the dashboard shows about updates.
type Status struct {
	Current    string     `json:"current"`
	Latest     *Release   `json:"latest,omitempty"`
	Available  bool       `json:"available"`
	CanInstall bool       `json:"canInstall"`
	Blocked    string     `json:"blocked,omitempty"`
	CheckedAt  *time.Time `json:"checkedAt,omitempty"`
	Checking   bool       `json:"checking"`
	CheckError string     `json:"checkError,omitempty"`
	Phase      string     `json:"phase"`
	Progress   float64    `json:"progress"`
	Error      string     `json:"error,omitempty"`
	// System is the operating system's packages, and Upgrade the system
	// around the server as a release needs it.
	System  SystemStatus  `json:"system"`
	Upgrade UpgradeStatus `json:"upgrade"`
}

// Manager checks for releases and installs them.
type Manager struct {
	// Current is the running version.
	Current string
	// Source is nil when no repository is configured; nothing is checked.
	Source *Source
	// Exe is the running server binary and Dashboard the built UI folder.
	// An install replaces both.
	Exe       string
	Dashboard string
	// Dir holds the download in progress and the saved result of the last check.
	Dir string
	// Supervised is true when something restarts the server after it exits.
	Supervised bool
	// Restart ends this process so the new binary starts.
	Restart func()
	// Smoke runs a freshly unpacked binary and returns the version it prints.
	Smoke   func(ctx context.Context, exe string) (string, error)
	System  *System
	Upgrade *Upgrade
	// Spread is how long a device may wait after hearing about a release
	// before it looks. Each waits a random part of it, so they do not all
	// ask GitHub at the same moment. Zero means NudgeSpread.
	Spread time.Duration

	mu       sync.Mutex
	loaded   bool
	saved    savedCheck
	checking bool
	checkErr string
	phase    string
	progress float64
	err      string
	// nudged is set while a look that a release announcement asked for is
	// waiting its turn.
	nudged bool
}

// NudgeSpread is how long devices take, between them, to look for a release
// they were told about.
const NudgeSpread = 2 * time.Minute

// Nudge is word that a release was just published, with its tag. A release
// that is not newer than this one changes nothing. Otherwise the device
// looks soon, after a random wait within Spread, and the dashboard offers
// the update as it would after any other look. It reports whether a look
// was planned: a second word while one is waiting adds nothing.
func (m *Manager) Nudge(tag string) bool {
	if m.Source == nil {
		return false
	}
	if tag != "" && !Newer(tag, m.Current) {
		return false
	}
	m.mu.Lock()
	if m.nudged {
		m.mu.Unlock()
		return false
	}
	m.nudged = true
	spread := m.Spread
	if spread <= 0 {
		spread = NudgeSpread
	}
	m.mu.Unlock()
	wait := time.Duration(rand.Int64N(int64(spread) + 1))
	slog.Info("⬆️ a release was announced; looking soon", "tag", tag, "in", wait.Round(time.Second).String())
	time.AfterFunc(wait, func() {
		ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
		defer cancel()
		_, _ = m.Check(ctx)
		m.mu.Lock()
		m.nudged = false
		m.mu.Unlock()
	})
	return true
}

// savedCheck survives a restart, so the dashboard still knows about a
// release without asking GitHub again.
type savedCheck struct {
	Latest    *Release  `json:"latest,omitempty"`
	CheckedAt time.Time `json:"checkedAt"`
}

func (m *Manager) statePath() string { return filepath.Join(m.Dir, "update.json") }

func (m *Manager) load() {
	if m.loaded {
		return
	}
	m.loaded = true
	b, err := os.ReadFile(m.statePath())
	if err != nil {
		return
	}
	_ = json.Unmarshal(b, &m.saved)
}

func (m *Manager) save() {
	b, err := json.MarshalIndent(m.saved, "", "  ")
	if err != nil {
		return
	}
	if err := os.MkdirAll(m.Dir, 0o755); err != nil {
		slog.Warn("⬆️ could not save the update check", "err", err)
		return
	}
	tmp := m.statePath() + ".tmp"
	if err := os.WriteFile(tmp, b, 0o644); err == nil {
		err = os.Rename(tmp, m.statePath())
		if err != nil {
			slog.Warn("⬆️ could not save the update check", "err", err)
		}
	}
}

// Status is a copy of the current state.
func (m *Manager) Status() Status {
	var upgrade UpgradeStatus
	if m.Upgrade != nil {
		upgrade = m.Upgrade.Status()
	}
	m.mu.Lock()
	m.load()
	st := Status{
		Current:    m.Current,
		Checking:   m.checking,
		CheckError: m.checkErr,
		Phase:      m.phase,
		Progress:   m.progress,
		Error:      m.err,
	}
	if m.saved.Latest != nil {
		latest := *m.saved.Latest
		st.Latest = &latest
		st.Available = Newer(latest.Version, m.Current)
		if st.Available && behind(upgrade.Installed, latest.System) {
			upgrade.Next = latest.System
		}
	}
	if !m.saved.CheckedAt.IsZero() {
		at := m.saved.CheckedAt
		st.CheckedAt = &at
	}
	st.Blocked = m.blocked(st.Latest, upgrade.Running)
	st.CanInstall = st.Available && st.Blocked == ""
	st.Upgrade = upgrade
	m.mu.Unlock()
	if m.System != nil {
		st.System = m.System.Status()
	}
	return st
}

// blocked says why a release cannot be installed from the dashboard.
func (m *Manager) blocked(latest *Release, upgrading bool) string {
	switch {
	case m.Source == nil:
		return "Updates are not set up on this server."
	case !m.Supervised || m.Restart == nil:
		return "This server was not started by systemd, so it cannot restart itself after an update."
	case m.Exe == "" || m.Dashboard == "":
		return "This server does not know where it is installed."
	case latest != nil && (latest.Bundle == nil || latest.Sums == nil):
		return fmt.Sprintf("Version %s has no build for this machine (%s/%s).", latest.Version, m.Source.OS, m.Source.Arch)
	case upgrading:
		// It may restart the server, which would cut an install short.
		return Sentence(errUpgrading)
	}
	return ""
}

// Run checks on a schedule until ctx ends. The first check waits a minute so
// a restart loop cannot hammer GitHub, and waits longer when a recent check
// is already saved.
func (m *Manager) Run(ctx context.Context) {
	if m.Source == nil {
		return
	}
	m.mu.Lock()
	m.load()
	last := m.saved.CheckedAt
	m.mu.Unlock()
	wait := time.Minute
	if since := time.Since(last); !last.IsZero() && since >= 0 && since < CheckInterval {
		wait = CheckInterval - since
	}
	timer := time.NewTimer(wait)
	defer timer.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-timer.C:
			checkCtx, cancel := context.WithTimeout(ctx, time.Minute)
			_, _ = m.Check(checkCtx)
			cancel()
			timer.Reset(CheckInterval)
		}
	}
}

// Check asks GitHub for the latest release now.
func (m *Manager) Check(ctx context.Context) (Status, error) {
	if m.Source == nil {
		return m.Status(), errors.New("updates are not set up on this server")
	}
	m.mu.Lock()
	if m.checking {
		m.mu.Unlock()
		return m.Status(), nil
	}
	m.checking = true
	m.mu.Unlock()

	rel, err := m.Source.Latest(ctx)

	m.mu.Lock()
	m.load()
	m.checking = false
	switch {
	case errors.Is(err, ErrNoRelease):
		m.checkErr = ""
		m.saved = savedCheck{CheckedAt: time.Now()}
		m.save()
		err = nil
		slog.Info("⬆️ no release has been published", "repo", m.Source.Repo)
	case err != nil:
		m.checkErr = "Could not reach GitHub to look for updates."
		slog.Warn("⬆️ update check failed", "repo", m.Source.Repo, "err", err)
	default:
		// A fresh look also clears the reason the last install failed.
		m.checkErr, m.err = "", ""
		m.saved = savedCheck{Latest: &rel, CheckedAt: time.Now()}
		m.save()
		slog.Info("⬆️ update check", "installed", m.Current, "latest", rel.Version, "available", Newer(rel.Version, m.Current))
	}
	m.mu.Unlock()
	return m.Status(), err
}

// Install downloads the latest release and replaces the running server with
// it. It returns once the work has started; Status reports the rest.
func (m *Manager) Install() error {
	st := m.Status()
	if !st.Available {
		return errors.New("there is no newer version to install")
	}
	if st.Blocked != "" {
		return errors.New(st.Blocked)
	}
	m.mu.Lock()
	if m.phase != "" {
		m.mu.Unlock()
		return errors.New("an update is already being installed")
	}
	m.phase, m.progress, m.err = PhaseDownloading, 0, ""
	rel := *m.saved.Latest
	m.mu.Unlock()

	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 30*time.Minute)
		defer cancel()
		slog.Info("⬆️ installing update", "from", m.Current, "to", rel.Version)
		if err := m.install(ctx, rel); err != nil {
			slog.Error("⬆️ update failed", "version", rel.Version, "err", err)
			m.mu.Lock()
			m.phase, m.progress, m.err = "", 0, Sentence(err)
			m.mu.Unlock()
			return
		}
		slog.Info("⬆️ update installed; restarting", "version", rel.Version)
		// Leave the "restarting" state up long enough for a dashboard to read it.
		time.Sleep(1500 * time.Millisecond)
		m.Restart()
	}()
	return nil
}

func (m *Manager) setPhase(phase string, progress float64) {
	m.mu.Lock()
	m.phase, m.progress = phase, progress
	m.mu.Unlock()
}

func (m *Manager) install(ctx context.Context, rel Release) error {
	if err := os.MkdirAll(m.Dir, 0o755); err != nil {
		return fmt.Errorf("could not prepare the download folder: %w", err)
	}
	bundle := filepath.Join(m.Dir, "bundle.tar.gz")
	defer os.Remove(bundle)

	sum, err := m.download(ctx, rel.Bundle, bundle)
	if err != nil {
		return fmt.Errorf("the download failed: %w", err)
	}

	m.setPhase(PhaseVerifying, 0)
	want, err := m.expectedSum(ctx, rel)
	if err != nil {
		return err
	}
	if !strings.EqualFold(sum, want) {
		return errors.New("the download did not match its checksum and was discarded")
	}

	m.setPhase(PhaseInstalling, 0)
	// The new files are unpacked beside the ones they replace, so each swap
	// is a rename on one disk and cannot leave a half-copied server.
	exeNew, dashNew := m.Exe+".new", m.Dashboard+".new"
	defer os.Remove(exeNew)
	defer os.RemoveAll(dashNew)
	if err := unpack(bundle, exeNew, dashNew); err != nil {
		return fmt.Errorf("the update could not be unpacked: %w", err)
	}
	if m.Smoke != nil {
		got, err := m.Smoke(ctx, exeNew)
		if err != nil {
			return fmt.Errorf("the new server does not run on this machine: %w", err)
		}
		if got != rel.Version {
			return fmt.Errorf("the download is version %q, not %s", got, rel.Version)
		}
	}
	undoDash, err := swap(m.Dashboard, dashNew)
	if err != nil {
		return fmt.Errorf("the dashboard could not be replaced: %w", err)
	}
	if _, err := swap(m.Exe, exeNew); err != nil {
		undoDash()
		return fmt.Errorf("the server could not be replaced: %w", err)
	}
	m.setPhase(PhaseRestarting, 0)
	return nil
}

// RunVersion is the default Smoke: it asks a server binary for its version.
func RunVersion(ctx context.Context, exe string) (string, error) {
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	out, err := exec.CommandContext(ctx, exe, "-version").Output()
	if err != nil {
		return "", err
	}
	return strings.TrimSpace(string(out)), nil
}

// swap puts next where current is and keeps the old one as ".previous".
// undo puts the old one back.
func swap(current, next string) (undo func(), err error) {
	previous := current + ".previous"
	if err := os.RemoveAll(previous); err != nil {
		return nil, err
	}
	had := true
	if err := os.Rename(current, previous); err != nil {
		if !errors.Is(err, os.ErrNotExist) {
			return nil, err
		}
		had = false
	}
	if err := os.Rename(next, current); err != nil {
		if had {
			_ = os.Rename(previous, current)
		}
		return nil, err
	}
	return func() {
		_ = os.RemoveAll(current)
		if had {
			_ = os.Rename(previous, current)
		}
	}, nil
}

// Sentence turns an error into a line the dashboard can show as it is.
func Sentence(err error) string {
	text := strings.TrimSpace(err.Error())
	if text == "" {
		return "Something went wrong."
	}
	if c := text[0]; c >= 'a' && c <= 'z' {
		text = string(c-'a'+'A') + text[1:]
	}
	if last := text[len(text)-1]; last != '.' && last != '!' && last != '?' {
		text += "."
	}
	return text
}
