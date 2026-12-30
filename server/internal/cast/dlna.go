package cast

import (
	"bytes"
	"context"
	"encoding/xml"
	"errors"
	"fmt"
	"html"
	"io"
	"math"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"
)

// A DLNA device is told what to do with small XML requests over HTTP: which
// address to play, play, pause, where to jump to. It is asked the same way
// what it is doing, as it does not say by itself.

const (
	// ContentFeatures tells a DLNA device that it may ask for any part of
	// the file, which is how it jumps. Many do not jump without it.
	ContentFeatures = "DLNA.ORG_OP=01;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=01700000000000000000000000000000"

	// A device may take this long to show the first picture before it is
	// taken for one that did not start.
	dlnaStartLimit = 30 * time.Second
	// The volume is asked for less often than the place.
	dlnaVolumeEvery = 5
)

type dlna struct {
	device Device
	local  string

	mu sync.Mutex
	// started says the device has shown the film that was loaded. Until
	// then a device that says it is stopped is one that has not begun.
	started  bool
	loadedAt time.Time
	// startAt is where to jump once it plays. A device only jumps in what
	// it is playing.
	startAt  float64
	position float64
	duration float64
	volume   float64
	muted    bool
	asked    int
}

func dialDLNA(ctx context.Context, d Device) (renderer, error) {
	u, err := url.Parse(d.transport)
	if err != nil {
		return nil, err
	}
	// This server's address as the device sees it, and whether the device
	// is there at all.
	conn, err := (&net.Dialer{Timeout: commandLimit}).DialContext(ctx, "tcp", u.Host)
	if err != nil {
		return nil, err
	}
	local, _, _ := net.SplitHostPort(conn.LocalAddr().String())
	_ = conn.Close()
	return &dlna{device: d, local: local, volume: -1}, nil
}

func (d *dlna) LocalIP() string { return d.local }

func (d *dlna) Close() {}

type soapArg struct{ name, value string }

// soap sends one request and answers with the values of the reply, by name.
func soap(ctx context.Context, address, service, action string, args ...soapArg) (map[string]string, error) {
	var body bytes.Buffer
	body.WriteString(`<?xml version="1.0" encoding="utf-8"?>` +
		`<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body>`)
	fmt.Fprintf(&body, `<u:%s xmlns:u="%s">`, action, service)
	for _, arg := range args {
		fmt.Fprintf(&body, "<%s>%s</%s>", arg.name, html.EscapeString(arg.value), arg.name)
	}
	fmt.Fprintf(&body, `</u:%s></s:Body></s:Envelope>`, action)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, address, &body)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", `text/xml; charset="utf-8"`)
	req.Header.Set("SOAPACTION", `"`+service+"#"+action+`"`)
	resp, err := deviceHTTP.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 256<<10))
	if err != nil {
		return nil, err
	}
	values := soapValues(raw)
	if resp.StatusCode != http.StatusOK {
		if why := values["errorDescription"]; why != "" {
			return nil, fmt.Errorf("dlna: %s: %s (%s)", action, why, values["errorCode"])
		}
		return nil, fmt.Errorf("dlna: %s: %s %s", action, resp.Status, values["errorCode"])
	}
	return values, nil
}

// soapValues is the text of every element of a reply that holds text, by
// the element's name.
func soapValues(raw []byte) map[string]string {
	out := map[string]string{}
	dec := xml.NewDecoder(bytes.NewReader(raw))
	// A device may send text in an old encoding. It is read as it is.
	dec.CharsetReader = func(_ string, in io.Reader) (io.Reader, error) { return in, nil }
	name := ""
	var text strings.Builder
	for {
		tok, err := dec.Token()
		if err != nil {
			return out
		}
		switch t := tok.(type) {
		case xml.StartElement:
			name = t.Name.Local
			text.Reset()
		case xml.CharData:
			text.Write(t)
		case xml.EndElement:
			if name == t.Name.Local {
				out[name] = strings.TrimSpace(text.String())
			}
			name = ""
		}
	}
}

func (d *dlna) transport(ctx context.Context, action string, args ...soapArg) (map[string]string, error) {
	args = append([]soapArg{{"InstanceID", "0"}}, args...)
	return soap(ctx, d.device.transport, transportType, action, args...)
}

func (d *dlna) rendering(ctx context.Context, action string, args ...soapArg) (map[string]string, error) {
	if d.device.rendering == "" {
		return nil, errors.New("dlna: the device has no volume to set")
	}
	args = append([]soapArg{{"InstanceID", "0"}, {"Channel", "Master"}}, args...)
	return soap(ctx, d.device.rendering, renderingType, action, args...)
}

// didl describes what plays, in the words a DLNA device wants with it.
func didl(m Media) string {
	class, protocol := "object.item.videoItem", "http-get:*:"+m.Type+":"+ContentFeatures
	if strings.HasPrefix(m.Type, "audio/") {
		class = "object.item.audioItem.musicTrack"
	}
	var b strings.Builder
	b.WriteString(`<DIDL-Lite xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/">`)
	b.WriteString(`<item id="0" parentID="-1" restricted="1">`)
	title := m.Title
	if m.Subtitle != "" && !strings.HasPrefix(m.Type, "audio/") {
		title += " · " + m.Subtitle
	}
	fmt.Fprintf(&b, "<dc:title>%s</dc:title>", html.EscapeString(title))
	if m.Subtitle != "" && strings.HasPrefix(m.Type, "audio/") {
		fmt.Fprintf(&b, "<dc:creator>%s</dc:creator><upnp:artist>%s</upnp:artist>", html.EscapeString(m.Subtitle), html.EscapeString(m.Subtitle))
	}
	fmt.Fprintf(&b, "<upnp:class>%s</upnp:class>", class)
	if m.art != "" {
		fmt.Fprintf(&b, "<upnp:albumArtURI>%s</upnp:albumArtURI>", html.EscapeString(m.art))
	}
	fmt.Fprintf(&b, `<res protocolInfo="%s"`, html.EscapeString(protocol))
	if m.Duration > 0 {
		fmt.Fprintf(&b, ` duration="%s"`, clockOf(m.Duration))
	}
	fmt.Fprintf(&b, ">%s</res></item></DIDL-Lite>", html.EscapeString(m.url))
	return b.String()
}

func (d *dlna) Load(ctx context.Context, m Media, at float64) error {
	// Some devices take a new address only while they are stopped. One that
	// has nothing to stop says so, which is no trouble.
	_, _ = d.transport(ctx, "Stop")
	if _, err := d.transport(ctx, "SetAVTransportURI", soapArg{"CurrentURI", m.url}, soapArg{"CurrentURIMetaData", didl(m)}); err != nil {
		return err
	}
	if _, err := d.transport(ctx, "Play", soapArg{"Speed", "1"}); err != nil {
		return err
	}
	d.mu.Lock()
	d.started, d.loadedAt = false, time.Now()
	d.startAt, d.position, d.duration = at, at, m.Duration
	d.mu.Unlock()
	return nil
}

func (d *dlna) Play(ctx context.Context) error {
	_, err := d.transport(ctx, "Play", soapArg{"Speed", "1"})
	return err
}

func (d *dlna) Pause(ctx context.Context) error {
	_, err := d.transport(ctx, "Pause")
	return err
}

func (d *dlna) Seek(ctx context.Context, seconds float64) error {
	d.mu.Lock()
	started := d.started
	if !started {
		d.startAt = seconds
	}
	d.mu.Unlock()
	if !started {
		return nil
	}
	_, err := d.transport(ctx, "Seek", soapArg{"Unit", "REL_TIME"}, soapArg{"Target", clockOf(seconds)})
	if err == nil {
		d.mu.Lock()
		d.position = seconds
		d.mu.Unlock()
	}
	return err
}

func (d *dlna) Stop(ctx context.Context) error {
	_, err := d.transport(ctx, "Stop")
	return err
}

func (d *dlna) Volume(ctx context.Context, level float64) error {
	_, err := d.rendering(ctx, "SetVolume", soapArg{"DesiredVolume", strconv.Itoa(int(math.Round(level * 100)))})
	if err == nil {
		d.mu.Lock()
		d.volume = level
		d.mu.Unlock()
	}
	return err
}

func (d *dlna) Mute(ctx context.Context, on bool) error {
	value := "0"
	if on {
		value = "1"
	}
	_, err := d.rendering(ctx, "SetMute", soapArg{"DesiredMute", value})
	if err == nil {
		d.mu.Lock()
		d.muted = on
		d.mu.Unlock()
	}
	return err
}

func (d *dlna) State(ctx context.Context) (state, error) {
	info, err := d.transport(ctx, "GetTransportInfo")
	if err != nil {
		return state{}, err
	}
	said := strings.ToUpper(info["CurrentTransportState"])
	position, total := -1.0, 0.0
	if place, err := d.transport(ctx, "GetPositionInfo"); err == nil {
		position = secondsOf(place["RelTime"])
		total = secondsOf(place["TrackDuration"])
	}
	d.mu.Lock()
	d.asked++
	askVolume := d.device.rendering != "" && d.asked%dlnaVolumeEvery == 1
	d.mu.Unlock()
	if askVolume {
		if got, err := d.rendering(ctx, "GetVolume"); err == nil {
			if level, err := strconv.Atoi(got["CurrentVolume"]); err == nil {
				d.mu.Lock()
				d.volume = math.Max(0, math.Min(1, float64(level)/100))
				d.mu.Unlock()
			}
		}
		if got, err := d.rendering(ctx, "GetMute"); err == nil {
			d.mu.Lock()
			d.muted = got["CurrentMute"] == "1" || strings.EqualFold(got["CurrentMute"], "true")
			d.mu.Unlock()
		}
	}

	d.mu.Lock()
	if total > 0 {
		d.duration = total
	}
	jump := -1.0
	phase := phaseLoading
	switch said {
	case "PLAYING":
		phase = phasePlaying
		if !d.started {
			d.started = true
			// It plays, so now it can be sent to where the film was.
			if d.startAt > 1 {
				jump = d.startAt
			}
		}
	case "PAUSED_PLAYBACK":
		if d.started {
			phase = phasePaused
		}
	case "STOPPED", "NO_MEDIA_PRESENT":
		switch {
		case d.started && d.duration > 0 && d.position >= d.duration-math.Max(5, d.duration*0.02):
			// Stopped at the end of it: it is through.
			phase = phaseEnded
		case d.started:
			phase = phaseStopped
		case time.Since(d.loadedAt) > dlnaStartLimit:
			phase = phaseFailed
		}
	}
	// A device that stopped says it is at zero. Where it was is kept.
	if phase == phasePlaying || phase == phasePaused {
		if position >= 0 && jump < 0 {
			d.position = position
		}
	}
	now := state{Phase: phase, Position: d.position, Duration: d.duration, Volume: d.volume, Muted: d.muted}
	d.mu.Unlock()

	if jump >= 0 {
		if _, err := d.transport(ctx, "Seek", soapArg{"Unit", "REL_TIME"}, soapArg{"Target", clockOf(jump)}); err != nil {
			// A device that cannot jump plays from the start.
			d.mu.Lock()
			d.position = math.Max(0, position)
			now.Position = d.position
			d.mu.Unlock()
		}
	}
	return now, nil
}

// clockOf writes seconds as 1:02:03, which is how a DLNA device is told a
// time.
func clockOf(seconds float64) string {
	whole := int(math.Max(0, math.Floor(seconds)))
	return fmt.Sprintf("%d:%02d:%02d", whole/3600, whole/60%60, whole%60)
}

// secondsOf reads such a time, with or without parts of a second. What is
// no time, as "NOT_IMPLEMENTED", is zero.
func secondsOf(clock string) float64 {
	parts := strings.Split(strings.TrimSpace(clock), ":")
	if len(parts) != 3 {
		return 0
	}
	hours, err1 := strconv.Atoi(parts[0])
	minutes, err2 := strconv.Atoi(parts[1])
	seconds, err3 := strconv.ParseFloat(parts[2], 64)
	if err1 != nil || err2 != nil || err3 != nil || hours < 0 || minutes < 0 || seconds < 0 {
		return 0
	}
	return float64(hours)*3600 + float64(minutes)*60 + seconds
}
