package httpapi

import (
	"context"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"time"

	"livingroom.cloud/server/internal/system"
	"livingroom.cloud/server/internal/update"
)

// RestartExitCode is what the server exits with after installing an update.
// It is not zero because the systemd unit restarts the server on failure
// only, and a clean exit would leave it stopped.
const RestartExitCode = 75

func newUpdates(layout Layout, data, dashboard string, restart func()) *update.Manager {
	m := &update.Manager{
		Current:   system.Version,
		Dashboard: dashboard,
		Dir:       filepath.Join(data, "updates"),
		Restart:   restart,
		Smoke:     update.RunVersion,
		System:    update.NewSystem(),
		Upgrade:   update.NewUpgrade(),
		// systemd sets this for every service it starts. Without a
		// supervisor, exiting to restart would just stop the server.
		Supervised: os.Getenv("INVOCATION_ID") != "",
	}
	if exe, err := os.Executable(); err == nil {
		if resolved, err := filepath.EvalSymlinks(exe); err == nil {
			exe = resolved
		}
		m.Exe = exe
	}
	if layout.UpdateRepo != "" {
		m.Source = &update.Source{
			Repo:   layout.UpdateRepo,
			Token:  layout.UpdateToken,
			API:    layout.UpdateAPI,
			OS:     runtime.GOOS,
			Arch:   runtime.GOARCH,
			Client: &http.Client{Timeout: 30 * time.Minute},
		}
	}
	return m
}

// RestartRequested is closed when the server should exit with
// RestartExitCode so its supervisor starts the newly installed version.
func (s *Server) RestartRequested() <-chan struct{} { return s.restart }

func (s *Server) requestRestart() {
	s.restartOnce.Do(func() { close(s.restart) })
}

func (s *Server) updateStatus(w http.ResponseWriter, r *http.Request) {
	writePolledJSON(w, r, s.Updates.Status())
}

// updateCheck looks for a release now. A failed check still answers 200:
// the status carries the reason next to what was known before.
func (s *Server) updateCheck(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
	defer cancel()
	status, _ := s.Updates.Check(ctx)
	writeJSON(w, http.StatusOK, status)
}

func (s *Server) updateInstall(w http.ResponseWriter, r *http.Request) {
	if err := s.Updates.Install(); err != nil {
		slog.Warn("⬆️ update not started", "err", err, "client", clientIP(r))
		writeJSON(w, http.StatusConflict, map[string]string{"error": update.Sentence(err)})
		return
	}
	writeJSON(w, http.StatusAccepted, s.Updates.Status())
}

// updateSystem upgrades the operating system's packages.
func (s *Server) updateSystem(w http.ResponseWriter, r *http.Request) {
	if err := s.Updates.StartSystem(r.Context()); err != nil {
		writeJSON(w, http.StatusConflict, map[string]string{"error": update.Sentence(err)})
		return
	}
	writeJSON(w, http.StatusAccepted, s.Updates.Status())
}

// updateUpgrade brings the system around the server up to what it was built
// for. The server does that by itself. This is for somebody who does not want
// to wait until it tries again.
func (s *Server) updateUpgrade(w http.ResponseWriter, r *http.Request) {
	if err := s.Updates.StartUpgrade(r.Context()); err != nil {
		writeJSON(w, http.StatusConflict, map[string]string{"error": update.Sentence(err)})
		return
	}
	writeJSON(w, http.StatusAccepted, s.Updates.Status())
}
