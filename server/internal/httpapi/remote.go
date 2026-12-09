package httpapi

import (
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"livingroom.cloud/server/internal/remote"
)

func (s *Server) deviceName() string {
	return s.Config.Text("deviceName")
}

// A device's name fits beside the logo on a phone, and in what the relay keeps
// of it, which is 80 bytes.
const (
	mostNameLetters = 40
	mostNameBytes   = 80
)

// cleanDeviceName is a name the device may be given, on one line and without
// spaces around it. It answers with why not, in words for the dashboard.
func cleanDeviceName(value any) (string, error) {
	name, _ := value.(string)
	name = strings.Join(strings.Fields(name), " ")
	switch {
	case name == "":
		return "", errors.New("Give the device a name")
	case utf8.RuneCountInString(name) > mostNameLetters || len(name) > mostNameBytes:
		return "", errors.New("That name is a bit long. Keep it under 40 letters")
	}
	return name, nil
}

// localOnly keeps a handler for people on the device's own network. It is
// on the code that links the device to an account: the code is the proof
// that whoever claims the device is in the room with it. Everything else
// about remote access an admin may change from anywhere.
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
	writeJSON(w, http.StatusOK, s.remoteView(r))
}

func (s *Server) remoteView(r *http.Request) map[string]any {
	status := s.Remote.Status(r.Context())
	return map[string]any{
		"enabled": status.Enabled,
		"state":   status.State,
		"error":   status.Error,
		"url":     status.URL,
		"linked":  status.Linked,
		"owner":   status.Owner,
		"relay":   status.Relay,
		// The dashboard asks before turning remote access off or unlinking
		// when it is itself opened through livingroom.cloud: either ends
		// that visit.
		"viaRelay": remote.Via(r),
	}
}

// offDelay is how long remote access stays on after an admin outside
// turns it off, so the answer gets back to them through the connection
// that is about to close.
var offDelay = time.Second

func (s *Server) setRemote(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Enabled *bool `json:"enabled"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<12)).Decode(&body); err != nil || body.Enabled == nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Say whether remote access is on or off"})
		return
	}
	if !*body.Enabled && remote.Via(r) {
		// This request came through the connection that turning it off
		// closes. Answer first, then hang up.
		view := s.remoteView(r)
		view["enabled"], view["state"], view["url"] = false, remote.StateOff, ""
		writeJSON(w, http.StatusOK, view)
		slog.Info("🌍 remote access turned off from outside", "client", clientIP(r))
		go func() {
			time.Sleep(offDelay)
			if err := s.Remote.SetEnabled(false); err != nil {
				slog.Error("🌍 could not save remote access", "err", err)
			}
		}()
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

// The couch is the people the owner lets open this device from outside. It
// names them by their email addresses, so only an admin reads or changes
// it, at home or through livingroom.cloud: a viewer is not shown who else
// is on it.

func (s *Server) remoteCouch(w http.ResponseWriter, r *http.Request) {
	couch, err := s.Remote.GetCouch(r.Context())
	if err != nil {
		s.remoteFailure(w, "🌍 could not read the couch", err)
		return
	}
	writeJSON(w, http.StatusOK, couch)
}

// couchChange reads the address a change of the couch is about, and the
// role it gives. A guest added without one is a viewer.
func couchChange(r *http.Request) (email, role string) {
	var body struct {
		Email string `json:"email"`
		Role  string `json:"role"`
	}
	_ = json.NewDecoder(io.LimitReader(r.Body, 1<<12)).Decode(&body)
	role = strings.TrimSpace(strings.ToLower(body.Role))
	if role == "" {
		role = remote.GuestViewer
	}
	return body.Email, role
}

// remoteSeat adds somebody to the couch, or changes what they may do.
func (s *Server) remoteSeat(w http.ResponseWriter, r *http.Request) {
	email, role := couchChange(r)
	couch, err := s.Remote.Seat(r.Context(), email, role)
	if err != nil {
		s.remoteFailure(w, "🌍 could not add to the couch", err)
		return
	}
	slog.Info("🛋️ somebody was let onto the couch", "role", role, "guests", len(couch.Guests), "client", clientIP(r))
	writeJSON(w, http.StatusOK, couch)
}

func (s *Server) remoteUnseat(w http.ResponseWriter, r *http.Request) {
	email, _ := couchChange(r)
	couch, err := s.Remote.Unseat(r.Context(), email)
	if err != nil {
		s.remoteFailure(w, "🌍 could not remove from the couch", err)
		return
	}
	slog.Info("🛋️ somebody was taken off the couch", "guests", len(couch.Guests), "client", clientIP(r))
	writeJSON(w, http.StatusOK, couch)
}

func (s *Server) remoteFailure(w http.ResponseWriter, message string, err error) {
	var refused *remote.Refused
	switch {
	case errors.As(err, &refused):
		writeJSON(w, http.StatusConflict, map[string]string{"error": refused.Message})
	case errors.Is(err, remote.ErrNoCouch):
		writeJSON(w, http.StatusConflict, map[string]string{"error": "Sharing is not available from livingroom.cloud yet"})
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
