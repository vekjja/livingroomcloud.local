package cast

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"io"
	"math/big"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestMain(m *testing.M) {
	pollEvery = 20 * time.Millisecond
	os.Exit(m.Run())
}

func TestACastMessageGoesThereAndBack(t *testing.T) {
	sent := castMessage{source: "sender-0", destination: "receiver-0", namespace: nsMedia, payload: `{"type":"LOAD","requestId":7}`}
	wire := encodeCast(sent)
	if size := binary.BigEndian.Uint32(wire); int(size) != len(wire)-4 {
		t.Fatalf("length says %d, body is %d", size, len(wire)-4)
	}
	got, err := decodeCast(wire[4:])
	if err != nil || got != sent {
		t.Fatalf("decoded %+v, %v", got, err)
	}
	// A field this does not know, of each kind, is passed over.
	extra := append([]byte{0x40, 0x05, 0x49, 1, 2, 3, 4, 5, 6, 7, 8, 0x55, 1, 2, 3, 4, 0x3a, 0x02, 'h', 'i'}, wire[4:]...)
	if got, err := decodeCast(extra); err != nil || got != sent {
		t.Fatalf("with unknown fields: %+v, %v", got, err)
	}
	if _, err := decodeCast([]byte{0x12, 0x09, 'x'}); err == nil {
		t.Fatal("a cut message was read")
	}
}

// dnsRecord builds one record of an answer, with names written out in full.
func dnsRecord(name string, kind uint16, data []byte) []byte {
	out := dnsQuery([]dnsQuestion{{name, kind}})[12:]
	out = append(out, 0, 0, 0, 120)
	out = binary.BigEndian.AppendUint16(out, uint16(len(data)))
	return append(out, data...)
}

func dnsLabels(name string) []byte {
	raw := dnsQuery([]dnsQuestion{{name, 0}})[12:]
	return raw[:len(raw)-4]
}

func TestAChromecastIsReadFromItsAnswer(t *testing.T) {
	instance := "Chromecast-abc._googlecast._tcp.local"
	txt := []byte{}
	for _, pair := range []string{"id=ABC123", "fn=Living Room TV", "md=Chromecast Ultra"} {
		txt = append(txt, byte(len(pair)))
		txt = append(txt, pair...)
	}
	srv := append([]byte{0, 0, 0, 0, 0x1f, 0x49}, dnsLabels("abc.local")...)
	msg := make([]byte, 12)
	msg[2] = 0x84
	binary.BigEndian.PutUint16(msg[6:], 1)
	binary.BigEndian.PutUint16(msg[10:], 3)
	msg = append(msg, dnsRecord(castService, dnsPTR, dnsLabels(instance))...)
	msg = append(msg, dnsRecord(instance, dnsSRV, srv)...)
	msg = append(msg, dnsRecord(instance, dnsTXT, txt)...)
	msg = append(msg, dnsRecord("ABC.local", dnsA, []byte{192, 168, 1, 40})...)

	heard := newAnswers()
	heard.read(msg)
	got := heard.devices()
	if len(got) != 1 {
		t.Fatalf("devices = %+v", got)
	}
	want := Device{ID: "cc-ABC123", Name: "Living Room TV", Kind: Chromecast, Model: "Chromecast Ultra", addr: "192.168.1.40:8009"}
	if got[0] != want {
		t.Fatalf("device = %+v, want %+v", got[0], want)
	}
	if len(heard.missing()) != 0 {
		t.Fatalf("still asking for %+v", heard.missing())
	}
	// A speaker says it has no picture, and is not sent a video.
	speaker := newAnswers()
	speaker.read(msg)
	speaker.txt[strings.ToLower(instance)]["ca"] = "198660"
	if got := speaker.devices(); len(got) != 1 || !got[0].SoundOnly {
		t.Fatalf("a speaker: %+v", got)
	}
	speaker.txt[strings.ToLower(instance)]["ca"] = "198661"
	if got := speaker.devices(); len(got) != 1 || got[0].SoundOnly {
		t.Fatalf("a TV: %+v", got)
	}

	// A question is not an answer, and half an answer is asked about again.
	other := newAnswers()
	question := append([]byte(nil), msg...)
	question[2] = 0
	other.read(question)
	if len(other.devices()) != 0 {
		t.Fatal("a question was read as an answer")
	}
	half := make([]byte, 12)
	half[2] = 0x84
	binary.BigEndian.PutUint16(half[6:], 1)
	half = append(half, dnsRecord(castService, dnsPTR, dnsLabels(instance))...)
	other.read(half)
	if len(other.devices()) != 0 || len(other.missing()) != 2 {
		t.Fatalf("half an answer: %+v, asking %+v", other.devices(), other.missing())
	}
	// Whatever a stranger sends, nothing breaks.
	for cut := 0; cut < len(msg); cut++ {
		newAnswers().read(msg[:cut])
	}
}

func TestAnAddressOutsideTheHomeIsNotADevice(t *testing.T) {
	instance := "x._googlecast._tcp.local"
	msg := make([]byte, 12)
	msg[2] = 0x84
	binary.BigEndian.PutUint16(msg[6:], 3)
	msg = append(msg, dnsRecord(castService, dnsPTR, dnsLabels(instance))...)
	msg = append(msg, dnsRecord(instance, dnsSRV, append([]byte{0, 0, 0, 0, 0x1f, 0x49}, dnsLabels("x.local")...))...)
	msg = append(msg, dnsRecord("x.local", dnsA, []byte{8, 8, 8, 8})...)
	heard := newAnswers()
	heard.read(msg)
	if got := heard.devices(); len(got) != 0 {
		t.Fatalf("devices = %+v", got)
	}
}

const rendererXML = `<?xml version="1.0"?>
<root xmlns="urn:schemas-upnp-org:device-1-0">
  <device>
    <deviceType>urn:schemas-upnp-org:device:ZonePlayer:1</deviceType>
    <friendlyName>Kitchen</friendlyName>
    <UDN>uuid:outer</UDN>
    <deviceList>
      <device>
        <deviceType>urn:schemas-upnp-org:device:MediaRenderer:1</deviceType>
        <friendlyName>Kitchen Speaker</friendlyName>
        <manufacturer>Acme</manufacturer>
        <modelName>Boom 2</modelName>
        <UDN>uuid:1234-abcd</UDN>
        <serviceList>
          <service>
            <serviceType>urn:schemas-upnp-org:service:RenderingControl:1</serviceType>
            <controlURL>/rc</controlURL>
          </service>
          <service>
            <serviceType>urn:schemas-upnp-org:service:AVTransport:1</serviceType>
            <controlURL>avt</controlURL>
          </service>
        </serviceList>
      </device>
    </deviceList>
  </device>
</root>`

func TestARendererIsReadFromItsPage(t *testing.T) {
	d, ok := parseRenderer([]byte(rendererXML), "http://192.168.1.50:1400/xml/desc.xml")
	want := Device{ID: "dlna-1234-abcd", Name: "Kitchen Speaker", Kind: DLNA, Model: "Acme Boom 2", transport: "http://192.168.1.50:1400/xml/avt", rendering: "http://192.168.1.50:1400/rc"}
	if !ok || d != want {
		t.Fatalf("device = %+v (%v), want %+v", d, ok, want)
	}
	// A page that sends the commands to another machine is not followed.
	away := strings.Replace(rendererXML, "<controlURL>avt</controlURL>", "<controlURL>http://10.0.0.9/avt</controlURL>", 1)
	if d, ok := parseRenderer([]byte(away), "http://192.168.1.50:1400/desc.xml"); ok {
		t.Fatalf("followed %+v", d)
	}
	if _, ok := parseRenderer([]byte("<root><device><friendlyName>Printer</friendlyName></device></root>"), "http://192.168.1.9/d.xml"); ok {
		t.Fatal("a printer is no renderer")
	}
}

func TestOnlyTheDeviceThatAnsweredIsAsked(t *testing.T) {
	answer := func(location string) []byte {
		return []byte("HTTP/1.1 200 OK\r\nCACHE-CONTROL: max-age=1800\r\nST: " + rendererType + "\r\nLOCATION: " + location + "\r\n\r\n")
	}
	from := net.IPv4(192, 168, 1, 50)
	if got := rendererPage(answer("http://192.168.1.50:1400/desc.xml"), from); got != "http://192.168.1.50:1400/desc.xml" {
		t.Fatalf("page = %q", got)
	}
	for _, location := range []string{"http://192.168.1.51/desc.xml", "http://example.com/desc.xml", "https://192.168.1.50/desc.xml", "file:///etc/passwd", ""} {
		if got := rendererPage(answer(location), from); got != "" {
			t.Fatalf("%q was followed as %q", location, got)
		}
	}
	if got := rendererPage(answer("http://8.8.8.8/desc.xml"), net.IPv4(8, 8, 8, 8)); got != "" {
		t.Fatalf("an address outside the home was followed: %q", got)
	}
	if got := rendererPage([]byte("NOTIFY * HTTP/1.1\r\n\r\n"), from); got != "" {
		t.Fatalf("not an answer, followed as %q", got)
	}
}

func TestTimesAsADLNADeviceSaysThem(t *testing.T) {
	for clock, want := range map[string]float64{"0:01:23": 83, "01:02:03.500": 3723.5, "NOT_IMPLEMENTED": 0, "": 0, "1:2": 0, "-1:00:00": 0} {
		if got := secondsOf(clock); got != want {
			t.Errorf("secondsOf(%q) = %v, want %v", clock, got, want)
		}
	}
	if got := clockOf(3723.9); got != "1:02:03" {
		t.Errorf("clockOf = %q", got)
	}
}

// fakeCast is a Chromecast as far as this package talks to one.
type fakeCast struct {
	t        *testing.T
	listener net.Listener

	mu      sync.Mutex
	conn    net.Conn
	seen    []string
	loads   []string
	running bool
	media   int
	state   string
	at      float64
	volume  float64
	muted   bool
	// refuse has the next LOAD turned down.
	refuse bool
}

func newFakeCast(t *testing.T) *fakeCast {
	t.Helper()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	template := &x509.Certificate{SerialNumber: big.NewInt(1), NotBefore: time.Now().Add(-time.Hour), NotAfter: time.Now().Add(time.Hour)}
	der, err := x509.CreateCertificate(rand.Reader, template, template, &key.PublicKey, key)
	if err != nil {
		t.Fatal(err)
	}
	listener, err := tls.Listen("tcp", "127.0.0.1:0", &tls.Config{Certificates: []tls.Certificate{{Certificate: [][]byte{der}, PrivateKey: key}}})
	if err != nil {
		t.Fatal(err)
	}
	f := &fakeCast{t: t, listener: listener, volume: 0.4}
	t.Cleanup(func() { _ = listener.Close() })
	go func() {
		for {
			conn, err := listener.Accept()
			if err != nil {
				return
			}
			f.mu.Lock()
			f.conn = conn
			f.mu.Unlock()
			go f.serve(conn)
		}
	}()
	return f
}

func (f *fakeCast) device() Device {
	return Device{ID: "cc-fake", Name: "Fake TV", Kind: Chromecast, addr: f.listener.Addr().String()}
}

func (f *fakeCast) say(conn net.Conn, from, to, namespace string, payload map[string]any) {
	text, _ := json.Marshal(payload)
	_, _ = conn.Write(encodeCast(castMessage{source: from, destination: to, namespace: namespace, payload: string(text)}))
}

func (f *fakeCast) receiverStatus(id int) map[string]any {
	apps := []map[string]any{}
	if f.running {
		apps = append(apps, map[string]any{"appId": defaultPlayer, "sessionId": "session-1", "transportId": "transport-1"})
	}
	return map[string]any{"type": "RECEIVER_STATUS", "requestId": id, "status": map[string]any{"applications": apps, "volume": map[string]any{"level": f.volume, "muted": f.muted}}}
}

func (f *fakeCast) mediaStatus(id int) map[string]any {
	list := []map[string]any{}
	if f.media != 0 && f.state != "" {
		list = append(list, map[string]any{"mediaSessionId": f.media, "playerState": f.state, "currentTime": f.at, "media": map[string]any{"duration": 100.0}})
	}
	return map[string]any{"type": "MEDIA_STATUS", "requestId": id, "status": list}
}

func (f *fakeCast) serve(conn net.Conn) {
	defer conn.Close()
	head := make([]byte, 4)
	for {
		if _, err := io.ReadFull(conn, head); err != nil {
			return
		}
		body := make([]byte, binary.BigEndian.Uint32(head))
		if _, err := io.ReadFull(conn, body); err != nil {
			return
		}
		m, err := decodeCast(body)
		if err != nil {
			f.t.Errorf("the device was sent a bad message: %v", err)
			return
		}
		var got struct {
			Type        string  `json:"type"`
			RequestID   int     `json:"requestId"`
			CurrentTime float64 `json:"currentTime"`
			Media       struct {
				ContentID string `json:"contentId"`
			} `json:"media"`
			Volume castVolume `json:"volume"`
		}
		_ = json.Unmarshal([]byte(m.payload), &got)
		f.mu.Lock()
		if got.Type != "PING" && got.Type != "GET_STATUS" && got.Type != "CONNECT" {
			f.seen = append(f.seen, got.Type)
		}
		switch {
		case m.namespace == nsHeartbeat:
			f.say(conn, m.destination, m.source, nsHeartbeat, map[string]any{"type": "PONG"})
		case m.namespace == nsReceiver && got.Type == "LAUNCH":
			f.running = true
			f.say(conn, castReceiver, "*", nsReceiver, f.receiverStatus(got.RequestID))
		case m.namespace == nsReceiver && got.Type == "STOP":
			f.running, f.media, f.state = false, 0, ""
			f.say(conn, castReceiver, "*", nsReceiver, f.receiverStatus(got.RequestID))
		case m.namespace == nsReceiver && got.Type == "SET_VOLUME":
			if got.Volume.Level != nil {
				f.volume = *got.Volume.Level
			}
			if got.Volume.Muted != nil {
				f.muted = *got.Volume.Muted
			}
			f.say(conn, castReceiver, "*", nsReceiver, f.receiverStatus(got.RequestID))
		case m.namespace == nsReceiver:
			f.say(conn, castReceiver, "*", nsReceiver, f.receiverStatus(got.RequestID))
		case m.namespace == nsMedia && got.Type == "LOAD":
			if f.refuse {
				f.refuse = false
				f.say(conn, m.destination, m.source, nsMedia, map[string]any{"type": "LOAD_FAILED", "requestId": got.RequestID})
				break
			}
			f.media++
			f.state, f.at = "PLAYING", got.CurrentTime
			f.loads = append(f.loads, got.Media.ContentID)
			f.say(conn, m.destination, m.source, nsMedia, f.mediaStatus(got.RequestID))
		case m.namespace == nsMedia:
			switch got.Type {
			case "PAUSE":
				f.state = "PAUSED"
			case "PLAY":
				f.state = "PLAYING"
			case "SEEK":
				f.at = got.CurrentTime
			}
			f.say(conn, m.destination, m.source, nsMedia, f.mediaStatus(got.RequestID))
		}
		f.mu.Unlock()
	}
}

// finish has the device say that what it played came to its end.
func (f *fakeCast) finish(reason string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.say(f.conn, "transport-1", "*", nsMedia, map[string]any{"type": "MEDIA_STATUS", "requestId": 0, "status": []map[string]any{{"mediaSessionId": f.media, "playerState": "IDLE", "idleReason": reason}}})
	f.state = ""
}

func (f *fakeCast) did() (seen, loads []string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]string(nil), f.seen...), append([]string(nil), f.loads...)
}

// testHub is a hub that knows the given devices and nothing of the network.
func testHub(t *testing.T, devices ...Device) (*Hub, *record) {
	t.Helper()
	h := New()
	h.find = func(context.Context, *Hub) []Device { return nil }
	for _, d := range devices {
		h.devices[d.ID] = d
	}
	rec := &record{}
	h.Port = func() int { return 8080 }
	h.Resolve = func(kind, path, device string) (Media, error) {
		if strings.Contains(path, "missing") {
			return Media{}, Problem("That one is gone")
		}
		// The stand-in device says every film is 100 seconds long, which
		// for a stream is only how much of it has come.
		length := 100.0
		if strings.Contains(path, "stream") {
			length = 500
		}
		if strings.Contains(path, "unmeasured") {
			length = 0
		}
		return Media{Name: "file.mp4", Type: "video/mp4", Title: path, Duration: length, Stream: strings.Contains(path, "stream"), Art: true}, nil
	}
	h.Progress = func(path string, seconds, duration float64, finished bool) {
		rec.mu.Lock()
		defer rec.mu.Unlock()
		rec.progress = append(rec.progress, fmt.Sprintf("%s@%d finished=%v", path, int(seconds), finished))
	}
	h.Heard = func(path string) {
		rec.mu.Lock()
		defer rec.mu.Unlock()
		rec.heard = append(rec.heard, path)
	}
	t.Cleanup(func() { h.Stop(context.Background()) })
	return h, rec
}

type record struct {
	mu       sync.Mutex
	progress []string
	heard    []string
}

func (r *record) has(line string) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, got := range r.progress {
		if got == line {
			return true
		}
	}
	return false
}

func until(t *testing.T, what string, ok func() bool) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for !ok() {
		if time.Now().After(deadline) {
			t.Fatalf("never happened: %s", what)
		}
		time.Sleep(5 * time.Millisecond)
	}
}

func TestAShowPlaysOnAChromecast(t *testing.T) {
	fake := newFakeCast(t)
	h, rec := testHub(t, fake.device())
	ctx := context.Background()

	if err := h.Play(ctx, "cc-nobody", Request{Kind: KindVideo, Paths: []string{"/Videos/a.mp4"}}); err == nil {
		t.Fatal("a device nobody found was played on")
	}
	if err := h.Play(ctx, "cc-fake", Request{Kind: KindVideo, Paths: []string{"/Videos/missing.mp4"}}); err == nil || h.Live() {
		t.Fatalf("a video that is gone was cast: %v", err)
	}
	speaker := fake.device()
	speaker.ID, speaker.Name, speaker.SoundOnly = "cc-speaker", "Kitchen Speaker", true
	h.devices[speaker.ID] = speaker
	if err := h.Play(ctx, "cc-speaker", Request{Kind: KindVideo, Paths: []string{"/Videos/one.mp4"}}); err == nil || h.Live() {
		t.Fatalf("a video was sent to a speaker: %v", err)
	}

	err := h.Play(ctx, "cc-fake", Request{Kind: KindVideo, Paths: []string{"/Videos/one.mp4", "/Videos/two.mp4"}, Position: 30})
	if err != nil {
		t.Fatal(err)
	}
	until(t, "the first episode plays", func() bool {
		st, live := h.Status()
		return live && !st.Loading && st.Path == "/Videos/one.mp4" && st.Position >= 30
	})
	st, _ := h.Status()
	if st.Device.Name != "Fake TV" || st.Count != 2 || st.Duration != 100 || st.Volume != 0.4 || st.Paused {
		t.Fatalf("status = %+v", st)
	}
	_, loads := fake.did()
	if len(loads) != 1 || !strings.HasPrefix(loads[0], "http://127.0.0.1:8080/cast/") || !strings.HasSuffix(loads[0], "/0/file.mp4") {
		t.Fatalf("the device was sent %q", loads)
	}
	key := strings.Split(strings.TrimPrefix(loads[0], "http://127.0.0.1:8080/cast/"), "/")[0]
	if item, ok := h.Item(key, 1); !ok || item != (Item{Kind: KindVideo, Path: "/Videos/two.mp4", Device: Chromecast}) {
		t.Fatalf("item = %+v, %v", item, ok)
	}
	if _, ok := h.Item("not-the-key", 0); ok {
		t.Fatal("another key opened it")
	}
	if _, ok := h.Item(key, 2); ok {
		t.Fatal("a place past the end of the list opened something")
	}

	for _, press := range []struct {
		action, value string
		ok            func(Status) bool
	}{
		{"pause", "", func(st Status) bool { return st.Paused }},
		{"toggle", "", func(st Status) bool { return !st.Paused }},
		{"seek", "60", func(st Status) bool { return st.Position >= 60 && st.Position < 70 }},
		{"volume", "0.7", func(st Status) bool { return st.Volume == 0.7 }},
		{"mute", "true", func(st Status) bool { return st.Muted }},
	} {
		if err := h.Control(ctx, press.action, json.RawMessage(press.value)); err != nil {
			t.Fatalf("%s: %v", press.action, err)
		}
		if st, _ := h.Status(); !press.ok(st) {
			t.Fatalf("after %s: %+v", press.action, st)
		}
	}
	if err := h.Control(ctx, "speed", json.RawMessage("2")); err == nil {
		t.Fatal("a button the device does not have was pressed")
	}
	if !rec.has("/Videos/one.mp4@60 finished=false") {
		t.Fatalf("the place was not kept after the jump: %v", rec.progress)
	}

	// The episode ends, and the next one starts by itself.
	fake.finish("FINISHED")
	until(t, "the second episode plays", func() bool {
		st, live := h.Status()
		return live && !st.Loading && st.Path == "/Videos/two.mp4" && st.Index == 1
	})
	if !rec.has("/Videos/one.mp4@100 finished=true") {
		t.Fatalf("the first was not marked as watched: %v", rec.progress)
	}
	// And after the last one, the device is given back.
	fake.finish("FINISHED")
	until(t, "the sitting is over", func() bool { return !h.Live() })
	if _, ok := h.Item(key, 0); ok {
		t.Fatal("the key still opens the video after the sitting")
	}
	seen, loads := fake.did()
	if len(loads) != 2 || !strings.HasSuffix(loads[1], "/1/file.mp4") {
		t.Fatalf("loads = %q", loads)
	}
	if got := strings.Join(seen, " "); got != "LAUNCH LOAD PAUSE PLAY SEEK SET_VOLUME SET_VOLUME LOAD STOP" {
		t.Fatalf("the device was told: %s", got)
	}
	if problem, _ := h.Problem(); problem != "" {
		t.Fatalf("problem = %q", problem)
	}
}

func TestAStreamIsAskedForAgainToJump(t *testing.T) {
	fake := newFakeCast(t)
	h, _ := testHub(t, fake.device())
	ctx := context.Background()
	if err := h.Play(ctx, "cc-fake", Request{Kind: KindVideo, Paths: []string{"/Videos/stream.mkv"}, Position: 40}); err != nil {
		t.Fatal(err)
	}
	until(t, "it plays from 40", func() bool {
		st, live := h.Status()
		return live && !st.Loading && st.Position >= 40 && st.Position < 50
	})
	// Its length is the library's, and not how much of it the device has.
	if st, _ := h.Status(); st.Duration != 500 {
		t.Fatalf("the stream is %v seconds long, want the library's 500", st.Duration)
	}
	_, loads := fake.did()
	if len(loads) != 1 || !strings.HasSuffix(loads[0], "/0/file.mp4?t=40.000") {
		t.Fatalf("loads = %q", loads)
	}
	if err := h.Control(ctx, "seek", json.RawMessage("70")); err != nil {
		t.Fatal(err)
	}
	until(t, "it plays from 70", func() bool {
		st, live := h.Status()
		_, loads := fake.did()
		return live && !st.Loading && len(loads) == 2 && st.Position >= 70 && st.Position < 80
	})
	seen, loads := fake.did()
	if !strings.HasSuffix(loads[1], "/0/file.mp4?t=70.000") {
		t.Fatalf("loads = %q", loads)
	}
	for _, said := range seen {
		if said == "SEEK" {
			t.Fatal("the device was told to jump in a stream")
		}
	}
}

func TestAStreamOfUnknownLengthHasNone(t *testing.T) {
	fake := newFakeCast(t)
	h, rec := testHub(t, fake.device())
	ctx := context.Background()
	if err := h.Play(ctx, "cc-fake", Request{Kind: KindVideo, Paths: []string{"/Videos/unmeasured stream.mkv"}, Position: 300}); err != nil {
		t.Fatal(err)
	}
	until(t, "it plays", func() bool {
		st, live := h.Status()
		return live && !st.Loading && st.Position >= 300
	})
	// The device's 100 seconds would put the film at its end, and have it
	// marked as watched when it is stopped.
	if st, _ := h.Status(); st.Duration != 0 || st.Position < 300 {
		t.Fatalf("status = %+v, want no length and the place it was sent with", st)
	}
	if err := h.Control(ctx, "seek", json.RawMessage("900")); err != nil {
		t.Fatal(err)
	}
	until(t, "it plays from 900", func() bool {
		st, live := h.Status()
		return live && !st.Loading && st.Position >= 900 && st.Position < 910
	})
	h.Stop(ctx)
	rec.mu.Lock()
	defer rec.mu.Unlock()
	for _, line := range rec.progress {
		if strings.Contains(line, "finished=true") {
			t.Fatalf("a film that was stopped was marked as watched: %v", rec.progress)
		}
	}
}

func TestWhatADeviceTurnsDownIsSaid(t *testing.T) {
	fake := newFakeCast(t)
	fake.refuse = true
	h, _ := testHub(t, fake.device())
	if err := h.Play(context.Background(), "cc-fake", Request{Kind: KindVideo, Paths: []string{"/Videos/one.mp4"}}); err != nil {
		t.Fatal(err)
	}
	until(t, "the sitting ends", func() bool { return !h.Live() })
	if problem, on := h.Problem(); !strings.Contains(problem, "Fake TV could not play") || on != "Fake TV" {
		t.Fatalf("problem = %q on %q", problem, on)
	}
	h.Forget()
	if problem, _ := h.Problem(); problem != "" {
		t.Fatalf("problem = %q after it was forgotten", problem)
	}
}

func TestSomebodyElseTakesTheChromecast(t *testing.T) {
	fake := newFakeCast(t)
	h, rec := testHub(t, fake.device())
	if err := h.Play(context.Background(), "cc-fake", Request{Kind: KindVideo, Paths: []string{"/Videos/one.mp4", "/Videos/two.mp4"}, Position: 12}); err != nil {
		t.Fatal(err)
	}
	until(t, "it plays", func() bool {
		st, live := h.Status()
		return live && !st.Loading
	})
	fake.finish("INTERRUPTED")
	until(t, "the sitting is over", func() bool { return !h.Live() })
	seen, loads := fake.did()
	if len(loads) != 1 {
		t.Fatalf("the list went on: %q", loads)
	}
	// The device is somebody else's now, and is not told to stop.
	if got := strings.Join(seen, " "); got != "LAUNCH LOAD" {
		t.Fatalf("the device was told: %s", got)
	}
	if !rec.has("/Videos/one.mp4@12 finished=false") {
		t.Fatalf("the place was not kept: %v", rec.progress)
	}
}

func TestMusicGoesOnAndRepeats(t *testing.T) {
	fake := newFakeCast(t)
	h, rec := testHub(t, fake.device())
	ctx := context.Background()
	songs := []string{"/Music/a.mp3", "/Music/b.mp3", "/Music/c.mp3"}
	if err := h.Play(ctx, "cc-fake", Request{Kind: KindMusic, Paths: songs, Index: 2, Repeat: RepeatAll}); err != nil {
		t.Fatal(err)
	}
	playing := func(path string) func() bool {
		return func() bool {
			st, live := h.Status()
			return live && !st.Loading && st.Path == path
		}
	}
	until(t, "the third song plays", playing("/Music/c.mp3"))
	fake.finish("FINISHED")
	until(t, "the list starts again", playing("/Music/a.mp3"))
	if err := h.Control(ctx, "next", nil); err != nil {
		t.Fatal(err)
	}
	until(t, "the next song plays", playing("/Music/b.mp3"))
	if err := h.Control(ctx, "previous", nil); err != nil {
		t.Fatal(err)
	}
	until(t, "the one before plays", playing("/Music/a.mp3"))
	rec.mu.Lock()
	heard := strings.Join(rec.heard, " ")
	rec.mu.Unlock()
	if heard != "/Music/c.mp3" {
		t.Fatalf("heard = %q", heard)
	}

	// Another list for the same device takes the place of this one, and
	// the player on the device stays.
	if err := h.Play(ctx, "cc-fake", Request{Kind: KindMusic, Paths: []string{"/Music/z.mp3"}}); err != nil {
		t.Fatal(err)
	}
	until(t, "the other list plays", playing("/Music/z.mp3"))
	seen, _ := fake.did()
	launches := 0
	for _, said := range seen {
		if said == "LAUNCH" {
			launches++
		}
	}
	if launches != 1 {
		t.Fatalf("the player was started %d times", launches)
	}
	if err := h.Control(ctx, "stop", nil); err != nil || h.Live() {
		t.Fatalf("stop: %v, live %v", err, h.Live())
	}
	if len(rec.progress) != 0 {
		t.Fatalf("a song was kept as a video's place: %v", rec.progress)
	}
}

func TestShuffleKeepsTheSongThatPlays(t *testing.T) {
	s := &sitting{}
	s.take(Request{Kind: KindMusic, Paths: []string{"a", "b", "c", "d", "e"}, Index: 2, Shuffle: true})
	if s.paths[0] != "c" || s.index != 0 || len(s.paths) != 5 || !s.shuffle {
		t.Fatalf("mixed: %v at %d", s.paths, s.index)
	}
	s.index = 3
	current := s.paths[3]
	s.mix(false)
	if strings.Join(s.paths, "") != "abcde" || s.paths[s.index] != current || s.shuffle {
		t.Fatalf("put back: %v at %d, was on %s", s.paths, s.index, current)
	}
}

// fakeRenderer is a DLNA device as far as this package talks to one.
type fakeRenderer struct {
	mu      sync.Mutex
	state   string
	at      string
	total   string
	volume  string
	actions []string
	uri     string
	meta    string
}

func newFakeRenderer(t *testing.T) (*fakeRenderer, Device) {
	t.Helper()
	f := &fakeRenderer{state: "NO_MEDIA_PRESENT", at: "0:00:00", total: "0:00:00", volume: "30"}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/desc.xml" {
			_, _ = io.WriteString(w, rendererXML)
			return
		}
		raw, _ := io.ReadAll(r.Body)
		got := soapValues(raw)
		action := strings.Trim(r.Header.Get("SOAPACTION"), `"`)
		action = action[strings.Index(action, "#")+1:]
		f.mu.Lock()
		defer f.mu.Unlock()
		reply := ""
		switch action {
		case "SetAVTransportURI":
			f.uri, f.meta = got["CurrentURI"], got["CurrentURIMetaData"]
			f.actions = append(f.actions, action)
			f.state = "STOPPED"
		case "Play":
			f.actions = append(f.actions, action)
			f.state = "PLAYING"
		case "Pause":
			f.actions = append(f.actions, action)
			f.state = "PAUSED_PLAYBACK"
		case "Stop":
			if f.state == "NO_MEDIA_PRESENT" {
				w.WriteHeader(http.StatusInternalServerError)
				_, _ = io.WriteString(w, `<s:Envelope><s:Body><s:Fault><detail><UPnPError><errorCode>701</errorCode><errorDescription>Transition not available</errorDescription></UPnPError></detail></s:Fault></s:Body></s:Envelope>`)
				return
			}
			f.actions = append(f.actions, action)
			f.state = "STOPPED"
		case "Seek":
			f.actions = append(f.actions, action+" "+got["Target"])
			f.at = got["Target"]
		case "GetTransportInfo":
			reply = "<CurrentTransportState>" + f.state + "</CurrentTransportState>"
		case "GetPositionInfo":
			reply = "<TrackDuration>" + f.total + "</TrackDuration><RelTime>" + f.at + "</RelTime>"
		case "GetVolume":
			reply = "<CurrentVolume>" + f.volume + "</CurrentVolume>"
		case "GetMute":
			reply = "<CurrentMute>0</CurrentMute>"
		case "SetVolume":
			f.volume = got["DesiredVolume"]
			f.actions = append(f.actions, action+" "+f.volume)
		}
		fmt.Fprintf(w, `<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><u:%sResponse xmlns:u="x">%s</u:%sResponse></s:Body></s:Envelope>`, action, reply, action)
	}))
	t.Cleanup(server.Close)
	d, ok := fetchRenderer(context.Background(), server.URL+"/desc.xml")
	if !ok {
		t.Fatal("the fake renderer was not read")
	}
	return f, d
}

func (f *fakeRenderer) set(change func()) {
	f.mu.Lock()
	defer f.mu.Unlock()
	change()
}

func (f *fakeRenderer) did() string {
	f.mu.Lock()
	defer f.mu.Unlock()
	return strings.Join(f.actions, ", ")
}

func TestAFilmPlaysOnADLNADevice(t *testing.T) {
	fake, device := newFakeRenderer(t)
	if device.Name != "Kitchen Speaker" || device.Kind != DLNA {
		t.Fatalf("device = %+v", device)
	}
	h, rec := testHub(t, device)
	ctx := context.Background()
	if err := h.Play(ctx, device.ID, Request{Kind: KindVideo, Paths: []string{"/Videos/A & B.mkv", "/Videos/two.mkv"}, Position: 90}); err != nil {
		t.Fatal(err)
	}
	fake.set(func() { fake.total = "0:01:40" })
	until(t, "the film plays from where it was", func() bool {
		st, live := h.Status()
		return live && !st.Loading && st.Position >= 90 && st.Duration == 100 && st.Volume == 0.3
	})
	if got := fake.did(); got != "SetAVTransportURI, Play, Seek 0:01:30" {
		t.Fatalf("the device was told: %s", got)
	}
	fake.mu.Lock()
	uri, meta := fake.uri, fake.meta
	fake.mu.Unlock()
	if !strings.HasPrefix(uri, "http://127.0.0.1:8080/cast/") || !strings.HasSuffix(uri, "/0/file.mp4") {
		t.Fatalf("uri = %q", uri)
	}
	for _, want := range []string{"<dc:title>/Videos/A &amp; B.mkv</dc:title>", "object.item.videoItem", "http-get:*:video/mp4:DLNA.ORG_OP=01", uri + "</res>", "/0/art.jpg</upnp:albumArtURI>", `duration="0:01:40"`} {
		if !strings.Contains(meta, want) {
			t.Fatalf("what describes the film lacks %q:\n%s", want, meta)
		}
	}
	if err := h.Control(ctx, "volume", json.RawMessage("0.55")); err != nil {
		t.Fatal(err)
	}
	if err := h.Control(ctx, "pause", nil); err != nil {
		t.Fatal(err)
	}
	until(t, "it is held", func() bool {
		st, _ := h.Status()
		return st.Paused
	})

	// It stops at its end: the next one starts.
	fake.set(func() { fake.state, fake.at = "PLAYING", "0:01:38" })
	until(t, "it is near its end", func() bool {
		st, _ := h.Status()
		return st.Position >= 98
	})
	fake.set(func() { fake.state, fake.at = "STOPPED", "0:00:00" })
	until(t, "the next film plays", func() bool {
		st, live := h.Status()
		return live && st.Path == "/Videos/two.mkv" && !st.Loading
	})
	if !rec.has("/Videos/A & B.mkv@100 finished=true") {
		t.Fatalf("the film was not marked as watched: %v", rec.progress)
	}
	// Stopped with the TV's own remote, in the middle of it: the sitting
	// is over, and the place is kept.
	fake.set(func() { fake.at = "0:00:20" })
	until(t, "it is twenty seconds in", func() bool {
		st, _ := h.Status()
		return st.Position >= 20
	})
	fake.set(func() { fake.state = "STOPPED" })
	until(t, "the sitting is over", func() bool { return !h.Live() })
	if !rec.has("/Videos/two.mkv@20 finished=false") {
		t.Fatalf("the place was not kept: %v", rec.progress)
	}
	if got := fake.did(); got != "SetAVTransportURI, Play, Seek 0:01:30, SetVolume 55, Pause, Stop, SetAVTransportURI, Play" {
		t.Fatalf("the device was told: %s", got)
	}
}

// TestLookAround lists what is on this network. It runs when asked for:
//
//	LIVINGROOM_CAST_LOOK=1 go test ./internal/cast/ -run TestLookAround -v
func TestLookAround(t *testing.T) {
	if os.Getenv("LIVINGROOM_CAST_LOOK") == "" {
		t.Skip("set LIVINGROOM_CAST_LOOK=1 to look around this network")
	}
	ctx, cancel := context.WithTimeout(context.Background(), scanFor+2*time.Second)
	defer cancel()
	for _, d := range findDevices(ctx, New()) {
		t.Logf("%s  %q  %s  %s", d.Kind, d.Name, d.Model, d.host())
	}
}
