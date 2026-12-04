package httpapi

import (
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"

	"livingroom.cloud/server/internal/remote"
)

func (s *Server) deviceName() string {
	name, _ := s.Config.Get()["deviceName"].(string)
	return name
}

// localOnly keeps a handler for people on the device's own network. Turning
// remote access on or off, and handing the device to an account, are things
// to do from the couch: someone who reaches the dashboard from outside
// should not be able to lock the owner out or take the device with them.
func (s *Server) localOnly(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if remote.Via(r) {
			writeJSON(w, http.StatusForbidden, map[string]string{"error": "Do this from the device's own network"})
			return
		}
		next(w, r)
	}
}

func (s *Server) remoteStatus(w http.ResponseWriter, r *http.Request) {
	status := s.Remote.Status(r.Context())
	writeJSON(w, http.StatusOK, map[string]any{
		"enabled": status.Enabled,
		"state":   status.State,
		"error":   status.Error,
		"url":     status.URL,
		"linked":  status.Linked,
		"owner":   status.Owner,
		"relay":   status.Relay,
		// The dashboard hides the switches when it is itself being viewed
		// from outside.
		"viaRelay": remote.Via(r),
	})
}

func (s *Server) setRemote(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Enabled *bool `json:"enabled"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<12)).Decode(&body); err != nil || body.Enabled == nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Say whether remote access is on or off"})
		return
	}
	if err := s.Remote.SetEnabled(*body.Enabled); err != nil {
		slog.Error("🌍 could not save remote access", "err", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "Remote access could not be saved"})
		return
	}
	s.remoteStatus(w, r)
}

func (s *Server) remotePairing(w http.ResponseWriter, r *http.Request) {
	pairing, err := s.Remote.Pair(r.Context())
	if err != nil {
		s.remoteFailure(w, "🌍 could not get a code", err)
		return
	}
	writeJSON(w, http.StatusOK, pairing)
}

func (s *Server) remoteUnlink(w http.ResponseWriter, r *http.Request) {
	if err := s.Remote.Unlink(r.Context()); err != nil {
		s.remoteFailure(w, "🌍 could not unlink", err)
		return
	}
	s.remoteStatus(w, r)
}

func (s *Server) remoteFailure(w http.ResponseWriter, message string, err error) {
	switch {
	case errors.Is(err, remote.ErrOff):
		writeJSON(w, http.StatusConflict, map[string]string{"error": "Turn remote access on first"})
	case errors.Is(err, remote.ErrUpdateRequired):
		writeJSON(w, http.StatusConflict, map[string]string{"error": "This device needs an update before it can be reached from outside. Install it under Settings, About"})
	case errors.Is(err, remote.ErrLinked):
		writeJSON(w, http.StatusConflict, map[string]string{"error": "This device is already linked to an account"})
	default:
		slog.Warn(message, "err", err)
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": "The relay could not be reached. Check the internet connection"})
	}
}
