package tv

import (
	"context"
	"encoding/json"
	"log/slog"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
)

// A Raspberry Pi has one sound card for each HDMI socket, and some boards
// have a headphone socket that comes first. mpv's own choice is the first
// card, which is silent when the screen is in the other socket. So the card
// that belongs to the socket with a screen in it is chosen here.

type audioDevice struct {
	Name        string `json:"name"`
	Description string `json:"description"`
}

// chooseAudio points mpv at the HDMI socket in use. A device that was set
// by hand in mpv's own config is left alone.
func (p *Player) chooseAudio(ctx context.Context, c *conn) {
	var current string
	if err := p.get(ctx, c, "audio-device", &current); err != nil || (current != "" && current != "auto") {
		return
	}
	var devices []audioDevice
	if err := p.get(ctx, c, "audio-device-list", &devices); err != nil {
		return
	}
	socket := 0
	if p.hdmi != nil {
		socket = p.hdmi()
	} else {
		socket = connectedHDMI("/sys/class/drm")
	}
	name := pickAudioDevice(devices, socket)
	if name == "" {
		return
	}
	if err := p.set(ctx, c, "audio-device", name); err != nil {
		slog.Warn("📺 could not choose the TV's sound output", "device", name, "err", err)
		return
	}
	slog.Info("📺 TV sound output", "device", name, "hdmi", socket)
}

// connectedHDMI is the number of the first HDMI socket with a screen in it,
// counted from 1 as the kernel names them, or 0 when none reports one.
func connectedHDMI(sysfs string) int {
	found, _ := filepath.Glob(filepath.Join(sysfs, "card*-HDMI-A-*", "status"))
	sockets := []int{}
	for _, status := range found {
		data, err := os.ReadFile(status)
		if err != nil || strings.TrimSpace(string(data)) != "connected" {
			continue
		}
		dir := filepath.Base(filepath.Dir(status))
		n, err := strconv.Atoi(dir[strings.LastIndex(dir, "-")+1:])
		if err == nil && n > 0 {
			sockets = append(sockets, n)
		}
	}
	if len(sockets) == 0 {
		return 0
	}
	sort.Ints(sockets)
	return sockets[0]
}

// The ways ALSA names one card, best first. "hdmi" is the card's own HDMI
// output, and the one known to work with mpv on a Pi. The other two reach
// the same card through ALSA's converters. "hw" and "plughw" are listed by
// mpv too, but the card refuses the sample formats they offer.
var audioRoutes = []string{"alsa/hdmi:", "alsa/default:", "alsa/sysdefault:"}

// pickAudioDevice chooses mpv's name for the sound card of an HDMI socket.
// The cards are called vc4hdmi0 and vc4hdmi1, or just vc4hdmi on a board
// with one socket. With no socket known, the first HDMI card is used. Empty
// means leave mpv's choice alone.
func pickAudioDevice(devices []audioDevice, socket int) string {
	cards := []string{}
	if socket > 0 {
		cards = append(cards, "vc4hdmi"+strconv.Itoa(socket-1))
	}
	cards = append(cards, "vc4hdmi", "vc4hdmi0", "vc4hdmi1")
	for _, card := range cards {
		for _, route := range audioRoutes {
			for _, device := range devices {
				if !strings.HasPrefix(device.Name, route) {
					continue
				}
				if cardOf(device.Name) == card {
					return device.Name
				}
			}
		}
	}
	return ""
}

// cardOf reads the card out of a name such as alsa/hdmi:CARD=vc4hdmi0,DEV=0.
func cardOf(name string) string {
	_, rest, ok := strings.Cut(name, "CARD=")
	if !ok {
		return ""
	}
	card, _, _ := strings.Cut(rest, ",")
	return card
}

// chooseDecoder turns on the Pi's video decoder chips. mpv leaves them off
// unless told, and a Zero 2 W cannot decode 1080p without one. The boards
// differ: a Pi 4 and a Zero 2 W decode H.264 through one interface
// (v4l2m2m), a Pi 4 and a Pi 5 decode HEVC through another (drm). mpv tries
// what it is given in order and decodes in software when neither works.
// A setting made in mpv's own config is left alone.
func (p *Player) chooseDecoder(ctx context.Context, c *conn) {
	var current json.RawMessage
	if err := p.get(ctx, c, "hwdec", &current); err != nil || !hwdecIsOff(current) {
		return
	}
	var version string
	_ = p.get(ctx, c, "mpv-version", &version)
	choice := hwdecFor(version)
	if err := p.set(ctx, c, "hwdec", choice); err != nil {
		slog.Warn("📺 could not turn on hardware video decoding", "hwdec", choice, "err", err)
		return
	}
	slog.Info("📺 TV video decoding", "hwdec", choice, "mpv", version)
}

// hwdecIsOff reports whether mpv's "hwdec" property is still what mpv starts
// with. Before 0.36 the property is one name, "no". From 0.36 it is a list,
// ["no"].
func hwdecIsOff(value json.RawMessage) bool {
	var names []string
	if json.Unmarshal(value, &names) != nil {
		var name string
		if json.Unmarshal(value, &name) != nil {
			return false
		}
		names = []string{name}
	}
	for _, name := range names {
		if name != "" && name != "no" {
			return false
		}
	}
	return true
}

// hwdecFor is the hardware decoding setting for a version of mpv, as its
// "mpv-version" property gives it: "mpv 0.35.1" or "mpv v0.40.0". Before
// 0.36 the setting takes one name only, and "auto" there tries every
// decoder. From 0.36 it takes a list, and "auto" has come to mean a short
// list that leaves the Pi's H.264 decoder out.
func hwdecFor(version string) string {
	fields := strings.Fields(version)
	number := ""
	if len(fields) > 0 {
		number = strings.TrimPrefix(fields[len(fields)-1], "v")
	}
	parts := strings.SplitN(number, ".", 3)
	if len(parts) >= 2 {
		major, errMajor := strconv.Atoi(parts[0])
		minor, errMinor := strconv.Atoi(strings.TrimRight(parts[1], "abcdefghijklmnopqrstuvwxyz-+~"))
		if errMajor == nil && errMinor == nil && major == 0 && minor < 36 {
			return "auto"
		}
	}
	return "drm,v4l2m2m-copy"
}
