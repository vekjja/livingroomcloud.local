package remote

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"math/rand/v2"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/coder/websocket"
	"github.com/hashicorp/yamux"
)

// DefaultRelay is the relay devices connect to unless they are told another.
const DefaultRelay = "https://cloud.livingroom.cloud"

const tunnelProtocol = "livingroom-tunnel.v1"

// States a device can be in.
const (
	StateOff        = "off"
	StateConnecting = "connecting"
	StateOnline     = "online"
	StateOffline    = "offline"
)

const (
	firstRetry = time.Second
	lastRetry  = time.Minute
	// A connection that lasted this long was a working one. The next retry
	// starts from the short wait again.
	settled = 30 * time.Second
	// How long what the relay said about the owner is believed.
	linkFresh = 10 * time.Second
)

// ErrOff is returned when something needs the relay and remote access is off.
var ErrOff = errors.New("remote access is off")

// ErrUpdateRequired is returned when the relay no longer serves this
// device's release. Updating the device, from its own network, fixes it.
var ErrUpdateRequired = errors.New("this device needs an update before it can be reached from outside")

// ErrLinked is returned when a code is asked for by a device that already
// belongs to an account.
var ErrLinked = errors.New("this device is already linked to an account")

// Options is what a Client is built from.
type Options struct {
	// File holds the device's key and whether remote access is on.
	File string
	// Relay is the relay's address. Empty is DefaultRelay.
	Relay string
	// Name is what the device calls itself, shown in the owner's device list,
	// and Label the network name made from it, which its address under the
	// relay is.
	Name  func() string
	Label func() string
	// Version is this server's release.
	Version string
	// OnRelease is told when the relay says a release was just published,
	// with its tag, such as "v0.6.0". It is called on its own goroutine.
	OnRelease func(tag string)
	// Sharing reports whether there are links out, for people without an
	// account to open. The relay lets them through to the device only then.
	Sharing func() bool
}

// Status is what the dashboard shows about remote access.
type Status struct {
	Enabled bool   `json:"enabled"`
	State   string `json:"state"`
	// Error says why the device is offline, in words for the dashboard.
	Error string `json:"error,omitempty"`
	// URL is where the dashboard is reached from outside.
	URL string `json:"url,omitempty"`
	// Linked says an account owns this device. Owner is that person's name.
	Linked bool   `json:"linked"`
	Owner  string `json:"owner,omitempty"`
	Relay  string `json:"relay"`
}

// Pairing is a code to type in on the site to claim this device.
type Pairing struct {
	Code      string `json:"code"`
	ExpiresIn int    `json:"expiresIn"`
	ClaimURL  string `json:"claimUrl"`
}

// Client keeps the connection to the relay.
type Client struct {
	file    string
	relay   *url.URL
	name    func() string
	label   func() string
	version string
	http    *http.Client
	// onRelease is told about a release the relay announces.
	onRelease func(tag string)
	sharing   func() bool

	mu      sync.Mutex
	saved   saved
	key     ed25519.PrivateKey
	state   string
	problem string
	link    linkInfo
	// wake is signalled when remote access is switched on or off.
	wake chan struct{}
	// hangUp ends the connection that is open now.
	hangUp context.CancelFunc
	// toldSharing is what the relay was last told about links.
	toldSharing bool
}

type linkInfo struct {
	URL    string `json:"url"`
	Linked bool   `json:"linked"`
	Owner  string `json:"owner"`
	at     time.Time
}

// New reads the saved state. It does not connect; Run does.
func New(opts Options) (*Client, error) {
	address := opts.Relay
	if address == "" {
		address = DefaultRelay
	}
	relay, err := url.Parse(strings.TrimRight(address, "/"))
	if err != nil || relay.Host == "" || (relay.Scheme != "https" && relay.Scheme != "http") {
		return nil, fmt.Errorf("the relay address %q is not an http or https address", address)
	}
	state, err := load(opts.File)
	if err != nil {
		return nil, fmt.Errorf("remote access settings %s: %w", opts.File, err)
	}
	name, label := opts.Name, opts.Label
	if name == nil {
		name = func() string { return "" }
	}
	if label == nil {
		label = func() string { return "" }
	}
	sharing := opts.Sharing
	if sharing == nil {
		sharing = func() bool { return false }
	}
	c := &Client{
		file:      opts.File,
		relay:     relay,
		name:      name,
		label:     label,
		version:   opts.Version,
		http:      &http.Client{Timeout: 20 * time.Second},
		onRelease: opts.OnRelease,
		sharing:   sharing,
		saved:     state,
		state:     StateOff,
		wake:      make(chan struct{}, 1),
	}
	if state.Enabled {
		c.state = StateConnecting
	}
	return c, nil
}

// SetEnabled switches remote access on or off and remembers the choice.
func (c *Client) SetEnabled(on bool) error {
	c.mu.Lock()
	if c.saved.Enabled == on {
		c.mu.Unlock()
		return nil
	}
	next := c.saved
	next.Enabled = on
	if on {
		// Make the key now, so a failure to save it is reported here.
		if _, _, err := next.key(); err != nil {
			c.mu.Unlock()
			return err
		}
	}
	if err := next.store(c.file); err != nil {
		c.mu.Unlock()
		return err
	}
	c.saved = next
	c.key = nil
	hangUp := c.hangUp
	if on {
		c.state, c.problem = StateConnecting, ""
	} else {
		c.state, c.problem = StateOff, ""
		c.link = linkInfo{}
	}
	c.mu.Unlock()

	if !on && hangUp != nil {
		hangUp()
	}
	select {
	case c.wake <- struct{}{}:
	default:
	}
	slog.Info("🌍 remote access", "enabled", on)
	return nil
}

// ErrNameTaken is the relay saying that another device already goes by the
// network name.
var ErrNameTaken = errors.New("another device already goes by that name")

// CheckName asks the relay whether the device may go by a network name, before
// remote access is turned on. A device that is in an account takes the name
// then, and its address under livingroom.cloud changes with it. A relay from
// before there were names lets any name through.
func (c *Client) CheckName(ctx context.Context, label, name string) error {
	header, err := c.proof(ctx)
	if err != nil {
		return err
	}
	body, _ := json.Marshal(map[string]string{"label": label, "name": name})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.relay.String()+"/v1/device/name", bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header = header
	req.Header.Set("Content-Type", "application/json")
	res, err := c.http.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	switch {
	case res.StatusCode == http.StatusConflict:
		return ErrNameTaken
	case res.StatusCode == http.StatusNotFound || res.StatusCode == http.StatusMethodNotAllowed:
		return nil
	case res.StatusCode < 200 || res.StatusCode > 299:
		return fmt.Errorf("the relay answered %s", res.Status)
	}
	return nil
}

// Enabled reports whether remote access is switched on.
func (c *Client) Enabled() bool { return c.enabled() }

func (c *Client) enabled() bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.saved.Enabled
}

// signer returns the device's key, loading or making it on first use.
func (c *Client) signer() (ed25519.PrivateKey, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.key != nil {
		return c.key, nil
	}
	key, made, err := c.saved.key()
	if err != nil {
		return nil, err
	}
	if made {
		if err := c.saved.store(c.file); err != nil {
			return nil, err
		}
	}
	c.key = key
	return key, nil
}

// Status is the current state. While the device is online it also asks the
// relay, at most every few seconds, whether an account owns the device.
func (c *Client) Status(ctx context.Context) Status {
	c.mu.Lock()
	out := Status{
		Enabled: c.saved.Enabled,
		State:   c.state,
		Error:   c.problem,
		URL:     c.link.URL,
		Linked:  c.link.Linked,
		Owner:   c.link.Owner,
		Relay:   c.relay.String(),
	}
	stale := c.state == StateOnline && time.Since(c.link.at) > linkFresh
	c.mu.Unlock()
	if stale {
		// The dashboard is waiting for this answer. Old news is better than
		// a slow one.
		ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
		defer cancel()
		if link, err := c.refreshLink(ctx); err == nil {
			out.URL, out.Linked, out.Owner = link.URL, link.Linked, link.Owner
		}
	}
	return out
}

func (c *Client) refreshLink(ctx context.Context) (linkInfo, error) {
	var link linkInfo
	if err := c.call(ctx, http.MethodGet, "/v1/device", &link); err != nil {
		return link, err
	}
	link.at = time.Now()
	c.mu.Lock()
	if c.saved.Enabled {
		c.link = link
	}
	c.mu.Unlock()
	return link, nil
}

// Pair asks the relay for a code. Whoever types it in on the site, signed
// in, becomes this device's owner.
func (c *Client) Pair(ctx context.Context) (Pairing, error) {
	var pairing Pairing
	if !c.enabled() {
		return pairing, ErrOff
	}
	err := c.call(ctx, http.MethodPost, "/v1/device/pairing", &pairing)
	return pairing, err
}

// Unlink takes this device out of its owner's account.
func (c *Client) Unlink(ctx context.Context) error {
	if !c.enabled() {
		return ErrOff
	}
	if err := c.call(ctx, http.MethodDelete, "/v1/device/link", nil); err != nil {
		return err
	}
	c.mu.Lock()
	c.link.Linked, c.link.Owner, c.link.at = false, "", time.Now()
	c.mu.Unlock()
	slog.Info("🌍 unlinked from its account")
	return nil
}

// TellSharing has the relay know whether there are links out, when that is
// not what it was told. It is told as the device connects too.
func (c *Client) TellSharing(ctx context.Context) error {
	c.mu.Lock()
	open, online := c.sharing(), c.state == StateOnline
	same := c.toldSharing == open
	c.mu.Unlock()
	if same || !online {
		return nil
	}
	header, err := c.proof(ctx)
	if err != nil {
		return err
	}
	body, _ := json.Marshal(map[string]bool{"open": open})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.relay.String()+"/v1/device/shares", bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header = header
	req.Header.Set("Content-Type", "application/json")
	res, err := c.http.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode < 200 || res.StatusCode > 299 {
		return fmt.Errorf("the relay answered %s", res.Status)
	}
	c.mu.Lock()
	c.toldSharing = open
	c.mu.Unlock()
	return nil
}

// proof asks the relay for a challenge and signs it. The headers it returns
// show the relay which device is calling. Each proof works once.
func (c *Client) proof(ctx context.Context) (http.Header, error) {
	key, err := c.signer()
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.relay.String()+"/v1/challenge", nil)
	if err != nil {
		return nil, err
	}
	res, err := c.http.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	var body struct {
		Challenge string `json:"challenge"`
	}
	if res.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("the relay answered %s", res.Status)
	}
	if err := json.NewDecoder(io.LimitReader(res.Body, 1<<12)).Decode(&body); err != nil || body.Challenge == "" {
		return nil, errors.New("the relay sent no challenge")
	}
	header := http.Header{}
	header.Set("X-Device-Key", b64.EncodeToString(key.Public().(ed25519.PublicKey)))
	header.Set("X-Device-Challenge", body.Challenge)
	header.Set("X-Device-Signature", b64.EncodeToString(ed25519.Sign(key, []byte(proofPrefix+body.Challenge))))
	// The relay may stop serving releases that are too old to understand.
	// It can only say so when it knows which one is calling.
	header.Set("X-Device-Version", c.version)
	return header, nil
}

// call makes one request to the relay as this device.
func (c *Client) call(ctx context.Context, method, path string, out any) error {
	header, err := c.proof(ctx)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, method, c.relay.String()+path, nil)
	if err != nil {
		return err
	}
	req.Header = header
	res, err := c.http.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode == http.StatusConflict {
		return ErrLinked
	}
	if res.StatusCode == http.StatusUpgradeRequired {
		return ErrUpdateRequired
	}
	if res.StatusCode < 200 || res.StatusCode > 299 {
		var failure struct {
			Error string `json:"error"`
		}
		_ = json.NewDecoder(io.LimitReader(res.Body, 1<<12)).Decode(&failure)
		if failure.Error != "" {
			return errors.New(failure.Error)
		}
		return fmt.Errorf("the relay answered %s", res.Status)
	}
	if out == nil {
		return nil
	}
	return json.NewDecoder(io.LimitReader(res.Body, 1<<16)).Decode(out)
}

// Run keeps the device connected for as long as remote access is on. handler
// answers the requests that arrive through the relay. Run returns when ctx
// is done.
func (c *Client) Run(ctx context.Context, handler http.Handler) {
	handler = Tunneled(handler)
	wait := firstRetry
	for ctx.Err() == nil {
		if !c.enabled() {
			select {
			case <-ctx.Done():
				return
			case <-c.wake:
			}
			wait = firstRetry
			continue
		}
		started := time.Now()
		err := c.serve(ctx, handler)
		if ctx.Err() != nil {
			return
		}
		if !c.enabled() {
			continue
		}
		if time.Since(started) > settled {
			wait = firstRetry
		}
		c.setState(StateOffline, problemFor(err))
		slog.Warn("🌍 lost the relay", "err", err, "retry_in", wait.String())
		// A little randomness, so devices that lost the relay together do
		// not all come back in the same instant.
		pause := wait + time.Duration(rand.Int64N(int64(wait/2)+1))
		select {
		case <-ctx.Done():
			return
		case <-c.wake:
		case <-time.After(pause):
		}
		if wait *= 2; wait > lastRetry {
			wait = lastRetry
		}
	}
}

func (c *Client) setState(state, problem string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if !c.saved.Enabled {
		return
	}
	c.state, c.problem = state, problem
}

// serve opens one connection to the relay and answers requests on it until
// it ends.
func (c *Client) serve(parent context.Context, handler http.Handler) error {
	ctx, cancel := context.WithCancel(parent)
	defer cancel()
	c.mu.Lock()
	c.hangUp = cancel
	c.mu.Unlock()
	c.setState(StateConnecting, "")

	dialCtx, dialDone := context.WithTimeout(ctx, 30*time.Second)
	header, err := c.proof(dialCtx)
	if err != nil {
		dialDone()
		return err
	}
	header.Set("X-Device-Name", c.name())
	header.Set("X-Device-Label", c.label())
	sharing := c.sharing()
	if sharing {
		header.Set("X-Device-Shares", "1")
	}
	ws, res, err := websocket.Dial(dialCtx, c.tunnelURL(), &websocket.DialOptions{
		HTTPHeader:   header,
		Subprotocols: []string{tunnelProtocol},
	})
	dialDone()
	if err != nil {
		if res != nil && res.StatusCode == http.StatusUpgradeRequired {
			return ErrUpdateRequired
		}
		return err
	}
	if ws.Subprotocol() != tunnelProtocol {
		_ = ws.Close(websocket.StatusPolicyViolation, "unknown tunnel protocol")
		return errors.New("the relay does not speak this tunnel protocol")
	}
	// The tunnel's frames are larger than the default message limit.
	ws.SetReadLimit(-1)

	// One connection carries many streams. The relay opens a stream for
	// each request, and each stream is served like any other connection.
	session, err := yamux.Server(websocket.NetConn(ctx, ws, websocket.MessageBinary), muxConfig())
	if err != nil {
		_ = ws.Close(websocket.StatusInternalError, "")
		return err
	}
	defer session.Close()

	server := &http.Server{
		Handler:           c.fromRelay(handler),
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       2 * time.Minute,
		// No write timeout: a film is one response that lasts for hours.
	}
	c.mu.Lock()
	c.toldSharing = sharing
	c.mu.Unlock()
	c.setState(StateOnline, "")
	if key, err := c.signer(); err == nil {
		slog.Info("🌍 reachable through the relay", "relay", c.relay.Host, "device", deviceID(key.Public().(ed25519.PublicKey)))
	}
	go func() {
		// Ask who owns the device once, so the first status has it.
		if _, err := c.refreshLink(ctx); err != nil && ctx.Err() == nil {
			slog.Debug("🌍 could not ask the relay about this device", "err", err)
		}
	}()

	done := make(chan error, 1)
	go func() { done <- server.Serve(session) }()
	select {
	case err = <-done:
	case <-ctx.Done():
		err = ctx.Err()
	}
	_ = server.Close()
	return err
}

func (c *Client) tunnelURL() string {
	tunnel := *c.relay
	if tunnel.Scheme == "https" {
		tunnel.Scheme = "wss"
	} else {
		tunnel.Scheme = "ws"
	}
	tunnel.Path = "/v1/tunnel"
	return tunnel.String()
}

func muxConfig() *yamux.Config {
	cfg := yamux.DefaultConfig()
	cfg.EnableKeepAlive = true
	cfg.KeepAliveInterval = 20 * time.Second
	// A film is one long response. A window this size keeps it moving
	// without holding much memory for each stream on a small device.
	cfg.MaxStreamWindowSize = 1 << 20
	cfg.LogOutput = io.Discard
	return cfg
}

// problemFor puts a connection failure in words for the dashboard.
func problemFor(err error) string {
	if errors.Is(err, ErrUpdateRequired) {
		return "This device needs an update before it can be reached from outside. Install it under Settings, About"
	}
	if err == nil || errors.Is(err, context.Canceled) {
		return "The connection to the relay was closed"
	}
	var netErr interface{ Timeout() bool }
	if errors.As(err, &netErr) && netErr.Timeout() {
		return "The relay did not answer in time"
	}
	text := err.Error()
	switch {
	case strings.Contains(text, "no such host"), strings.Contains(text, "network is unreachable"), strings.Contains(text, "connection refused"):
		return "The relay cannot be reached. Check the internet connection"
	case strings.Contains(text, "certificate"):
		return "The relay's certificate could not be checked. Check the date and time on this device"
	}
	return "The connection to the relay was lost"
}

type viaKey struct{}

// Tunneled marks every request the handler is given as one that came
// through the relay. Run wraps the handler it serves the tunnel with.
func Tunneled(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		next.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), viaKey{}, true)))
	})
}

// Via reports whether a request came through the relay, from outside this
// network. It is set from how the request arrived, not from anything the
// request says about itself, so a request on the local network cannot pass
// for a remote one or the other way round.
func Via(r *http.Request) bool {
	via, _ := r.Context().Value(viaKey{}).(bool)
	return via
}

// ClientIP is the address of the browser behind a request that came through
// the relay. The relay puts it in X-Forwarded-For.
func ClientIP(r *http.Request) string {
	if !Via(r) {
		return ""
	}
	return strings.TrimSpace(r.Header.Get("X-Forwarded-For"))
}

// headerRole is what the relay says about the person behind a request:
// "admin" or "viewer". The relay sets it on every request it forwards, over
// anything the browser sent.
const headerRole = "X-Livingroom-Remote-Role"

// headerDownloader is "1" beside a role of "viewer" for a downloader. The
// relay says it this way because a device from before there were
// downloaders takes a role it does not know for an admin.
const headerDownloader = "X-Livingroom-Remote-Downloader"

// Role is the role the relay gave the person behind a request that came
// through it: their device's owner, or a guest on its couch. A request
// from this network has no say in it. A relay from before there were roles
// says nothing, and everyone it lets in was then the owner or a guest with
// the owner's reach, so that counts as admin.
func Role(r *http.Request) string {
	if !Via(r) {
		return ""
	}
	if strings.EqualFold(strings.TrimSpace(r.Header.Get(headerRole)), "viewer") {
		if strings.TrimSpace(r.Header.Get(headerDownloader)) == "1" {
			return "downloader"
		}
		return "viewer"
	}
	return "admin"
}

// headerShare is "1" on a request from somebody who opened a link to one
// video or song, and has no account. The relay sets or removes it on every
// request it forwards.
const headerShare = "X-Livingroom-Remote-Share"

// Visitor reports whether a request is from somebody with a link, who may
// have what the link is for and nothing else.
func Visitor(r *http.Request) bool {
	return Via(r) && r.Header.Get(headerShare) != ""
}

// relayPrefix is where the relay itself talks to the device. The relay
// never forwards a browser's request for an address under it, so a request
// there that came down the tunnel is the relay's own.
const relayPrefix = "/_relay/"

// fromRelay answers what the relay says to the device, and passes every
// other request on to the dashboard.
//
// POST /_relay/release {"tag":"v0.6.0"} is a release that was just
// published. The device looks for it soon, at a moment of its own: the
// message is only a reason to look, and the release is checked with GitHub
// as on every other look.
func (c *Client) fromRelay(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasPrefix(r.URL.Path, relayPrefix) {
			next.ServeHTTP(w, r)
			return
		}
		if r.Method != http.MethodPost || r.URL.Path != relayPrefix+"release" {
			http.NotFound(w, r)
			return
		}
		var body struct {
			Tag string `json:"tag"`
		}
		_ = json.NewDecoder(io.LimitReader(r.Body, 1<<12)).Decode(&body)
		tag := strings.TrimSpace(body.Tag)
		slog.Info("📣 the relay says a release is out", "tag", tag)
		if c.onRelease != nil {
			go c.onRelease(tag)
		}
		w.WriteHeader(http.StatusAccepted)
	})
}
