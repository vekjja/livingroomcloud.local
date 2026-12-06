package httpapi

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"livingroom.cloud/server/internal/remote"
)

func TestAdminsChangeRemoteAccessFromAnywhere(t *testing.T) {
	s, base := testServer(t)
	offDelay = 50 * time.Millisecond
	t.Cleanup(func() { offDelay = time.Second })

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

	// Through the relay, as the relay marks an admin and a viewer.
	tunneled := remote.Tunneled(s.Handler())
	call := func(role, method, path, body string) *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		if role != "" {
			req.Header.Set("X-Livingroom-Remote-Role", role)
		}
		tunneled.ServeHTTP(rec, req)
		return rec
	}
	rec := call("admin", http.MethodGet, "/api/remote", "")
	if err := json.NewDecoder(rec.Body).Decode(&status); err != nil || !status.ViaRelay {
		t.Fatalf("status through the relay = %+v (%v)", status, err)
	}

	// A viewer changes nothing, and does not see who is on the couch.
	for _, change := range []struct{ method, path, body string }{
		{http.MethodPost, "/api/remote", `{"enabled":true}`},
		{http.MethodPost, "/api/remote/unlink", ""},
		{http.MethodGet, "/api/remote/guests", ""},
		{http.MethodPost, "/api/remote/guests", `{"email":"mallory@example.com"}`},
		{http.MethodPost, "/api/remote/guests/remove", `{"email":"ann@example.com"}`},
	} {
		if rec := call("viewer", change.method, change.path, change.body); rec.Code != http.StatusForbidden {
			t.Errorf("%s %s as a viewer through the relay: %d, want 403", change.method, change.path, rec.Code)
		}
	}

	// A code is only given out at home, even to an admin: it is the proof
	// that whoever claims the device is in the room with it.
	if rec := call("admin", http.MethodPost, "/api/remote/pairing", ""); rec.Code != http.StatusForbidden {
		t.Errorf("pairing through the relay: %d, want 403", rec.Code)
	}

	// An admin reaches the couch, which says to turn remote access on.
	if rec := call("admin", http.MethodGet, "/api/remote/guests", ""); rec.Code != http.StatusConflict {
		t.Errorf("the couch for an admin through the relay: %d, want 409", rec.Code)
	}

	// An admin turns it on and off. Off is answered before the connection
	// it came through is closed.
	if rec := call("admin", http.MethodPost, "/api/remote", `{"enabled":true}`); rec.Code != http.StatusOK {
		t.Fatalf("turning it on through the relay: %d %s", rec.Code, rec.Body)
	}
	if !s.Remote.Status(t.Context()).Enabled {
		t.Fatal("remote access is not on")
	}
	rec = call("admin", http.MethodPost, "/api/remote", `{"enabled":false}`)
	if err := json.NewDecoder(rec.Body).Decode(&status); err != nil || rec.Code != http.StatusOK || status.Enabled || status.State != remote.StateOff {
		t.Fatalf("turning it off through the relay: %d %+v (%v)", rec.Code, status, err)
	}
	if !s.Remote.Status(t.Context()).Enabled {
		t.Fatal("the connection was closed before the answer could go back through it")
	}
	deadline := time.Now().Add(5 * time.Second)
	for s.Remote.Status(t.Context()).Enabled {
		if time.Now().After(deadline) {
			t.Fatal("remote access did not turn off")
		}
		time.Sleep(10 * time.Millisecond)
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
