package httpapi

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"livingroom.cloud/server/internal/remote"
)

func TestRemoteAccessIsSwitchedFromTheLocalNetworkOnly(t *testing.T) {
	s, base := testServer(t)

	// On the local network the status is there, and remote access is off.
	var status struct {
		Enabled  bool   `json:"enabled"`
		State    string `json:"state"`
		ViaRelay bool   `json:"viaRelay"`
	}
	getJSON(t, base+"/api/remote", &status)
	if status.Enabled || status.State != remote.StateOff || status.ViaRelay {
		t.Fatalf("status on a new device = %+v", status)
	}

	// A code cannot be asked for while it is off.
	res, err := http.Post(base+"/api/remote/pairing", "application/json", nil)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != http.StatusConflict {
		t.Fatalf("pairing while off: %d, want 409", res.StatusCode)
	}

	// Through the relay the status can be read, but nothing can be changed.
	tunneled := remote.Tunneled(s.Handler())
	call := func(method, path, body string) *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		tunneled.ServeHTTP(rec, httptest.NewRequest(method, path, strings.NewReader(body)))
		return rec
	}
	rec := call(http.MethodGet, "/api/remote", "")
	if err := json.NewDecoder(rec.Body).Decode(&status); err != nil || !status.ViaRelay {
		t.Fatalf("status through the relay = %+v (%v)", status, err)
	}
	for _, change := range []struct{ path, body string }{
		{"/api/remote", `{"enabled":true}`},
		{"/api/remote/pairing", ""},
		{"/api/remote/unlink", ""},
		{"/api/remote/guests", `{"email":"mallory@example.com"}`},
		{"/api/remote/guests/remove", `{"email":"ann@example.com"}`},
	} {
		if rec := call(http.MethodPost, change.path, change.body); rec.Code != http.StatusForbidden {
			t.Errorf("POST %s through the relay: %d, want 403", change.path, rec.Code)
		}
	}
	if s.Remote.Status(t.Context()).Enabled {
		t.Fatal("remote access was turned on through the relay")
	}
	// Who is on the couch is not shown to somebody looking in from outside.
	if rec := call(http.MethodGet, "/api/remote/guests", ""); rec.Code != http.StatusForbidden {
		t.Errorf("GET /api/remote/guests through the relay: %d, want 403", rec.Code)
	}
	// At home, with remote access off, the couch says to turn it on.
	res, err = http.Get(base + "/api/remote/guests")
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != http.StatusConflict {
		t.Fatalf("the couch while remote access is off: %d, want 409", res.StatusCode)
	}
}

func TestSignInLockoutCountsTheBrowserBehindTheRelay(t *testing.T) {
	plain := httptest.NewRequest(http.MethodGet, "/api/ping", nil)
	plain.RemoteAddr = "192.168.1.20:5000"
	plain.Header.Set("X-Forwarded-For", "203.0.113.7")
	if got := clientIP(plain); got != "192.168.1.20" {
		t.Errorf("a local request was counted as %q; X-Forwarded-For must be ignored there", got)
	}

	var got string
	remote.Tunneled(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) { got = clientIP(r) })).
		ServeHTTP(httptest.NewRecorder(), plain)
	if got != "203.0.113.7" {
		t.Errorf("a request through the relay was counted as %q, want the browser's address", got)
	}
}
