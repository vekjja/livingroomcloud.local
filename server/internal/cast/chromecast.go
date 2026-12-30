package cast

import (
	"context"
	"crypto/tls"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"sync"
	"time"
)

// A Chromecast is steered over one TLS connection to its port 8009. Each
// message is a small protocol buffer that carries a channel and a line of
// JSON. Four channels are used here: the connection itself, a heartbeat,
// the device ("launch the player", the volume), and the player on it
// ("load this address", pause, seek).

const (
	castSender   = "sender-0"
	castReceiver = "receiver-0"

	nsConnection = "urn:x-cast:com.google.cast.tp.connection"
	nsHeartbeat  = "urn:x-cast:com.google.cast.tp.heartbeat"
	nsReceiver   = "urn:x-cast:com.google.cast.receiver"
	nsMedia      = "urn:x-cast:com.google.cast.media"

	// The player every Chromecast has, which plays an address it is given.
	defaultPlayer = "CC1AD845"

	heartbeatEvery = 5 * time.Second
	maxCastMessage = 1 << 20
	// The player is asked this many times in a row what plays, and answers
	// that nothing does, before that is believed.
	emptyBeforeGone = 3
)

// castMessage is one message on the wire.
type castMessage struct {
	source      string
	destination string
	namespace   string
	payload     string
}

// encodeCast writes m as the protocol buffer CastMessage: the version (0),
// who it is from and for, the channel, the kind of payload (0, a string),
// and the payload.
func encodeCast(m castMessage) []byte {
	out := make([]byte, 4, 64+len(m.payload))
	out = append(out, 0x08, 0)
	text := func(field byte, value string) {
		out = append(out, field<<3|2)
		out = binary.AppendUvarint(out, uint64(len(value)))
		out = append(out, value...)
	}
	text(2, m.source)
	text(3, m.destination)
	text(4, m.namespace)
	out = append(out, 0x28, 0)
	text(6, m.payload)
	binary.BigEndian.PutUint32(out, uint32(len(out)-4))
	return out
}

// decodeCast reads the body of a CastMessage, without its length.
func decodeCast(body []byte) (castMessage, error) {
	var m castMessage
	for len(body) > 0 {
		tag, n := binary.Uvarint(body)
		if n <= 0 {
			return m, errors.New("cast: bad message")
		}
		body = body[n:]
		field, wire := tag>>3, tag&7
		switch wire {
		case 0:
			_, n := binary.Uvarint(body)
			if n <= 0 {
				return m, errors.New("cast: bad message")
			}
			body = body[n:]
		case 1:
			if len(body) < 8 {
				return m, errors.New("cast: bad message")
			}
			body = body[8:]
		case 5:
			if len(body) < 4 {
				return m, errors.New("cast: bad message")
			}
			body = body[4:]
		case 2:
			size, n := binary.Uvarint(body)
			if n <= 0 || size > uint64(len(body)-n) {
				return m, errors.New("cast: bad message")
			}
			value := string(body[n : n+int(size)])
			body = body[n+int(size):]
			switch field {
			case 2:
				m.source = value
			case 3:
				m.destination = value
			case 4:
				m.namespace = value
			case 6:
				m.payload = value
			}
		default:
			return m, errors.New("cast: bad message")
		}
	}
	return m, nil
}

// castVolume is how loud the device is.
type castVolume struct {
	Level *float64 `json:"level,omitempty"`
	Muted *bool    `json:"muted,omitempty"`
}

// castReply is what is read out of any answer.
type castReply struct {
	Type      string `json:"type"`
	RequestID int    `json:"requestId"`
	Reason    string `json:"reason"`
	// Receiver is what the device said about itself, and Media what the
	// player said about what it plays. Each is read from its own answer.
	Receiver *castReceiverStatus `json:"-"`
	Media    []castMediaStatus   `json:"-"`
}

type castReceiverStatus struct {
	Applications []struct {
		AppID       string `json:"appId"`
		SessionID   string `json:"sessionId"`
		TransportID string `json:"transportId"`
	} `json:"applications"`
	Volume castVolume `json:"volume"`
}

type castMediaStatus struct {
	MediaSessionID int     `json:"mediaSessionId"`
	PlayerState    string  `json:"playerState"`
	IdleReason     string  `json:"idleReason"`
	CurrentTime    float64 `json:"currentTime"`
	Media          *struct {
		Duration *float64 `json:"duration"`
	} `json:"media"`
}

type chromecast struct {
	conn net.Conn
	name string
	// write is held by whoever is sending.
	write sync.Mutex

	mu     sync.Mutex
	nextID int
	waits  map[int]chan castReply
	// transport and session name the player once it was launched.
	transport string
	session   string
	// changed is closed and made again whenever the device says something
	// about itself.
	changed chan struct{}
	// gone says the player is not on the device any more.
	gone bool
	// mediaSession is what was loaded, and last what the device last said
	// about it. final is how it came to its end.
	mediaSession int
	last         castMediaStatus
	final        string
	empty        int
	duration     float64
	volume       float64
	muted        bool
	err          error

	closed chan struct{}
	once   sync.Once
}

func dialChromecast(ctx context.Context, d Device) (renderer, error) {
	dialer := &tls.Dialer{
		NetDialer: &net.Dialer{Timeout: commandLimit},
		// A Chromecast shows a certificate it made itself, for no name, so
		// there is nothing to check it against. What goes over this
		// connection is an address on this server and which buttons were
		// pressed.
		Config: &tls.Config{InsecureSkipVerify: true},
	}
	conn, err := dialer.DialContext(ctx, "tcp", d.addr)
	if err != nil {
		return nil, err
	}
	c := &chromecast{conn: conn, name: d.Name, waits: map[int]chan castReply{}, changed: make(chan struct{}), closed: make(chan struct{}), volume: -1}
	go c.read()
	go c.heartbeat()
	if err := c.send(castReceiver, nsConnection, map[string]any{"type": "CONNECT"}); err != nil {
		c.Close()
		return nil, err
	}
	// How loud it is, for the remote, before anything plays.
	asking, cancel := context.WithTimeout(ctx, 2*time.Second)
	_, _ = c.request(asking, castReceiver, nsReceiver, map[string]any{"type": "GET_STATUS"})
	cancel()
	return c, nil
}

func (c *chromecast) LocalIP() string {
	host, _, _ := net.SplitHostPort(c.conn.LocalAddr().String())
	return host
}

func (c *chromecast) Close() {
	c.once.Do(func() {
		close(c.closed)
		_ = c.conn.Close()
	})
}

func (c *chromecast) send(to, namespace string, payload map[string]any) error {
	text, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	c.write.Lock()
	defer c.write.Unlock()
	_ = c.conn.SetWriteDeadline(time.Now().Add(commandLimit))
	_, err = c.conn.Write(encodeCast(castMessage{source: castSender, destination: to, namespace: namespace, payload: string(text)}))
	return err
}

// request sends a payload with a number and waits for the answer with it.
func (c *chromecast) request(ctx context.Context, to, namespace string, payload map[string]any) (castReply, error) {
	c.mu.Lock()
	c.nextID++
	id := c.nextID
	wait := make(chan castReply, 1)
	c.waits[id] = wait
	c.mu.Unlock()
	defer func() {
		c.mu.Lock()
		delete(c.waits, id)
		c.mu.Unlock()
	}()
	payload["requestId"] = id
	if err := c.send(to, namespace, payload); err != nil {
		return castReply{}, err
	}
	select {
	case reply := <-wait:
		return reply, nil
	case <-ctx.Done():
		return castReply{}, ctx.Err()
	case <-c.closed:
		return castReply{}, c.failure()
	}
}

func (c *chromecast) failure() error {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.err != nil {
		return c.err
	}
	return errors.New("cast: the connection is closed")
}

func (c *chromecast) heartbeat() {
	ticker := time.NewTicker(heartbeatEvery)
	defer ticker.Stop()
	for {
		select {
		case <-c.closed:
			return
		case <-ticker.C:
			if c.send(castReceiver, nsHeartbeat, map[string]any{"type": "PING"}) != nil {
				c.Close()
				return
			}
		}
	}
}

func (c *chromecast) read() {
	defer c.Close()
	head := make([]byte, 4)
	for {
		// The device pings as well, so a silence this long is a lost one.
		_ = c.conn.SetReadDeadline(time.Now().Add(6 * heartbeatEvery))
		if _, err := io.ReadFull(c.conn, head); err != nil {
			c.fail(err)
			return
		}
		size := binary.BigEndian.Uint32(head)
		if size > maxCastMessage {
			c.fail(errors.New("cast: a message too large"))
			return
		}
		body := make([]byte, size)
		if _, err := io.ReadFull(c.conn, body); err != nil {
			c.fail(err)
			return
		}
		m, err := decodeCast(body)
		if err != nil {
			c.fail(err)
			return
		}
		c.handle(m)
	}
}

func (c *chromecast) fail(err error) {
	c.mu.Lock()
	if c.err == nil {
		c.err = err
	}
	c.mu.Unlock()
}

func (c *chromecast) handle(m castMessage) {
	var reply castReply
	if json.Unmarshal([]byte(m.payload), &reply) != nil {
		return
	}
	switch {
	case m.namespace == nsHeartbeat:
		if reply.Type == "PING" {
			_ = c.send(m.source, nsHeartbeat, map[string]any{"type": "PONG"})
		}
		return
	case m.namespace == nsConnection:
		// The player closed its side: it is gone from the device.
		if reply.Type == "CLOSE" {
			c.mu.Lock()
			if m.source == c.transport && c.transport != "" {
				c.gone = true
			}
			c.mu.Unlock()
		}
		return
	case reply.Type == "RECEIVER_STATUS":
		var full struct {
			Status json.RawMessage `json:"status"`
		}
		_ = json.Unmarshal([]byte(m.payload), &full)
		reply.Receiver = &castReceiverStatus{}
		_ = json.Unmarshal(full.Status, reply.Receiver)
		c.mu.Lock()
		if v := reply.Receiver.Volume; v.Level != nil {
			c.volume = *v.Level
		}
		if v := reply.Receiver.Volume; v.Muted != nil {
			c.muted = *v.Muted
		}
		if c.session != "" {
			still := false
			for _, app := range reply.Receiver.Applications {
				still = still || app.SessionID == c.session
			}
			// Somebody else's app has the device now, or none.
			if !still {
				c.gone = true
			}
		}
		close(c.changed)
		c.changed = make(chan struct{})
		c.mu.Unlock()
	case reply.Type == "MEDIA_STATUS":
		var full struct {
			Status []castMediaStatus `json:"status"`
		}
		_ = json.Unmarshal([]byte(m.payload), &full)
		reply.Media = full.Status
		c.mu.Lock()
		c.take(full.Status)
		c.mu.Unlock()
	}
	if reply.RequestID > 0 {
		c.mu.Lock()
		wait := c.waits[reply.RequestID]
		c.mu.Unlock()
		if wait != nil {
			select {
			case wait <- reply:
			default:
			}
		}
	}
}

// take keeps what the player said about what was loaded. Its caller holds mu.
func (c *chromecast) take(list []castMediaStatus) {
	for _, st := range list {
		if c.mediaSession != 0 && st.MediaSessionID != c.mediaSession {
			continue
		}
		c.last = st
		if st.Media != nil && st.Media.Duration != nil && *st.Media.Duration > 0 {
			c.duration = *st.Media.Duration
		}
		if st.PlayerState == "IDLE" && st.IdleReason != "" && c.mediaSession != 0 {
			c.final = st.IdleReason
		}
	}
}

// launch starts the player on the device, or finds the one that is running.
func (c *chromecast) launch(ctx context.Context) error {
	c.mu.Lock()
	ready := c.transport != "" && !c.gone
	c.mu.Unlock()
	if ready {
		return nil
	}
	reply, err := c.request(ctx, castReceiver, nsReceiver, map[string]any{"type": "LAUNCH", "appId": defaultPlayer})
	if err != nil {
		return err
	}
	for {
		if reply.Type == "LAUNCH_ERROR" {
			return fmt.Errorf("cast: the player did not start: %s", reply.Reason)
		}
		if reply.Receiver != nil {
			for _, app := range reply.Receiver.Applications {
				if app.AppID != defaultPlayer || app.TransportID == "" {
					continue
				}
				c.mu.Lock()
				c.transport, c.session, c.gone = app.TransportID, app.SessionID, false
				c.mu.Unlock()
				return c.send(app.TransportID, nsConnection, map[string]any{"type": "CONNECT"})
			}
		}
		// The answer came before the player was listed. The device says
		// so again when it is, and is asked in case that was missed.
		c.mu.Lock()
		changed := c.changed
		c.mu.Unlock()
		select {
		case <-changed:
		case <-time.After(500 * time.Millisecond):
		case <-ctx.Done():
			return ctx.Err()
		case <-c.closed:
			return c.failure()
		}
		asking, cancel := context.WithTimeout(ctx, 2*time.Second)
		reply, err = c.request(asking, castReceiver, nsReceiver, map[string]any{"type": "GET_STATUS"})
		cancel()
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if err != nil {
			reply = castReply{}
		}
	}
}

func (c *chromecast) Load(ctx context.Context, m Media, at float64) error {
	if err := c.launch(ctx); err != nil {
		return err
	}
	// 0 is any, 1 a film, 3 a song.
	metadata := map[string]any{"metadataType": 0, "title": m.Title}
	if m.Subtitle != "" {
		metadata["subtitle"] = m.Subtitle
	}
	if m.art != "" {
		metadata["images"] = []map[string]any{{"url": m.art}}
	}
	media := map[string]any{
		"contentId":   m.url,
		"contentType": m.Type,
		"streamType":  "BUFFERED",
		"metadata":    metadata,
	}
	if m.Duration > 0 {
		media["duration"] = m.Duration
	}
	c.mu.Lock()
	to := c.transport
	// What comes in about the film before this one is not about this one.
	c.mediaSession, c.final, c.empty, c.duration = 0, "", 0, 0
	c.last = castMediaStatus{}
	c.mu.Unlock()
	reply, err := c.request(ctx, to, nsMedia, map[string]any{"type": "LOAD", "media": media, "autoplay": true, "currentTime": at})
	if err != nil {
		return err
	}
	if reply.Type != "MEDIA_STATUS" {
		return fmt.Errorf("cast: the device turned it down: %s", reply.Type)
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if len(reply.Media) > 0 {
		c.mediaSession = reply.Media[0].MediaSessionID
		c.take(reply.Media)
	}
	return nil
}

// media sends one of the player's commands about what was loaded.
func (c *chromecast) media(ctx context.Context, payload map[string]any) error {
	c.mu.Lock()
	to, id := c.transport, c.mediaSession
	c.mu.Unlock()
	if to == "" || id == 0 {
		return errors.New("cast: nothing is loaded")
	}
	payload["mediaSessionId"] = id
	reply, err := c.request(ctx, to, nsMedia, payload)
	if err != nil {
		return err
	}
	if reply.Type != "MEDIA_STATUS" {
		return fmt.Errorf("cast: %s", reply.Type)
	}
	return nil
}

func (c *chromecast) Play(ctx context.Context) error {
	return c.media(ctx, map[string]any{"type": "PLAY"})
}

func (c *chromecast) Pause(ctx context.Context) error {
	return c.media(ctx, map[string]any{"type": "PAUSE"})
}

func (c *chromecast) Seek(ctx context.Context, seconds float64) error {
	return c.media(ctx, map[string]any{"type": "SEEK", "currentTime": seconds})
}

// Stop closes the player, which puts the device back to what it shows when
// nothing is cast to it.
func (c *chromecast) Stop(ctx context.Context) error {
	c.mu.Lock()
	session, gone := c.session, c.gone
	c.mu.Unlock()
	if session == "" || gone {
		return nil
	}
	_, err := c.request(ctx, castReceiver, nsReceiver, map[string]any{"type": "STOP", "sessionId": session})
	return err
}

func (c *chromecast) Volume(ctx context.Context, level float64) error {
	_, err := c.request(ctx, castReceiver, nsReceiver, map[string]any{"type": "SET_VOLUME", "volume": map[string]any{"level": level}})
	return err
}

func (c *chromecast) Mute(ctx context.Context, on bool) error {
	_, err := c.request(ctx, castReceiver, nsReceiver, map[string]any{"type": "SET_VOLUME", "volume": map[string]any{"muted": on}})
	return err
}

func (c *chromecast) State(ctx context.Context) (state, error) {
	select {
	case <-c.closed:
		return state{}, c.failure()
	default:
	}
	c.mu.Lock()
	to, id := c.transport, c.mediaSession
	c.mu.Unlock()
	if to != "" && id != 0 {
		// The answer is kept by the reader, as every word of the player is.
		asking, cancel := context.WithTimeout(ctx, 2*time.Second)
		reply, err := c.request(asking, to, nsMedia, map[string]any{"type": "GET_STATUS", "mediaSessionId": id})
		cancel()
		if err != nil && ctx.Err() != nil {
			return state{}, ctx.Err()
		}
		c.mu.Lock()
		// A player that has nothing any more answers with an empty list,
		// or that it knows of no such film.
		if err == nil && (reply.Type != "MEDIA_STATUS" || len(reply.Media) == 0) {
			c.empty++
		} else if err == nil {
			c.empty = 0
		}
		c.mu.Unlock()
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	now := state{Position: c.last.CurrentTime, Duration: c.duration, Volume: c.volume, Muted: c.muted}
	switch {
	case c.final == "FINISHED":
		now.Phase = phaseEnded
	case c.final == "ERROR":
		now.Phase = phaseFailed
	case c.final != "", c.gone, c.empty >= emptyBeforeGone:
		now.Phase = phaseStopped
	case c.last.PlayerState == "PLAYING":
		now.Phase = phasePlaying
	case c.last.PlayerState == "PAUSED":
		now.Phase = phasePaused
	default:
		now.Phase = phaseLoading
	}
	return now, nil
}
