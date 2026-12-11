package remote

import (
	"context"
	"crypto/ed25519"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/hashicorp/yamux"
)

// fakeRelay does what the real relay does for one device: hands out a
// challenge, checks the answer, and opens streams back over the tunnel.
type fakeRelay struct {
	t      *testing.T
	server *httptest.Server

	mu        sync.Mutex
	challenge int
	session   *yamux.Session
	device    string
	name      string
	label     string
	// noNames is a relay from before devices had network names.
	noNames bool
	linked  bool
	tunnels int
	// guests is the couch, roles what each may do, and noCouch a relay
	// from before there was one.
	guests  []string
	roles   map[string]string
	noCouch bool
	// minVersion, when set, is the oldest device release this relay serves.
	minVersion string
	// shares is whether the device said that it has links out, and told how
	// often it said so since it connected.
	shares bool
	told   int
}

func newFakeRelay(t *testing.T) *fakeRelay {
	f := &fakeRelay{t: t}
	mux := http.NewServeMux()
	mux.HandleFunc("POST /v1/challenge", func(w http.ResponseWriter, _ *http.Request) {
		f.mu.Lock()
		f.challenge++
		n := f.challenge
		f.mu.Unlock()
		_ = json.NewEncoder(w).Encode(map[string]any{"challenge": fmt.Sprintf("challenge-%d", n)})
	})
	mux.HandleFunc("GET /v1/tunnel", func(w http.ResponseWriter, r *http.Request) {
		id, ok := f.prove(w, r)
		if !ok {
			return
		}
		ws, err := websocket.Accept(w, r, &websocket.AcceptOptions{Subprotocols: []string{tunnelProtocol}})
		if err != nil {
			return
		}
		ws.SetReadLimit(-1)
		session, err := yamux.Client(websocket.NetConn(context.Background(), ws, websocket.MessageBinary), muxConfig())
		if err != nil {
			return
		}
		f.mu.Lock()
		f.session, f.device, f.name, f.label = session, id, r.Header.Get("X-Device-Name"), r.Header.Get("X-Device-Label")
		f.shares = r.Header.Get("X-Device-Shares") == "1"
		f.tunnels++
		f.mu.Unlock()
		<-session.CloseChan()
	})
	mux.HandleFunc("POST /v1/device/shares", func(w http.ResponseWriter, r *http.Request) {
		if _, ok := f.prove(w, r); !ok {
			return
		}
		var body struct {
			Open bool `json:"open"`
		}
		_ = json.NewDecoder(r.Body).Decode(&body)
		f.mu.Lock()
		f.shares = body.Open
		f.told++
		f.mu.Unlock()
		w.WriteHeader(http.StatusNoContent)
	})
	mux.HandleFunc("POST /v1/device/name", func(w http.ResponseWriter, r *http.Request) {
		if _, ok := f.prove(w, r); !ok {
			return
		}
		f.mu.Lock()
		old := f.noNames
		f.mu.Unlock()
		var body struct {
			Label string `json:"label"`
		}
		_ = json.NewDecoder(r.Body).Decode(&body)
		switch {
		case old:
			http.NotFound(w, r)
		case body.Label == "taken":
			w.WriteHeader(http.StatusConflict)
			_ = json.NewEncoder(w).Encode(map[string]string{"error": "Another device already goes by that name"})
		default:
			_ = json.NewEncoder(w).Encode(map[string]any{"label": body.Label, "linked": false})
		}
	})
	mux.HandleFunc("GET /v1/device", func(w http.ResponseWriter, r *http.Request) {
		id, ok := f.prove(w, r)
		if !ok {
			return
		}
		f.mu.Lock()
		linked := f.linked
		f.mu.Unlock()
		out := map[string]any{"id": id, "url": "https://" + id + ".relay.test", "linked": linked}
		if linked {
			out["owner"] = "Kevin"
		}
		_ = json.NewEncoder(w).Encode(out)
	})
	mux.HandleFunc("POST /v1/device/pairing", func(w http.ResponseWriter, r *http.Request) {
		if _, ok := f.prove(w, r); !ok {
			return
		}
		f.mu.Lock()
		linked := f.linked
		f.mu.Unlock()
		if linked {
			w.WriteHeader(http.StatusConflict)
			return
		}
		_ = json.NewEncoder(w).Encode(Pairing{Code: "ABCD-EFGH", ExpiresIn: 600, ClaimURL: "https://site.test/claim?code=ABCD-EFGH"})
	})
	mux.HandleFunc("DELETE /v1/device/link", func(w http.ResponseWriter, r *http.Request) {
		if _, ok := f.prove(w, r); !ok {
			return
		}
		f.mu.Lock()
		f.linked = false
		f.mu.Unlock()
		w.WriteHeader(http.StatusNoContent)
	})
	mux.HandleFunc("/v1/device/guests", func(w http.ResponseWriter, r *http.Request) {
		if _, ok := f.prove(w, r); !ok {
			return
		}
		f.mu.Lock()
		defer f.mu.Unlock()
		refuse := func(status int, reason string) {
			w.WriteHeader(status)
			_ = json.NewEncoder(w).Encode(map[string]string{"error": reason})
		}
		email := r.URL.Query().Get("email")
		switch {
		case f.noCouch:
			http.NotFound(w, r)
			return
		case !f.linked:
			refuse(http.StatusConflict, "Link this device to an account first")
			return
		case r.Method == http.MethodPost && !strings.Contains(email, "@"):
			refuse(http.StatusUnprocessableEntity, "That is not an email address")
			return
		case r.Method == http.MethodPost:
			if f.roles == nil {
				f.roles = map[string]string{}
			}
			if _, seated := f.roles[email]; !seated {
				f.guests = append(f.guests, email)
			}
			f.roles[email] = r.URL.Query().Get("role")
		case r.Method == http.MethodDelete:
			kept := []string{}
			for _, guest := range f.guests {
				if guest != email {
					kept = append(kept, guest)
				}
			}
			f.guests = kept
		}
		_ = json.NewEncoder(w).Encode(Couch{Guests: f.guests, Roles: f.roles, Max: 20})
	})
	f.server = httptest.NewServer(mux)
	t.Cleanup(func() {
		f.hangUp()
		f.server.Close()
	})
	return f
}

// prove checks the device's signature the way the relay does.
func (f *fakeRelay) prove(w http.ResponseWriter, r *http.Request) (string, bool) {
	f.mu.Lock()
	floor := f.minVersion
	f.mu.Unlock()
	if floor != "" && r.Header.Get("X-Device-Version") < floor {
		w.WriteHeader(http.StatusUpgradeRequired)
		_ = json.NewEncoder(w).Encode(map[string]string{"error": "update", "minDeviceVersion": floor})
		return "", false
	}
	key, _ := b64.DecodeString(r.Header.Get("X-Device-Key"))
	signature, _ := b64.DecodeString(r.Header.Get("X-Device-Signature"))
	challenge := r.Header.Get("X-Device-Challenge")
	if len(key) != ed25519.PublicKeySize || !ed25519.Verify(key, []byte(proofPrefix+challenge), signature) {
		w.WriteHeader(http.StatusUnauthorized)
		return "", false
	}
	return deviceID(key), true
}

func (f *fakeRelay) hangUp() {
	f.mu.Lock()
	session := f.session
	f.mu.Unlock()
	if session != nil {
		_ = session.Close()
	}
}

// get sends a request to the device through the tunnel.
func (f *fakeRelay) get(path string) (*http.Response, error) {
	return f.send(http.MethodGet, path, "")
}

// send sends a request with a body to the device through the tunnel.
func (f *fakeRelay) send(method, path, body string) (*http.Response, error) {
	f.mu.Lock()
	session := f.session
	f.mu.Unlock()
	if session == nil || session.IsClosed() {
		return nil, fmt.Errorf("no tunnel")
	}
	client := &http.Client{Transport: &http.Transport{
		DialContext: func(context.Context, string, string) (net.Conn, error) { return session.Open() },
	}}
	defer client.CloseIdleConnections()
	req, _ := http.NewRequest(method, "http://device"+path, strings.NewReader(body))
	req.Header.Set("X-Forwarded-For", "203.0.113.7")
	return client.Do(req)
}

func waitFor(t *testing.T, what string, ok func() bool) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for !ok() {
		if time.Now().After(deadline) {
			t.Fatalf("timed out waiting for %s", what)
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func newClient(t *testing.T, relay *fakeRelay, file string) *Client {
	t.Helper()
	c, err := New(Options{File: file, Relay: relay.server.URL, Name: func() string { return "Test Room" }, Version: "1.2.3"})
	if err != nil {
		t.Fatal(err)
	}
	return c
}

// dashboard stands in for the server's own handler. It reports how each
// request looked to it.
func dashboard() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{"via": Via(r), "client": ClientIP(r), "path": r.URL.Path})
	})
}

func TestStaysOffUntilTurnedOn(t *testing.T) {
	relay := newFakeRelay(t)
	c := newClient(t, relay, filepath.Join(t.TempDir(), "remote.json"))
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go c.Run(ctx, dashboard())

	time.Sleep(100 * time.Millisecond)
	if status := c.Status(ctx); status.Enabled || status.State != StateOff {
		t.Fatalf("status before turning on = %+v", status)
	}
	relay.mu.Lock()
	asked := relay.challenge
	relay.mu.Unlock()
	if asked != 0 {
		t.Fatal("the device contacted the relay while remote access was off")
	}
	if _, err := c.Pair(ctx); err != ErrOff {
		t.Fatalf("Pair while off: %v, want ErrOff", err)
	}
}

func TestConnectsServesAndDisconnects(t *testing.T) {
	relay := newFakeRelay(t)
	file := filepath.Join(t.TempDir(), "remote.json")
	c := newClient(t, relay, file)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go c.Run(ctx, dashboard())

	if err := c.SetEnabled(true); err != nil {
		t.Fatal(err)
	}
	waitFor(t, "the device to come online", func() bool { return c.Status(ctx).State == StateOnline })

	// The key is private to the server's user.
	info, err := os.Stat(file)
	if err != nil {
		t.Fatal(err)
	}
	if info.Mode().Perm() != 0o600 {
		t.Errorf("%s has mode %v, want 0600", file, info.Mode().Perm())
	}

	relay.mu.Lock()
	name, device := relay.name, relay.device
	relay.mu.Unlock()
	if name != "Test Room" {
		t.Errorf("the relay was told the name %q", name)
	}

	// A request through the tunnel reaches the handler, marked as remote
	// and with the browser's address.
	res, err := relay.get("/api/info")
	if err != nil {
		t.Fatal(err)
	}
	var seen struct {
		Via    bool   `json:"via"`
		Client string `json:"client"`
		Path   string `json:"path"`
	}
	_ = json.NewDecoder(res.Body).Decode(&seen)
	res.Body.Close()
	if !seen.Via || seen.Client != "203.0.113.7" || seen.Path != "/api/info" {
		t.Fatalf("the handler saw %+v", seen)
	}

	// The same handler reached directly is not marked, whatever it claims.
	direct := httptest.NewRecorder()
	request := httptest.NewRequest(http.MethodGet, "/api/info", nil)
	request.Header.Set("X-Forwarded-For", "203.0.113.7")
	dashboard().ServeHTTP(direct, request)
	_ = json.NewDecoder(direct.Body).Decode(&seen)
	if seen.Via || seen.Client != "" {
		t.Fatalf("a local request passed for a remote one: %+v", seen)
	}

	// The status has the address and, once claimed, the owner.
	status := c.Status(ctx)
	if want := "https://" + device + ".relay.test"; status.URL != want || status.Linked {
		t.Fatalf("status = %+v, want url %s and not linked", status, want)
	}
	pairing, err := c.Pair(ctx)
	if err != nil || pairing.Code != "ABCD-EFGH" {
		t.Fatalf("Pair = %+v, %v", pairing, err)
	}
	relay.mu.Lock()
	relay.linked = true
	relay.mu.Unlock()
	if _, err := c.Pair(ctx); err != ErrLinked {
		t.Fatalf("Pair while linked: %v, want ErrLinked", err)
	}
	if _, err := c.refreshLink(ctx); err != nil {
		t.Fatal(err)
	}
	if status := c.Status(ctx); !status.Linked || status.Owner != "Kevin" {
		t.Fatalf("status after the claim = %+v", status)
	}
	if err := c.Unlink(ctx); err != nil {
		t.Fatal(err)
	}
	if status := c.Status(ctx); status.Linked {
		t.Fatalf("status after unlink = %+v", status)
	}

	// Turning it off hangs up and stays off.
	if err := c.SetEnabled(false); err != nil {
		t.Fatal(err)
	}
	waitFor(t, "the tunnel to close", func() bool {
		_, err := relay.get("/api/info")
		return err != nil
	})
	if status := c.Status(ctx); status.Enabled || status.State != StateOff || status.URL != "" {
		t.Fatalf("status after turning off = %+v", status)
	}
}

func TestComesBackAfterTheRelayHangsUp(t *testing.T) {
	relay := newFakeRelay(t)
	c := newClient(t, relay, filepath.Join(t.TempDir(), "remote.json"))
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	if err := c.SetEnabled(true); err != nil {
		t.Fatal(err)
	}
	go c.Run(ctx, dashboard())
	waitFor(t, "the device to come online", func() bool { return c.Status(ctx).State == StateOnline })

	relay.hangUp()
	waitFor(t, "a second tunnel", func() bool {
		relay.mu.Lock()
		defer relay.mu.Unlock()
		return relay.tunnels >= 2
	})
	waitFor(t, "requests to work again", func() bool {
		res, err := relay.get("/")
		if err != nil {
			return false
		}
		_, _ = io.Copy(io.Discard, res.Body)
		res.Body.Close()
		return res.StatusCode == http.StatusOK
	})
}

func TestChecksItsNameWithTheRelay(t *testing.T) {
	relay := newFakeRelay(t)
	c, err := New(Options{File: filepath.Join(t.TempDir(), "remote.json"), Relay: relay.server.URL, Version: "1.2.3",
		Name: func() string { return "Kevin's Den" }, Label: func() string { return "kevins-den" }})
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	if err := c.CheckName(ctx, "kevins-den", "Kevin's Den"); err != nil {
		t.Fatalf("a free name: %v", err)
	}
	if err := c.CheckName(ctx, "taken", "Taken"); !errors.Is(err, ErrNameTaken) {
		t.Fatalf("a taken name: %v", err)
	}
	relay.mu.Lock()
	relay.noNames = true
	relay.mu.Unlock()
	if err := c.CheckName(ctx, "taken", "Taken"); err != nil {
		t.Fatalf("a relay from before names: %v", err)
	}

	// The relay hears the network name as the device connects.
	runCtx, cancel := context.WithCancel(ctx)
	defer cancel()
	if err := c.SetEnabled(true); err != nil {
		t.Fatal(err)
	}
	go c.Run(runCtx, dashboard())
	waitFor(t, "the relay to hear the network name", func() bool {
		relay.mu.Lock()
		defer relay.mu.Unlock()
		return relay.label == "kevins-den" && relay.name == "Kevin's Den"
	})
}

func TestKeepsItsIdentityAcrossRestarts(t *testing.T) {
	relay := newFakeRelay(t)
	file := filepath.Join(t.TempDir(), "remote.json")

	first := newClient(t, relay, file)
	if err := first.SetEnabled(true); err != nil {
		t.Fatal(err)
	}
	firstKey, err := first.signer()
	if err != nil {
		t.Fatal(err)
	}

	second := newClient(t, relay, file)
	if !second.enabled() {
		t.Fatal("remote access was off again after a restart")
	}
	secondKey, err := second.signer()
	if err != nil {
		t.Fatal(err)
	}
	if !firstKey.Equal(secondKey) {
		t.Fatal("the device made a new key after a restart, so it would have to be linked again")
	}

	// Switching it off and on again keeps the same device too.
	if err := second.SetEnabled(false); err != nil {
		t.Fatal(err)
	}
	if err := second.SetEnabled(true); err != nil {
		t.Fatal(err)
	}
	again, _ := second.signer()
	if !firstKey.Equal(again) {
		t.Fatal("turning remote access off and on changed the device's key")
	}
}

func TestRejectsABadRelayAddress(t *testing.T) {
	for _, address := range []string{"cloud.livingroom.cloud", "ftp://relay.test", "https://"} {
		if _, err := New(Options{File: filepath.Join(t.TempDir(), "remote.json"), Relay: address}); err == nil {
			t.Errorf("New accepted the relay address %q", address)
		}
	}
}

func TestSaysWhenTheRelayWantsANewerDevice(t *testing.T) {
	relay := newFakeRelay(t)
	relay.minVersion = "2.0.0"
	c := newClient(t, relay, filepath.Join(t.TempDir(), "remote.json")) // version 1.2.3
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	if err := c.SetEnabled(true); err != nil {
		t.Fatal(err)
	}
	go c.Run(ctx, dashboard())

	waitFor(t, "the device to report that it needs an update", func() bool {
		status := c.Status(ctx)
		return status.State == StateOffline && strings.Contains(status.Error, "needs an update")
	})
	if _, err := c.Pair(ctx); err != ErrUpdateRequired {
		t.Fatalf("Pair against a relay that wants a newer device: %v, want ErrUpdateRequired", err)
	}

	// Once the relay serves this release again, the device connects by itself.
	relay.mu.Lock()
	relay.minVersion = ""
	relay.mu.Unlock()
	waitFor(t, "the device to come online", func() bool { return c.Status(ctx).State == StateOnline })
}

func TestTheCouch(t *testing.T) {
	relay := newFakeRelay(t)
	c := newClient(t, relay, filepath.Join(t.TempDir(), "remote.json"))
	ctx := context.Background()

	// With remote access off there is nobody to ask.
	if _, err := c.GetCouch(ctx); !errors.Is(err, ErrOff) {
		t.Fatalf("the couch while off: %v", err)
	}
	if err := c.SetEnabled(true); err != nil {
		t.Fatal(err)
	}

	// A device nobody owns has no couch, and is told why in words.
	var refused *Refused
	if _, err := c.GetCouch(ctx); !errors.As(err, &refused) || refused.Message != "Link this device to an account first" {
		t.Fatalf("the couch of an unlinked device: %v", err)
	}
	relay.mu.Lock()
	relay.linked = true
	relay.mu.Unlock()

	couch, err := c.GetCouch(ctx)
	if err != nil || len(couch.Guests) != 0 || couch.Guests == nil || couch.Max != 20 {
		t.Fatalf("an empty couch: %+v, %v", couch, err)
	}
	if _, err := c.Seat(ctx, "  ", GuestViewer); !errors.As(err, &refused) {
		t.Fatalf("seating nobody: %v", err)
	}
	if _, err := c.Seat(ctx, "ann@example.com", "owner"); !errors.As(err, &refused) {
		t.Fatalf("seating somebody with a role there is not: %v", err)
	}
	if _, err := c.Seat(ctx, "not an address", GuestViewer); !errors.As(err, &refused) || refused.Message != "That is not an email address" {
		t.Fatalf("seating something that is not an address: %v", err)
	}
	// An address with a plus in it arrives as it was typed.
	couch, err = c.Seat(ctx, " ann+tv@example.com ", GuestViewer)
	if err != nil || len(couch.Guests) != 1 || couch.Guests[0] != "ann+tv@example.com" || couch.Roles["ann+tv@example.com"] != GuestViewer {
		t.Fatalf("seating a guest: %+v, %v", couch, err)
	}
	// Seating them again changes what they may do.
	couch, err = c.Seat(ctx, "ann+tv@example.com", GuestAdmin)
	if err != nil || len(couch.Guests) != 1 || couch.Roles["ann+tv@example.com"] != GuestAdmin {
		t.Fatalf("making a guest an admin: %+v, %v", couch, err)
	}
	couch, err = c.Unseat(ctx, "ann+tv@example.com")
	if err != nil || len(couch.Guests) != 0 {
		t.Fatalf("unseating a guest: %+v, %v", couch, err)
	}

	// A relay from before there was a couch says nothing useful. The device
	// says what that means.
	relay.mu.Lock()
	relay.noCouch = true
	relay.mu.Unlock()
	if _, err := c.GetCouch(ctx); !errors.Is(err, ErrNoCouch) {
		t.Fatalf("an older relay: %v", err)
	}
}

func TestHearsAboutReleasesFromTheRelay(t *testing.T) {
	relay := newFakeRelay(t)
	heard := make(chan string, 1)
	c, err := New(Options{
		File:      filepath.Join(t.TempDir(), "remote.json"),
		Relay:     relay.server.URL,
		Name:      func() string { return "Test Room" },
		Version:   "1.2.3",
		OnRelease: func(tag string) { heard <- tag },
	})
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go c.Run(ctx, dashboard())
	if err := c.SetEnabled(true); err != nil {
		t.Fatal(err)
	}
	waitFor(t, "the device to come online", func() bool { return c.Status(ctx).State == StateOnline })

	res, err := relay.send(http.MethodPost, "/_relay/release", `{"tag":"v1.3.0"}`)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != http.StatusAccepted {
		t.Fatalf("the device answered %d", res.StatusCode)
	}
	select {
	case tag := <-heard:
		if tag != "v1.3.0" {
			t.Fatalf("the device heard %q", tag)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("the device was not told")
	}

	// Anything else of the relay's is not the dashboard's either.
	for _, call := range [][2]string{{http.MethodGet, "/_relay/release"}, {http.MethodPost, "/_relay/other"}} {
		res, err := relay.send(call[0], call[1], "")
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		if res.StatusCode != http.StatusNotFound {
			t.Errorf("%s %s answered %d", call[0], call[1], res.StatusCode)
		}
	}
	select {
	case tag := <-heard:
		t.Fatalf("the device heard %q from a request that was not an announcement", tag)
	case <-time.After(50 * time.Millisecond):
	}
}

func TestTheRelayKnowsWhetherThereAreLinks(t *testing.T) {
	relay := newFakeRelay(t)
	var out atomic.Bool
	out.Store(true)
	c, err := New(Options{File: filepath.Join(t.TempDir(), "remote.json"), Relay: relay.server.URL, Sharing: out.Load})
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	// While remote access is off there is nobody to tell.
	if err := c.TellSharing(ctx); err != nil {
		t.Fatal(err)
	}
	if err := c.SetEnabled(true); err != nil {
		t.Fatal(err)
	}
	go c.Run(ctx, dashboard())
	waitFor(t, "the device to connect", func() bool { return c.Status(ctx).State == StateOnline })
	says := func(open bool, told int, when string) {
		t.Helper()
		if err := c.TellSharing(ctx); err != nil {
			t.Fatalf("%s: %v", when, err)
		}
		relay.mu.Lock()
		defer relay.mu.Unlock()
		if relay.shares != open || relay.told != told {
			t.Fatalf("%s: the relay was told %v, %d times", when, relay.shares, relay.told)
		}
	}
	// It said so as it connected.
	says(true, 0, "at first")
	out.Store(false)
	says(false, 1, "when the last link ends")
	says(false, 1, "again")
	out.Store(true)
	says(true, 2, "when a link is made")
}

func TestAVisitorIsToldApart(t *testing.T) {
	seen := ""
	handler := http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) { seen = fmt.Sprint(Visitor(r)) })
	req := httptest.NewRequest(http.MethodGet, "/s/abc", nil)
	req.Header.Set("X-Livingroom-Remote-Share", "1")
	if handler.ServeHTTP(nil, req); seen != "false" {
		t.Error("somebody at home is taken for a visitor")
	}
	if Tunneled(handler).ServeHTTP(nil, req); seen != "true" {
		t.Error("a visitor is not")
	}
	if Tunneled(handler).ServeHTTP(nil, httptest.NewRequest(http.MethodGet, "/", nil)); seen != "false" {
		t.Error("everybody from outside is taken for a visitor")
	}
}
