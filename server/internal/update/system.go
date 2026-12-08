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

// Where provisioning installs the package upgrade helper.
const (
	SystemUnit       = "livingroom-system-update.service"
	SystemUnitFile   = "/etc/systemd/system/" + SystemUnit
	SystemStatusFile = "/run/livingroom-update/status"
	SystemLogFile    = "/run/livingroom-update/log"
	rebootFlag       = "/var/run/reboot-required"
)

// Phases of a package upgrade, and of a system upgrade, which has no
// refreshing.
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

// System upgrades the operating system's packages with apt.
type System struct {
	Unit     string
	UnitFile string
	job
}

// NewSystem uses the paths provisioning installs.
func NewSystem() *System {
	return &System{
		Unit:     SystemUnit,
		UnitFile: SystemUnitFile,
		job:      job{StatusFile: SystemStatusFile, LogFile: SystemLogFile, Systemctl: systemctl},
	}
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
	if out, err := s.begin(ctx, s.Unit); err != nil {
		slog.Warn("📦 could not start the system update", "err", err, "output", out)
		return errors.New("this server is not allowed to start a system update")
	}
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
	text, at, starting := s.report()
	if starting {
		st.Running, st.Phase = true, SystemRefreshing
		return st
	}
	if at.IsZero() {
		return st
	}
	parseSystemStatus(text, &st)
	switch {
	case st.Running && s.gone(s.Unit, at):
		st.Running, st.Phase = false, SystemFailed
		st.Error = "The system update stopped before it finished."
	case !st.Running:
		st.FinishedAt = &at
		if st.Phase == SystemFailed {
			// The last thing apt said is usually the reason.
			if st.Error = s.lastWords(); st.Error == "" {
				st.Error = "The system update failed."
			}
		}
	}
	return st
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
