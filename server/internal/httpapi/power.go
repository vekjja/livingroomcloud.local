package httpapi

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/exec"
	"strings"
)

// The units provisioning installs to reboot the machine and to power it off.
// The server runs without root, so it can do neither itself. It asks systemd
// to start a root-owned unit instead, and PolicyKit allows this account to
// start those two.
const (
	rebootUnit   = "livingroom-reboot.service"
	powerOffUnit = "livingroom-poweroff.service"
	unitFolder   = "/etc/systemd/system/"
)

// startPowerUnit returns as soon as systemd accepts the job. The unit waits
// a moment before it acts, so the answer still reaches the dashboard. `verb`
// is what the unit does, for the messages: "restart" or "shut down".
func startPowerUnit(ctx context.Context, unit, verb string) error {
	if _, err := os.Stat(unitFolder + unit); err != nil {
		if verb == "restart" {
			return errors.New("restarting is not set up on this machine")
		}
		return errors.New("shutting down is not set up on this machine")
	}
	out, err := exec.CommandContext(ctx, "systemctl", "--no-ask-password", "--no-block", "start", unit).CombinedOutput()
	if err != nil {
		slog.Warn("🔄 could not start the "+verb, "err", err, "output", strings.TrimSpace(string(out)))
		return errors.New("this server is not allowed to " + verb + " the machine")
	}
	return nil
}

func rebootHost(ctx context.Context) error {
	return startPowerUnit(ctx, rebootUnit, "restart")
}

// powerOffHost shuts the machine down the way "systemctl poweroff" does:
// every service is stopped in order, the disks are written out and
// unmounted, and then the power goes off.
func powerOffHost(ctx context.Context) error {
	return startPowerUnit(ctx, powerOffUnit, "shut down")
}

func (s *Server) restartDevice(w http.ResponseWriter, r *http.Request) {
	if s.Reboot == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "restarting is not set up on this machine"})
		return
	}
	if err := s.Reboot(r.Context()); err != nil {
		slog.Warn("🔄 restart refused", "client", clientIP(r), "err", err)
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": err.Error()})
		return
	}
	slog.Info("🔄 restarting the machine", "client", clientIP(r))
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) shutDownDevice(w http.ResponseWriter, r *http.Request) {
	if s.PowerOff == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "shutting down is not set up on this machine"})
		return
	}
	if err := s.PowerOff(r.Context()); err != nil {
		slog.Warn("⏻ shutdown refused", "client", clientIP(r), "err", err)
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": err.Error()})
		return
	}
	slog.Info("⏻ shutting the machine down", "client", clientIP(r))
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}
