package httpapi

import (
	"encoding/json"
	"log/slog"
	"net/http"

	"livingroom.cloud/server/internal/system"
)

func (s *Server) wifiStatus(w http.ResponseWriter, r *http.Request) {
	network, ok := system.WifiCurrent(r.Context())
	writeJSON(w, http.StatusOK, map[string]any{"connected": ok, "network": network})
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
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.SSID == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Choose a network"})
		return
	}
	if err := system.WifiJoin(r.Context(), body.SSID, body.Password); err != nil {
		slog.Warn("📶 could not join Wi-Fi", "ssid", body.SSID, "err", err)
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": "Could not join that network"})
		return
	}
	slog.Info("📶 joined Wi-Fi", "ssid", body.SSID)
	network, ok := system.WifiCurrent(r.Context())
	writeJSON(w, http.StatusOK, map[string]any{"connected": ok, "network": network})
}
