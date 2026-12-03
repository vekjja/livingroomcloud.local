package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"time"

	"livingroom.cloud/server/internal/system"
)

func (s *Server) wifiStatus(w http.ResponseWriter, r *http.Request) {
	status, err := system.WifiStatus(r.Context())
	if err != nil {
		slog.Warn("📶 could not read Wi-Fi", "err", err)
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": "Could not read the Wi-Fi connection"})
		return
	}
	writeJSON(w, http.StatusOK, status)
}

func (s *Server) wifiScan(w http.ResponseWriter, r *http.Request) {
	networks, err := system.WifiScan(r.Context())
	if err != nil {
		slog.Warn("📶 could not scan Wi-Fi", "err", err)
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": "Could not search for Wi-Fi networks"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"networks": networks})
}

func (s *Server) wifiJoin(w http.ResponseWriter, r *http.Request) {
	var body struct {
		SSID     string `json:"ssid"`
		Password string `json:"password"`
		// Hidden is set for a name that was typed in and is not in the
		// list of nearby networks.
		Hidden bool `json:"hidden"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<16)).Decode(&body); err != nil || body.SSID == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Choose a network"})
		return
	}
	status, err := system.WifiStatus(r.Context())
	if err != nil {
		slog.Warn("📶 could not read Wi-Fi", "err", err)
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": "Could not read the Wi-Fi connection"})
		return
	}
	// Joining from the access point drops the radio before this response
	// can be delivered. Answer first, then switch. A failed join brings
	// the access point back so the app can be opened again.
	if status.Mode == "ap" {
		writeJSON(w, http.StatusAccepted, map[string]any{"switching": true, "mode": "ap"})
		go joinWifi(body.SSID, body.Password, body.Hidden)
		return
	}
	if err := system.WifiJoin(r.Context(), body.SSID, body.Password, body.Hidden); err != nil {
		slog.Warn("📶 could not join Wi-Fi", "ssid", body.SSID, "err", err)
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": "Could not join that network"})
		return
	}
	slog.Info("📶 joined Wi-Fi", "ssid", body.SSID)
	next, err := system.WifiStatus(r.Context())
	if err != nil {
		writeJSON(w, http.StatusOK, map[string]any{"connected": true, "mode": "client", "network": map[string]any{"ssid": body.SSID, "active": true}})
		return
	}
	writeJSON(w, http.StatusOK, next)
}

func (s *Server) wifiAccessPoint(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Password string `json:"password"`
	}
	err := json.NewDecoder(io.LimitReader(r.Body, 1<<16)).Decode(&body)
	if err != nil && !errors.Is(err, io.EOF) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Could not read that request"})
		return
	}
	if err := system.ValidAPPassword(body.Password); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	// Starting the access point drops the current Wi-Fi connection, so this
	// response has to leave before the radio switches.
	writeJSON(w, http.StatusAccepted, map[string]any{"switching": true, "mode": "ap"})
	password := body.Password
	go func() {
		time.Sleep(500 * time.Millisecond)
		ctx, cancel := context.WithTimeout(context.Background(), 40*time.Second)
		defer cancel()
		if err := system.WifiStartAP(ctx, password); err != nil {
			slog.Warn("📶 could not start the access point", "err", err)
			return
		}
		slog.Info("📶 access point started")
	}()
}

func joinWifi(ssid, password string, hidden bool) {
	time.Sleep(500 * time.Millisecond)
	ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
	defer cancel()
	if err := system.WifiJoin(ctx, ssid, password, hidden); err != nil {
		slog.Warn("📶 could not join Wi-Fi", "ssid", ssid, "err", err)
		return
	}
	slog.Info("📶 joined Wi-Fi", "ssid", ssid)
}
