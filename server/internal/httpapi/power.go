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

// Where provisioning installs the unit that reboots the machine. The server
// runs without root, so it cannot reboot the machine itself. It asks systemd
// to start that root-owned unit instead, and PolicyKit allows this account
// to start it.
const (
	rebootUnit     = "livingroom-reboot.service"
	rebootUnitFile = "/etc/systemd/system/" + rebootUnit
)

// rebootHost returns as soon as systemd accepts the job. The unit waits a
// moment before it reboots, so the answer still reaches the dashboard.
func rebootHost(ctx context.Context) error {
	if _, err := os.Stat(rebootUnitFile); err != nil {
		return errors.New("restarting is not set up on this machine")
	}
	out, err := exec.CommandContext(ctx, "systemctl", "--no-ask-password", "--no-block", "start", rebootUnit).CombinedOutput()
	if err != nil {
		slog.Warn("🔄 could not start the restart", "err", err, "output", strings.TrimSpace(string(out)))
		return errors.New("this server is not allowed to restart the machine")
	}
	return nil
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
