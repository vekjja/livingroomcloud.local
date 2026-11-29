package system

import (
	"bufio"
	"strconv"
	"strings"
)

// WifiNetwork is one access point NetworkManager can see.
type WifiNetwork struct {
	SSID     string `json:"ssid"`
	Signal   int    `json:"signal"`
	Security string `json:"security,omitempty"`
	Active   bool   `json:"active,omitempty"`
}

// WifiAP is the network this machine is sharing.
type WifiAP struct {
	SSID    string `json:"ssid"`
	Address string `json:"address"`
}

// WifiState is how the radio is being used.
// Mode is "client", "ap", or "down". Connection is the NetworkManager
// profile name and stays off the API.
type WifiState struct {
	Connected  bool        `json:"connected"`
	Mode       string      `json:"mode"`
	Network    WifiNetwork `json:"network"`
	AP         *WifiAP     `json:"ap,omitempty"`
	Connection string      `json:"-"`
}

// WifiDevice is one row of `nmcli -t -f DEVICE,TYPE,STATE,CONNECTION device`.
type WifiDevice struct {
	Device     string
	Type       string
	State      string
	Connection string
}

func parseWifiList(text string) []WifiNetwork {
	var current WifiNetwork
	var has bool
	best := map[string]WifiNetwork{}
	order := make([]string, 0)
	flush := func() {
		if !has {
			return
		}
		ssid := strings.TrimSpace(current.SSID)
		if ssid == "" {
			current = WifiNetwork{}
			has = false
			return
		}
		previous, seen := best[ssid]
		if !seen {
			order = append(order, ssid)
			best[ssid] = current
		} else if current.Active || (!previous.Active && current.Signal > previous.Signal) {
			if previous.Active {
				current.Active = true
			}
			best[ssid] = current
		}
		current = WifiNetwork{}
		has = false
	}
	scanner := bufio.NewScanner(strings.NewReader(text))
	for scanner.Scan() {
		line := scanner.Text()
		if strings.TrimSpace(line) == "" {
			flush()
			continue
		}
		key, value, ok := strings.Cut(line, ":")
		if !ok {
			continue
		}
		has = true
		key = strings.TrimSpace(key)
		value = strings.TrimSpace(value)
		switch strings.ToUpper(key) {
		case "IN-USE":
			current.Active = value == "*" || strings.EqualFold(value, "yes")
		case "SSID":
			current.SSID = value
		case "SIGNAL":
			current.Signal, _ = strconv.Atoi(value)
		case "SECURITY":
			if value != "" && value != "--" {
				current.Security = value
			}
		}
	}
	flush()
	out := make([]WifiNetwork, 0, len(order))
	for _, ssid := range order {
		out = append(out, best[ssid])
	}
	return out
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

func hostAddress(raw string) string {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return ""
	}
	if i := strings.IndexAny(raw, "\n|"); i >= 0 {
		raw = strings.TrimSpace(raw[:i])
	}
	if i := strings.Index(raw, "/"); i >= 0 {
		raw = raw[:i]
	}
	return strings.TrimSpace(raw)
}
