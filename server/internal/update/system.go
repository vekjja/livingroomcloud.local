package update

import (
	"context"
	"errors"
	"log/slog"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Where provisioning installs the package upgrade helper. The server runs
// without root, so it cannot call apt itself. It asks systemd to start a
// root-owned unit instead, and PolicyKit allows this account to start that
// one unit and nothing else.
const (
	SystemUnit       = "livingroom-system-update.service"
	SystemUnitFile   = "/etc/systemd/system/" + SystemUnit
	SystemStatusFile = "/run/livingroom-update/status"
	SystemLogFile    = "/run/livingroom-update/log"
	rebootFlag       = "/var/run/reboot-required"
)

// System package upgrade phases.
const (
	SystemRefreshing  = "refreshing"
	SystemDownloading = "downloading"
	SystemInstalling  = "installing"
	SystemDone        = "done"
	SystemFailed      = "failed"
)

// SystemStatus is the state of the operating system package upgrade.
type SystemStatus struct {
	// Available is false until provisioning has installed the helper.
	Available bool    `json:"available"`
	Running   bool    `json:"running"`
	Phase     string  `json:"phase"`
	Progress  float64 `json:"progress"`
	// Packages is how many packages this run upgrades. It is -1 until the
	// package lists have been refreshed.
	Packages       int        `json:"packages"`
	Detail         string     `json:"detail,omitempty"`
	Error          string     `json:"error,omitempty"`
	RebootRequired bool       `json:"rebootRequired"`
	FinishedAt     *time.Time `json:"finishedAt,omitempty"`
}

// System starts the helper and reads the progress it writes.
type System struct {
	Unit       string
	UnitFile   string
	StatusFile string
	LogFile    string
	// Systemctl runs systemctl. Tests replace it.
	Systemctl func(ctx context.Context, args ...string) (string, error)

	mu        sync.Mutex
	startedAt time.Time
	// askedAt and wasActive are the last answer from systemd about the
	// unit. While an update runs the dashboard asks for the status every
	// second, and apt can be quiet for a long time; without these each of
	// those questions would start a systemctl of its own.
	askedAt   time.Time
	wasActive bool
}

// activeFor is how long an answer from systemd about the unit is kept.
const activeFor = 3 * time.Second

// NewSystem uses the paths provisioning installs.
func NewSystem() *System {
	return &System{
		Unit:       SystemUnit,
		UnitFile:   SystemUnitFile,
		StatusFile: SystemStatusFile,
		LogFile:    SystemLogFile,
		Systemctl:  systemctl,
	}
}

func systemctl(ctx context.Context, args ...string) (string, error) {
	out, err := exec.CommandContext(ctx, "systemctl", args...).CombinedOutput()
	return strings.TrimSpace(string(out)), err
}

func (s *System) available() bool {
	_, err := os.Stat(s.UnitFile)
	return err == nil
}

// Start begins a package upgrade. It returns as soon as systemd accepts it.
func (s *System) Start(ctx context.Context) error {
	if !s.available() {
		return errors.New("system updates are not set up on this machine")
	}
	if s.Status().Running {
		return errors.New("a system update is already running")
	}
	started := time.Now()
	if out, err := s.Systemctl(ctx, "--no-ask-password", "--no-block", "start", s.Unit); err != nil {
		slog.Warn("📦 could not start the system update", "err", err, "output", out)
		return errors.New("this server is not allowed to start a system update")
	}
	s.mu.Lock()
	s.startedAt = started
	s.askedAt = time.Time{}
	s.mu.Unlock()
	slog.Info("📦 system update started")
	return nil
}

// Status reads the helper's progress file.
func (s *System) Status() SystemStatus {
	st := SystemStatus{Available: s.available(), Packages: -1}
	if _, err := os.Stat(rebootFlag); err == nil {
		st.RebootRequired = true
	}
	if !st.Available {
		return st
	}
	s.mu.Lock()
	startedAt := s.startedAt
	s.mu.Unlock()

	info, statErr := os.Stat(s.StatusFile)
	// systemd has accepted the job but the helper has not cleared the last
	// run's file yet. Report the new run, not the old result.
	if !startedAt.IsZero() && time.Since(startedAt) < 15*time.Second &&
		(statErr != nil || info.ModTime().Before(startedAt)) {
		st.Running, st.Phase = true, SystemRefreshing
		return st
	}
	if statErr != nil {
		return st
	}
	b, err := os.ReadFile(s.StatusFile)
	if err != nil {
		return st
	}
	parseSystemStatus(string(b), &st)
	switch {
	case st.Running && time.Since(info.ModTime()) > 20*time.Second && !s.active():
		// The file says a run is in progress, but systemd has no such job:
		// the helper was killed before it could write its result.
		st.Running, st.Phase = false, SystemFailed
		st.Error = "The system update stopped before it finished."
	case !st.Running:
		at := info.ModTime()
		st.FinishedAt = &at
		if st.Phase == SystemFailed {
			st.Error = s.failure()
		}
	}
	return st
}

func (s *System) active() bool {
	s.mu.Lock()
	if !s.askedAt.IsZero() && time.Since(s.askedAt) < activeFor {
		active := s.wasActive
		s.mu.Unlock()
		return active
	}
	s.mu.Unlock()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	out, _ := s.Systemctl(ctx, "is-active", s.Unit)
	active := out == "activating" || out == "active"
	s.mu.Lock()
	s.askedAt, s.wasActive = time.Now(), active
	s.mu.Unlock()
	return active
}

// failure is the last thing apt said, which is usually the reason.
func (s *System) failure() string {
	const fallback = "The system update failed."
	b, err := os.ReadFile(s.LogFile)
	if err != nil {
		return fallback
	}
	lines := strings.Split(strings.TrimSpace(string(b)), "\n")
	for i := len(lines) - 1; i >= 0; i-- {
		if line := strings.TrimSpace(lines[i]); line != "" {
			return clip(line, 300)
		}
	}
	return fallback
}

// parseSystemStatus reads the helper's progress lines:
//
//	phase:refreshing
//	count:12
//	phase:installing
//	dlstatus:3:41.6667:Retrieving file 3 of 12
//	pmstatus:libc6:55.0000:Unpacking libc6 (arm64)
//	done:0
//
// The dlstatus and pmstatus lines come from apt itself (APT::Status-Fd).
// Their percentage covers the whole download or the whole install.
func parseSystemStatus(text string, st *SystemStatus) {
	st.Running = false
	for _, line := range strings.Split(text, "\n") {
		kind, rest, ok := strings.Cut(strings.TrimSpace(line), ":")
		if !ok {
			continue
		}
		switch kind {
		case "phase":
			st.Running, st.Phase, st.Detail = true, rest, ""
			if rest == SystemRefreshing {
				st.Progress = 0
			}
		case "count":
			if n, err := strconv.Atoi(rest); err == nil {
				st.Packages = n
			}
		case "dlstatus", "pmstatus":
			fields := strings.SplitN(rest, ":", 3)
			if len(fields) < 2 {
				continue
			}
			pct, err := strconv.ParseFloat(fields[1], 64)
			if err != nil {
				continue
			}
			pct = max(0, min(100, pct)) / 100
			// Downloading is the first 40% of the bar, installing the rest.
			if kind == "dlstatus" {
				st.Phase, st.Progress = SystemDownloading, 0.05+pct*0.35
			} else {
				st.Phase, st.Progress = SystemInstalling, 0.40+pct*0.60
			}
			if len(fields) == 3 {
				st.Detail = strings.TrimSpace(fields[2])
			}
		case "done":
			st.Running, st.Detail = false, ""
			if rest == "0" {
				st.Phase, st.Progress = SystemDone, 1
			} else {
				st.Phase = SystemFailed
			}
		}
	}
}
