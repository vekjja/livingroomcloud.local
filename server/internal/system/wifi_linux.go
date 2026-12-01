//go:build linux

package system

import (
	"bytes"
	"context"
	"fmt"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"time"
)

func WifiCurrent(ctx context.Context) (WifiNetwork, bool) {
	status, err := WifiStatus(ctx)
	if err != nil || !status.Connected {
		return WifiNetwork{}, false
	}
	return status.Network, true
}

func WifiStatus(ctx context.Context) (WifiState, error) {
	state, err := readWifiState(ctx)
	if err != nil {
		return state, err
	}
	state.Profile = readAPProfile(ctx)
	if state.Mode == "ap" && state.AP != nil && state.Profile != nil {
		state.AP.Secured = state.Profile.Secured
	}
	return state, nil
}

func readWifiState(ctx context.Context) (WifiState, error) {
	text, err := nmcli(ctx, "-t", "-f", "DEVICE,TYPE,STATE,CONNECTION", "device")
	if err != nil {
		return WifiState{Mode: "down"}, err
	}
	dev, ok := chooseWifiDevice(parseDeviceLines(text))
	if !ok {
		return WifiState{Mode: "down"}, nil
	}
	state := WifiState{Mode: "down", Connection: dev.Connection}
	if !wifiConnected(dev.State) || dev.Connection == "" {
		return state, nil
	}
	mode, err := nmcli(ctx, "-g", "802-11-wireless.mode", "connection", "show", dev.Connection)
	if err != nil {
		return state, err
	}
	ssid, err := nmcli(ctx, "-g", "802-11-wireless.ssid", "connection", "show", dev.Connection)
	if err != nil {
		return state, err
	}
	state.Mode = wifiKind(dev.State, dev.Connection, mode)
	state.Connection = dev.Connection
	switch state.Mode {
	case "client":
		state.Connected = true
		state.Network = WifiNetwork{SSID: strings.TrimSpace(ssid), Active: true}
		if list, err := wifiList(ctx, false); err == nil {
			for _, network := range list {
				if network.Active {
					state.Network = network
					break
				}
			}
		}
	case "ap":
		addr, _ := nmcli(ctx, "-g", "IP4.ADDRESS", "device", "show", dev.Device)
		state.AP = &WifiAP{
			SSID:    strings.TrimSpace(ssid),
			Address: hostAddress(addr),
		}
	}
	return state, nil
}

func WifiScan(ctx context.Context) ([]WifiNetwork, error) {
	return wifiList(ctx, true)
}

func WifiStartAP(ctx context.Context, password string) error {
	if err := ValidAPPassword(password); err != nil {
		return err
	}
	password = strings.TrimSpace(password)
	if _, ok := ctx.Deadline(); !ok {
		var cancel context.CancelFunc
		ctx, cancel = context.WithTimeout(ctx, 30*time.Second)
		defer cancel()
	}
	before, _ := WifiStatus(ctx)
	name, err := ensureAPConnection(ctx)
	if err != nil {
		return err
	}
	if err := setAPPassword(ctx, name, password); err != nil {
		return err
	}
	surveyCtx, surveyCancel := context.WithTimeout(ctx, 15*time.Second)
	hits := surveyChannels(surveyCtx)
	surveyCancel()
	channel := quietChannel(hits)
	if _, err := nmcli(ctx, "connection", "modify", name,
		"802-11-wireless.band", "bg",
		"802-11-wireless.channel", strconv.Itoa(channel),
	); err != nil {
		return err
	}
	if _, err := nmcli(ctx, "connection", "up", name); err != nil {
		message := stripSecret(err.Error(), password)
		if before.Mode == "client" && before.Connection != "" && before.Connection != name {
			restoreCtx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
			defer cancel()
			if _, restoreErr := nmcli(restoreCtx, "connection", "up", before.Connection); restoreErr != nil {
				return fmt.Errorf("%s; the previous network did not come back", message)
			}
		}
		return fmt.Errorf("%s", message)
	}
	return nil
}

func ensureAPConnection(ctx context.Context) (string, error) {
	if _, err := nmcli(ctx, "connection", "show", defaultAPConnection); err == nil {
		return defaultAPConnection, nil
	}
	if _, err := nmcli(ctx, "connection", "add",
		"type", "wifi",
		"ifname", wifiIfname(ctx),
		"con-name", defaultAPConnection,
		"autoconnect", "no",
		"ssid", defaultAPSSID,
	); err != nil {
		return "", err
	}
	releaseWifiBinding(ctx, defaultAPConnection)
	if _, err := nmcli(ctx, "connection", "modify", defaultAPConnection,
		"802-11-wireless.mode", "ap",
		"802-11-wireless.band", "bg",
		"802-11-wireless.channel", "6", // replaced from a survey when the access point starts
		"802-11-wireless.powersave", "2",
		"connection.autoconnect", "no",
		"connection.autoconnect-priority", "-100",
		"ipv4.method", "shared",
		"ipv4.addresses", defaultAPAddress+"/24",
		"ipv6.method", "disabled",
	); err != nil {
		return "", err
	}
	return defaultAPConnection, nil
}

func setAPPassword(ctx context.Context, name, password string) error {
	// NetworkManager 1.52 treats key-mgmt=none as WEP and asks for wep-key0.
	// The service cannot answer that prompt, so an open access point must
	// have no wifi-security section at all.
	if password == "" {
		_, err := nmcli(ctx, "connection", "modify", name, "remove", "802-11-wireless-security")
		if err == nil || securityAlreadyOpen(err) {
			return nil
		}
		return err
	}
	_, err := nmcli(ctx, "connection", "modify", name,
		"802-11-wireless-security.key-mgmt", "wpa-psk",
		"802-11-wireless-security.psk", password,
		"802-11-wireless-security.psk-flags", "0",
		"802-11-wireless-security.wep-key-flags", "4",
	)
	if err != nil {
		return fmt.Errorf("%s", stripSecret(err.Error(), password))
	}
	return nil
}

func readAPProfile(ctx context.Context) *WifiAP {
	profile := &WifiAP{SSID: defaultAPSSID, Address: defaultAPAddress}
	ssid, err := nmcli(ctx, "-g", "802-11-wireless.ssid", "connection", "show", defaultAPConnection)
	if err != nil {
		return profile
	}
	if ssid = strings.TrimSpace(ssid); ssid != "" {
		profile.SSID = ssid
	}
	if addr, err := nmcli(ctx, "-g", "ipv4.addresses", "connection", "show", defaultAPConnection); err == nil {
		if host := hostAddress(addr); host != "" {
			profile.Address = host
		}
	}
	keyMgmt, _ := nmcli(ctx, "-g", "802-11-wireless-security.key-mgmt", "connection", "show", defaultAPConnection)
	profile.Secured = apSecured(keyMgmt)
	return profile
}

func securityAlreadyOpen(err error) bool {
	message := strings.ToLower(err.Error())
	return strings.Contains(message, "unknown setting") ||
		strings.Contains(message, "invalid setting") ||
		strings.Contains(message, "not among") ||
		strings.Contains(message, "not present")
}

func stripSecret(message, secret string) string {
	if secret == "" {
		return message
	}
	return strings.ReplaceAll(message, secret, "")
}

func WifiJoin(ctx context.Context, ssid, password string) error {
	ssid = strings.TrimSpace(ssid)
	if ssid == "" {
		return fmt.Errorf("choose a network")
	}
	before, _ := WifiStatus(ctx)
	if err := wifiConnect(ctx, ssid, password); err != nil {
		if before.Mode == "ap" && before.Connection != "" {
			restoreCtx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
			defer cancel()
			if _, restoreErr := nmcli(restoreCtx, "connection", "up", before.Connection); restoreErr != nil {
				return fmt.Errorf("%s; the access point did not come back", err.Error())
			}
		}
		return err
	}
	return nil
}

func wifiConnect(ctx context.Context, ssid, password string) error {
	password = strings.TrimSpace(password)
	if strings.ContainsAny(password, "\r\n") {
		return fmt.Errorf("that password cannot be used")
	}
	if _, ok := ctx.Deadline(); !ok {
		var cancel context.CancelFunc
		ctx, cancel = context.WithTimeout(ctx, 40*time.Second)
		defer cancel()
	}
	// The service has no secret agent. `device wifi connect … password`
	// still asks for 802-11-wireless-security.psk, and a saved profile owned
	// by root is not readable by this user. `connection up` with a passwd-file
	// is the prompt NetworkManager will accept. Leave an existing profile's
	// stored secret alone so a wrong password cannot replace a working one.
	name, saveAfter, err := ensureClientConnection(ctx, ssid, password)
	if err != nil {
		return err
	}
	if password == "" {
		_, err = nmcli(ctx, "-w", "30", "connection", "up", name)
		return err
	}
	file, err := writeWifiSecret(password)
	if err != nil {
		return err
	}
	defer os.Remove(file)
	if _, err = nmcli(ctx, "-w", "30", "connection", "up", name, "passwd-file", file); err != nil {
		return fmt.Errorf("%s", stripSecret(err.Error(), password))
	}
	if saveAfter {
		_ = rememberWifiPassword(ctx, name, password)
	}
	return nil
}

// ensureClientConnection returns the client profile for ssid.
// saveAfter is true when this call created that profile without storing the passphrase.
func ensureClientConnection(ctx context.Context, ssid, password string) (string, bool, error) {
	if name, ok, err := clientConnectionForSSID(ctx, ssid); err != nil {
		return "", false, err
	} else if ok {
		return name, false, nil
	}
	iface := wifiIfname(ctx)
	conName := ssid
	if conName == defaultAPConnection {
		conName = ssid + " client"
	}
	args := []string{
		"connection", "add",
		"type", "wifi",
		"ifname", iface,
		"con-name", conName,
		"ssid", ssid,
		"connection.autoconnect", "yes",
	}
	if password != "" {
		args = append(args,
			"802-11-wireless-security.key-mgmt", "wpa-psk",
			"802-11-wireless-security.psk", password,
			"802-11-wireless-security.psk-flags", "0",
			"802-11-wireless-security.wep-key-flags", "4",
		)
	}
	if _, err := nmcli(ctx, args...); err != nil {
		if strings.Contains(strings.ToLower(err.Error()), "already exists") {
			return conName, false, nil
		}
		if password == "" {
			return "", false, err
		}
		// Creating the profile asked for a secret. Create it without one
		// and let connection up supply the passphrase.
		retry := []string{
			"connection", "add",
			"type", "wifi",
			"ifname", iface,
			"con-name", conName,
			"ssid", ssid,
			"connection.autoconnect", "yes",
			"802-11-wireless-security.key-mgmt", "wpa-psk",
			"802-11-wireless-security.psk-flags", "0",
			"802-11-wireless-security.wep-key-flags", "4",
		}
		if _, err2 := nmcli(ctx, retry...); err2 != nil {
			if strings.Contains(strings.ToLower(err2.Error()), "already exists") {
				return conName, true, nil
			}
			return "", false, fmt.Errorf("%s", stripSecret(err2.Error(), password))
		}
		releaseWifiBinding(ctx, conName)
		return conName, true, nil
	}
	releaseWifiBinding(ctx, conName)
	return conName, false, nil
}

// wifiIfname is a radio NetworkManager can use to create a profile.
// The saved profile is not left bound to that name.
func wifiIfname(ctx context.Context) string {
	text, err := nmcli(ctx, "-t", "-f", "DEVICE,TYPE,STATE,CONNECTION", "device")
	if err != nil {
		return "*"
	}
	dev, ok := chooseWifiDevice(parseDeviceLines(text))
	if !ok || dev.Device == "" {
		return "*"
	}
	return dev.Device
}

func releaseWifiBinding(ctx context.Context, name string) {
	_, _ = nmcli(ctx, "connection", "modify", name, "connection.interface-name", "")
}

func clientConnectionForSSID(ctx context.Context, ssid string) (string, bool, error) {
	text, err := nmcli(ctx, "-t", "-f", "NAME,TYPE", "connection", "show")
	if err != nil {
		return "", false, err
	}
	for _, line := range strings.Split(text, "\n") {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		fields := splitTerse(line)
		if len(fields) < 2 || fields[1] != "802-11-wireless" {
			continue
		}
		name := fields[0]
		if name == "" || name == defaultAPConnection {
			continue
		}
		mode, _ := nmcli(ctx, "-g", "802-11-wireless.mode", "connection", "show", name)
		if strings.EqualFold(strings.TrimSpace(mode), "ap") {
			continue
		}
		got, err := nmcli(ctx, "-g", "802-11-wireless.ssid", "connection", "show", name)
		if err != nil {
			continue
		}
		if strings.TrimSpace(got) == ssid {
			return name, true, nil
		}
	}
	return "", false, nil
}

func rememberWifiPassword(ctx context.Context, name, password string) error {
	_, err := nmcli(ctx, "connection", "modify", name,
		"802-11-wireless-security.key-mgmt", "wpa-psk",
		"802-11-wireless-security.psk", password,
		"802-11-wireless-security.psk-flags", "0",
		"802-11-wireless-security.wep-key-flags", "4",
	)
	if err != nil {
		return fmt.Errorf("%s", stripSecret(err.Error(), password))
	}
	return nil
}

func writeWifiSecret(password string) (string, error) {
	file, err := os.CreateTemp("", "livingroom-wifi-")
	if err != nil {
		return "", err
	}
	name := file.Name()
	if err := file.Chmod(0o600); err != nil {
		file.Close()
		os.Remove(name)
		return "", err
	}
	_, err = fmt.Fprintf(file, "802-11-wireless-security.psk:%s\n", password)
	closeErr := file.Close()
	if err != nil || closeErr != nil {
		os.Remove(name)
		if err == nil {
			err = closeErr
		}
		return "", err
	}
	return name, nil
}

func surveyChannels(ctx context.Context) []channelHit {
	text, err := nmcli(ctx, "-t", "-f", "DEVICE,TYPE", "device")
	if err != nil {
		return nil
	}
	for _, line := range strings.Split(text, "\n") {
		fields := splitTerse(strings.TrimSpace(line))
		if len(fields) < 2 || fields[1] != "wifi" || fields[0] == "" || fields[0] == "--" {
			continue
		}
		scan, err := nmcli(ctx, "-t", "-f", "CHAN,SIGNAL", "device", "wifi", "list", "ifname", fields[0], "--rescan", "yes")
		if err != nil {
			continue
		}
		hits := parseChannelSurvey(scan)
		if len(hits) > 0 {
			return hits
		}
	}
	return nil
}

func wifiList(ctx context.Context, rescan bool) ([]WifiNetwork, error) {
	args := []string{"-m", "multiline", "-f", "IN-USE,SSID,SIGNAL,SECURITY", "device", "wifi", "list"}
	if rescan {
		args = append(args, "--rescan", "yes")
	}
	text, err := nmcli(ctx, args...)
	if err != nil {
		message := err.Error()
		if message == "" {
			message = "could not list Wi-Fi networks"
		}
		return nil, fmt.Errorf("%s", message)
	}
	return parseWifiList(text), nil
}

func nmcli(ctx context.Context, args ...string) (string, error) {
	if _, ok := ctx.Deadline(); !ok {
		var cancel context.CancelFunc
		ctx, cancel = context.WithTimeout(ctx, 20*time.Second)
		defer cancel()
	}
	stdout, stderr, err := execOut(ctx, "nmcli", args...)
	if err != nil {
		return "", nmError(stderr, stdout)
	}
	return stdout, nil
}

func execOut(ctx context.Context, name string, args ...string) (string, string, error) {
	cmd := exec.CommandContext(ctx, name, args...)
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	err := cmd.Run()
	return stdout.String(), stderr.String(), err
}

func nmError(stderr, stdout string) error {
	message := strings.TrimSpace(stderr)
	if message == "" {
		message = strings.TrimSpace(stdout)
	}
	if message == "" {
		message = "NetworkManager did not respond"
	}
	return fmt.Errorf("%s", message)
}
