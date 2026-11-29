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
