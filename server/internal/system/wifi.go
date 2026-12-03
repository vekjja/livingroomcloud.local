package system

import (
	"fmt"
	"sort"
	"strconv"
	"strings"
)

// The access point profile. The Ansible wifi role installs it under this
// name, and the Wi-Fi supervisor only manages a machine that has it.
const (
	defaultAPConnection = "livingroom-ap"
	defaultAPSSID       = "Living Room Cloud"
	defaultAPAddress    = "10.0.0.10"
)

// scanMode is how fresh a list of nearby networks has to be. A scan takes
// the radio off its channel for a few seconds, which stalls a playing video.
type scanMode string

const (
	scanCached scanMode = "no"   // what NetworkManager already knows
	scanRecent scanMode = "auto" // scan only when that is older than 30 seconds
	scanFresh  scanMode = "yes"  // scan now
)

// profileFields is what one nmcli call reads about every saved Wi-Fi profile.
const profileFields = "connection.id,connection.interface-name,connection.autoconnect," +
	"connection.autoconnect-priority,connection.timestamp,802-11-wireless.ssid,802-11-wireless.mode," +
	"802-11-wireless.bssid,802-11-wireless.hidden,802-11-wireless-security.key-mgmt,ipv4.addresses"

// surveyFields is one row per access point in range.
const surveyFields = "IN-USE,BSSID,SSID,CHAN,SIGNAL,SECURITY"

// wifiProfile is one Wi-Fi profile saved in NetworkManager.
type wifiProfile struct {
	Name        string
	SSID        string
	Mode        string
	BSSID       string // set when the profile is pinned to one access point
	Ifname      string // set when the profile is bound to one radio
	Hidden      bool
	Autoconnect bool
	Priority    int
	Timestamp   int64 // when it last connected
	KeyMgmt     string
	Address     string
}

func (p wifiProfile) accessPoint() bool {
	return strings.EqualFold(p.Mode, "ap")
}

// seenAP is one access point in NetworkManager's list of nearby networks.
type seenAP struct {
	InUse    bool
	BSSID    string
	SSID     string
	Channel  int
	Signal   int
	Security string
}

// parseProfiles reads `nmcli -t -f profileFields connection show <ids>`.
// Each profile starts with its connection.id line. Values are not escaped.
func parseProfiles(text string) []wifiProfile {
	var out []wifiProfile
	for _, line := range strings.Split(text, "\n") {
		key, value, ok := strings.Cut(strings.TrimRight(line, "\r"), ":")
		if !ok {
			continue
		}
		value = strings.TrimSpace(value)
		if value == "--" {
			value = ""
		}
		if key == "connection.id" {
			out = append(out, wifiProfile{Name: value})
			continue
		}
		if len(out) == 0 {
			continue
		}
		p := &out[len(out)-1]
		switch key {
		case "connection.interface-name":
			p.Ifname = value
		case "connection.autoconnect":
			p.Autoconnect = value == "yes"
		case "connection.autoconnect-priority":
			p.Priority, _ = strconv.Atoi(value)
		case "connection.timestamp":
			p.Timestamp, _ = strconv.ParseInt(value, 10, 64)
		case "802-11-wireless.ssid":
			p.SSID = value
		case "802-11-wireless.mode":
			p.Mode = value
		case "802-11-wireless.bssid":
			p.BSSID = value
		case "802-11-wireless.hidden":
			p.Hidden = value == "yes"
		case "802-11-wireless-security.key-mgmt":
			p.KeyMgmt = value
		case "ipv4.addresses":
			p.Address = hostAddress(value)
		}
	}
	return out
}

func profileNamed(profiles []wifiProfile, name string) *wifiProfile {
	if name == "" {
		return nil
	}
	for i := range profiles {
		if profiles[i].Name == name {
			return &profiles[i]
		}
	}
	return nil
}

// clientForSSID is the saved profile that joins ssid.
func clientForSSID(profiles []wifiProfile, ssid string) *wifiProfile {
	for i := range profiles {
		if !profiles[i].accessPoint() && profiles[i].SSID == ssid {
			return &profiles[i]
		}
	}
	return nil
}

// joinable is the saved networks NetworkManager may join by itself.
// A profile with autoconnect turned off was switched off on purpose.
func joinable(profiles []wifiProfile) []wifiProfile {
	var out []wifiProfile
	for _, p := range profiles {
		if p.accessPoint() || p.SSID == "" || !p.Autoconnect {
			continue
		}
		out = append(out, p)
	}
	return out
}

// savedNames lists the networks a person can join again without typing
// the password, most recently connected first.
func savedNames(profiles []wifiProfile) []string {
	var clients []wifiProfile
	for _, p := range profiles {
		if !p.accessPoint() && p.SSID != "" {
			clients = append(clients, p)
		}
	}
	sort.SliceStable(clients, func(i, j int) bool { return clients[i].Timestamp > clients[j].Timestamp })
	var names []string
	seen := map[string]bool{}
	for _, p := range clients {
		if !seen[p.SSID] {
			seen[p.SSID] = true
			names = append(names, p.SSID)
		}
	}
	return names
}

// inRange is the saved networks worth a join now, in the order
// NetworkManager would try them: priority, then most recently connected.
// A hidden network never shows up in a scan, so it always counts.
func inRange(saved []wifiProfile, seen []seenAP) []wifiProfile {
	var out []wifiProfile
	for _, p := range saved {
		if p.Hidden || seenSSID(seen, p.SSID) {
			out = append(out, p)
		}
	}
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].Priority != out[j].Priority {
			return out[i].Priority > out[j].Priority
		}
		return out[i].Timestamp > out[j].Timestamp
	})
	return out
}

// parseSurvey reads `nmcli -t -f surveyFields device wifi list`.
func parseSurvey(text string) []seenAP {
	var out []seenAP
	for _, line := range strings.Split(text, "\n") {
		if strings.TrimSpace(line) == "" {
			continue
		}
		fields := splitTerse(strings.TrimRight(line, "\r"))
		if len(fields) < 5 {
			continue
		}
		ap := seenAP{
			InUse: strings.TrimSpace(fields[0]) == "*",
			BSSID: strings.TrimSpace(fields[1]),
			SSID:  fields[2],
		}
		// nmcli prints "--" when a network hides its name.
		if ap.SSID == "--" {
			ap.SSID = ""
		}
		ap.Channel, _ = strconv.Atoi(strings.TrimSpace(fields[3]))
		ap.Signal, _ = strconv.Atoi(strings.TrimSpace(fields[4]))
		if len(fields) > 5 {
			if security := strings.TrimSpace(fields[5]); security != "--" {
				ap.Security = security
			}
		}
		out = append(out, ap)
	}
	return out
}

func seenSSID(seen []seenAP, ssid string) bool {
	if ssid == "" {
		return false
	}
	for _, ap := range seen {
		if ap.SSID == ssid {
			return true
		}
	}
	return false
}

func seenBSSID(seen []seenAP, bssid string) bool {
	for _, ap := range seen {
		if strings.EqualFold(ap.BSSID, bssid) {
			return true
		}
	}
	return false
}

// standing finds the access point this radio is on and the strongest one
// that carries the same network.
func standing(seen []seenAP, ssid string) (current, best *seenAP) {
	for i := range seen {
		ap := &seen[i]
		if ap.SSID != ssid {
			continue
		}
		if ap.InUse {
			current = ap
		}
		if best == nil || ap.Signal > best.Signal {
			best = ap
		}
	}
	return current, best
}

// networksFrom turns access points into the networks a person chooses
// from. A network with several access points is listed once, with its
// strongest signal, and stays marked connected when any of them is in use.
func networksFrom(seen []seenAP) []WifiNetwork {
	index := map[string]int{}
	out := make([]WifiNetwork, 0, len(seen))
	for _, ap := range seen {
		ssid := strings.TrimSpace(ap.SSID)
		if ssid == "" {
			continue
		}
		at, known := index[ssid]
		if !known {
			index[ssid] = len(out)
			out = append(out, WifiNetwork{SSID: ssid, Signal: ap.Signal, Security: ap.Security, Active: ap.InUse})
			continue
		}
		if ap.Signal > out[at].Signal {
			out[at].Signal = ap.Signal
			out[at].Security = ap.Security
		}
		if ap.InUse {
			out[at].Active = true
		}
	}
	return out
}

// channelHit is one nearby network on a 2.4 GHz channel.
type channelHit struct {
	channel int
	signal  int
}

func channelHits(seen []seenAP) []channelHit {
	hits := make([]channelHit, 0, len(seen))
	for _, ap := range seen {
		hits = append(hits, channelHit{channel: ap.Channel, signal: ap.Signal})
	}
	return hits
}

// quietChannel picks 1, 6, or 11. Those are the 2.4 GHz channels that do
// not overlap, so the access point can run on a Pi Zero. A network within
// four channels counts against a candidate, more when it is closer and
// stronger. An empty survey stays on 6.
func quietChannel(hits []channelHit) int {
	candidates := []int{1, 6, 11}
	best := 6
	bestScore := -1
	seen := false
	for _, candidate := range candidates {
		score := 0
		for _, hit := range hits {
			if hit.channel < 1 || hit.channel > 14 || hit.signal <= 0 {
				continue
			}
			seen = true
			distance := hit.channel - candidate
			if distance < 0 {
				distance = -distance
			}
			if distance >= 5 {
				continue
			}
			score += hit.signal * (5 - distance)
		}
		if bestScore < 0 || score < bestScore || (score == bestScore && candidate < best) {
			best = candidate
			bestScore = score
		}
	}
	if !seen {
		return 6
	}
	return best
}

// WifiNetwork is one network NetworkManager can see.
type WifiNetwork struct {
	SSID     string `json:"ssid"`
	Signal   int    `json:"signal"`
	Security string `json:"security,omitempty"`
	Active   bool   `json:"active,omitempty"`
}

// WifiAP is the access point this machine can share.
// Secured is true when that network asks for a password. The password itself stays on the host.
type WifiAP struct {
	SSID    string `json:"ssid"`
	Address string `json:"address,omitempty"`
	Secured bool   `json:"secured"`
}

// WifiState is how the radio is being used.
// Mode is "client", "ap", or "down". Fallback is true when the server
// started the access point because no saved network could be joined; it
// then goes back to a saved network by itself. Saved is the names of the
// networks this machine has a password for, most recently used first, so
// the dashboard does not ask for one again. Connection and Device are
// NetworkManager's names and stay off the API.
type WifiState struct {
	Connected  bool        `json:"connected"`
	Mode       string      `json:"mode"`
	Network    WifiNetwork `json:"network"`
	AP         *WifiAP     `json:"ap,omitempty"`
	Profile    *WifiAP     `json:"profile,omitempty"`
	Fallback   bool        `json:"fallback,omitempty"`
	Saved      []string    `json:"saved,omitempty"`
	Connection string      `json:"-"`
	Device     string      `json:"-"`
}

// wifiStateOf describes the radio from NetworkManager's devices and profiles.
func wifiStateOf(devices []WifiDevice, profiles []wifiProfile) WifiState {
	state := WifiState{Mode: "down", Profile: &WifiAP{SSID: defaultAPSSID, Address: defaultAPAddress}}
	if ap := profileNamed(profiles, defaultAPConnection); ap != nil {
		if ap.SSID != "" {
			state.Profile.SSID = ap.SSID
		}
		if ap.Address != "" {
			state.Profile.Address = ap.Address
		}
		state.Profile.Secured = apSecured(ap.KeyMgmt)
	}
	state.Saved = savedNames(profiles)
	radio, ok := chooseWifiDevice(devices)
	if !ok {
		return state
	}
	state.Device = radio.Device
	state.Connection = radio.Connection
	active := profileNamed(profiles, radio.Connection)
	if active == nil {
		if wifiConnected(radio.State) && radio.Connection != "" {
			// Connected through a profile this account cannot read.
			state.Mode = "client"
			state.Connected = true
			state.Network = WifiNetwork{SSID: radio.Connection, Active: true}
		}
		return state
	}
	state.Mode = wifiKind(radio.State, radio.Connection, active.Mode)
	switch state.Mode {
	case "client":
		state.Connected = true
		state.Network = WifiNetwork{SSID: active.SSID, Active: true}
	case "ap":
		state.AP = &WifiAP{SSID: active.SSID, Address: active.Address, Secured: apSecured(active.KeyMgmt)}
	}
	return state
}

// ValidAPPassword accepts a blank password for an open network.
// A set password must fit the Wi-Fi passphrase limits.
func ValidAPPassword(password string) error {
	password = strings.TrimSpace(password)
	if password == "" {
		return nil
	}
	if len(password) < 8 || len(password) > 63 {
		return fmt.Errorf("use 8 to 63 characters, or leave the password empty")
	}
	return nil
}

func apSecured(keyMgmt string) bool {
	keyMgmt = strings.ToLower(strings.TrimSpace(keyMgmt))
	return strings.Contains(keyMgmt, "wpa") || strings.Contains(keyMgmt, "sae")
}

// WifiDevice is one row of `nmcli -t -f DEVICE,TYPE,STATE,CONNECTION device`.
type WifiDevice struct {
	Device     string
	Type       string
	State      string
	Connection string
}

// splitTerse splits an nmcli --terse line. Colons inside a field are escaped.
func splitTerse(line string) []string {
	var fields []string
	var b strings.Builder
	escaped := false
	for _, r := range line {
		if escaped {
			b.WriteRune(r)
			escaped = false
			continue
		}
		if r == '\\' {
			escaped = true
			continue
		}
		if r == ':' {
			fields = append(fields, b.String())
			b.Reset()
			continue
		}
		b.WriteRune(r)
	}
	if escaped {
		b.WriteByte('\\')
	}
	fields = append(fields, b.String())
	return fields
}

func parseDeviceLines(text string) []WifiDevice {
	var out []WifiDevice
	for _, line := range strings.Split(text, "\n") {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		fields := splitTerse(line)
		if len(fields) < 3 {
			continue
		}
		dev := WifiDevice{Device: fields[0], Type: fields[1], State: fields[2]}
		if len(fields) > 3 {
			dev.Connection = fields[3]
		}
		out = append(out, dev)
	}
	return out
}

func chooseWifiDevice(devices []WifiDevice) (WifiDevice, bool) {
	var fallback WifiDevice
	found := false
	for _, dev := range devices {
		if dev.Type != "wifi" {
			continue
		}
		if !found {
			fallback = dev
			found = true
		}
		if wifiConnected(dev.State) && dev.Connection != "" {
			return dev, true
		}
	}
	return fallback, found
}

func hasRadio(devices []WifiDevice, name string) bool {
	for _, dev := range devices {
		if dev.Type == "wifi" && dev.Device == name {
			return true
		}
	}
	return false
}

// wiredUp reports a cable link that is up. USB gadget links count: they
// are Ethernet to NetworkManager.
func wiredUp(devices []WifiDevice) bool {
	for _, dev := range devices {
		if dev.Type == "ethernet" && wifiConnected(dev.State) {
			return true
		}
	}
	return false
}

func wifiConnected(state string) bool {
	state = strings.ToLower(strings.TrimSpace(state))
	return state == "connected" || strings.HasPrefix(state, "100")
}

// wifiKind reports client, ap, or down from a device state and profile mode.
func wifiKind(state, connection, wirelessMode string) string {
	if !wifiConnected(state) {
		return "down"
	}
	connection = strings.TrimSpace(connection)
	if connection == "" || connection == "--" {
		return "down"
	}
	if strings.EqualFold(strings.TrimSpace(wirelessMode), "ap") {
		return "ap"
	}
	return "client"
}

// countStations counts the devices in `iw dev <radio> station dump`.
func countStations(text string) int {
	count := 0
	for _, line := range strings.Split(text, "\n") {
		if strings.HasPrefix(line, "Station ") {
			count++
		}
	}
	return count
}

func hostAddress(raw string) string {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return ""
	}
	if i := strings.IndexAny(raw, "\n|,"); i >= 0 {
		raw = strings.TrimSpace(raw[:i])
	}
	if i := strings.Index(raw, "/"); i >= 0 {
		raw = raw[:i]
	}
	return strings.TrimSpace(raw)
}
