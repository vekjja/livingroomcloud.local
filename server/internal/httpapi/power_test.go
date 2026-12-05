package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"testing"
)

func TestRestartDevice(t *testing.T) {
	s, base := testServer(t)
	post := func() (int, map[string]any) {
		t.Helper()
		res, err := http.Post(base+"/api/restart", "application/json", nil)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		var body map[string]any
		if err := json.NewDecoder(res.Body).Decode(&body); err != nil {
			t.Fatal(err)
		}
		return res.StatusCode, body
	}

	calls := 0
	s.Reboot = func(context.Context) error {
		calls++
		return nil
	}
	if code, body := post(); code != http.StatusOK || body["ok"] != true || calls != 1 {
		t.Fatalf("accepted restart: status %d, body %v, calls %d", code, body, calls)
	}

	s.Reboot = func(context.Context) error { return errors.New("restarting is not set up on this machine") }
	if code, body := post(); code != http.StatusServiceUnavailable || body["error"] != "restarting is not set up on this machine" {
		t.Fatalf("refused restart: status %d, body %v", code, body)
	}

	s.Reboot = nil
	if code, body := post(); code != http.StatusServiceUnavailable || body["error"] == nil {
		t.Fatalf("no restart function: status %d, body %v", code, body)
	}
}

func TestShutDownDevice(t *testing.T) {
	s, base := testServer(t)
	post := func() (int, map[string]any) {
		t.Helper()
		res, err := http.Post(base+"/api/shutdown", "application/json", nil)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		var body map[string]any
		if err := json.NewDecoder(res.Body).Decode(&body); err != nil {
			t.Fatal(err)
		}
		return res.StatusCode, body
	}

	// Shutting down must not restart, and the other way round.
	restarts, shutdowns := 0, 0
	s.Reboot = func(context.Context) error {
		restarts++
		return nil
	}
	s.PowerOff = func(context.Context) error {
		shutdowns++
		return nil
	}
	if code, body := post(); code != http.StatusOK || body["ok"] != true || shutdowns != 1 || restarts != 0 {
		t.Fatalf("accepted shutdown: status %d, body %v, shutdowns %d, restarts %d", code, body, shutdowns, restarts)
	}

	s.PowerOff = func(context.Context) error { return errors.New("shutting down is not set up on this machine") }
	if code, body := post(); code != http.StatusServiceUnavailable || body["error"] != "shutting down is not set up on this machine" {
		t.Fatalf("refused shutdown: status %d, body %v", code, body)
	}

	s.PowerOff = nil
	if code, body := post(); code != http.StatusServiceUnavailable || body["error"] == nil {
		t.Fatalf("no shutdown function: status %d, body %v", code, body)
	}
}

// A machine that was not provisioned for it says so, and nothing is started.
func TestPowerUnitsThatAreNotInstalled(t *testing.T) {
	if err := startPowerUnit(context.Background(), "livingroom-no-such.service", "restart"); err == nil || err.Error() != "restarting is not set up on this machine" {
		t.Fatalf("restart without its unit: %v", err)
	}
	if err := startPowerUnit(context.Background(), "livingroom-no-such.service", "shut down"); err == nil || err.Error() != "shutting down is not set up on this machine" {
		t.Fatalf("shutdown without its unit: %v", err)
	}
}
