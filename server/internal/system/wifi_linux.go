//go:build linux

package system

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"time"
)

// WatchWifi runs the Wi-Fi supervisor until ctx ends. It does nothing on a
// machine without NetworkManager, and LIVINGROOM_WIFI=manual turns it off.
func WatchWifi(ctx context.Context) {
	if strings.EqualFold(strings.TrimSpace(os.Getenv("LIVINGROOM_WIFI")), "manual") {
		slog.Info("📶 Wi-Fi is left alone: LIVINGROOM_WIFI=manual")
		return
	}
	if _, err := exec.LookPath("nmcli"); err != nil {
		return
	}
	if _, err := os.Stat(oldStartupScript); err == nil {
		// That script asks for the saved network again every ten seconds at
		// startup, which stops each join, and then starts the access point.
		// It runs as root, so the server cannot remove it.
		slog.Warn("📶 the old Wi-Fi startup script is still installed and will fight this server; run pnpm deploy to remove it", "path", oldStartupScript)
	}
	runWifiWatch(ctx, newWifiWatch(nmHost{}, fallbackMark()))
}

// oldStartupScript is what the Ansible wifi role installed before the
// server watched Wi-Fi itself.
const oldStartupScript = "/usr/local/sbin/livingroom-wifi"

// nmHost reaches NetworkManager through nmcli.
type nmHost struct{}

func (nmHost) Devices(ctx context.Context) ([]WifiDevice, error) {
	text, err := nmcli(ctx, "-t", "-f", "DEVICE,TYPE,STATE,CONNECTION", "device")
	if err != nil {
		return nil, err
	}
	return parseDeviceLines(text), nil
}

// Profiles reads every saved Wi-Fi profile in two nmcli calls.
func (nmHost) Profiles(ctx context.Context) ([]wifiProfile, error) {
	list, err := nmcli(ctx, "-t", "-f", "UUID,TYPE", "connection", "show")
	if err != nil {
		return nil, err
	}
	args := []string{"-t", "-f", profileFields, "connection", "show"}
	fixed := len(args)
	for _, line := range strings.Split(list, "\n") {
		fields := splitTerse(strings.TrimSpace(line))
		if len(fields) == 2 && fields[1] == "802-11-wireless" && fields[0] != "" {
			args = append(args, fields[0])
		}
	}
	if len(args) == fixed {
		return nil, nil
	}
	if _, ok := ctx.Deadline(); !ok {
		var cancel context.CancelFunc
		ctx, cancel = context.WithTimeout(ctx, 20*time.Second)
		defer cancel()
	}
	// A profile deleted between the two calls makes nmcli fail, but it
	// still prints the others.
	stdout, stderr, err := execOut(ctx, "nmcli", args...)
	if err != nil && strings.TrimSpace(stdout) == "" {
		return nil, nmError(stderr, stdout)
	}
	return parseProfiles(stdout), nil
}

func (nmHost) Survey(ctx context.Context, dev string, mode scanMode) ([]seenAP, error) {
	args := []string{"-t", "-f", surveyFields, "device", "wifi", "list"}
	if dev != "" {
		args = append(args, "ifname", dev)
	}
	args = append(args, "--rescan", string(mode))
	text, err := nmcli(ctx, args...)
	if err != nil {
		return nil, err
	}
	return parseSurvey(text), nil
}

// Up activates a profile and waits until it is connected or has failed.
func (nmHost) Up(ctx context.Context, profile, dev string, wait time.Duration) error {
	ctx, cancel := context.WithTimeout(ctx, wait+5*time.Second)
	defer cancel()
	args := []string{"-w", strconv.Itoa(int(wait / time.Second)), "connection", "up", profile}
	if dev != "" {
		args = append(args, "ifname", dev)
	}
	_, err := nmcli(ctx, args...)
	return err
}

func (nmHost) Down(ctx context.Context, profile string) error {
	_, err := nmcli(ctx, "-w", "10", "connection", "down", profile)
	return err
}

func (nmHost) Modify(ctx context.Context, profile string, settings ...string) error {
	_, err := nmcli(ctx, append([]string{"connection", "modify", profile}, settings...)...)
	return err
}

// Stations counts the devices connected to this machine's access point.
func (nmHost) Stations(ctx context.Context, dev string) (int, error) {
	iw := ""
	for _, candidate := range []string{"/usr/sbin/iw", "/sbin/iw", "/usr/bin/iw"} {
		if _, err := os.Stat(candidate); err == nil {
			iw = candidate
			break
		}
	}
	if iw == "" {
		return 0, errors.New("iw is not installed")
	}
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	stdout, stderr, err := execOut(ctx, iw, "dev", dev, "station", "dump")
	if err != nil {
		return 0, nmError(stderr, stdout)
	}
	return countStations(stdout), nil
}

func (nmHost) RadioOn(ctx context.Context) error {
	_, err := nmcli(ctx, "radio", "wifi", "on")
	return err
}

// WifiStatus reads the radio without scanning. A scan stalls traffic for a
// few seconds, and this runs every time the settings page opens.
func WifiStatus(ctx context.Context) (WifiState, error) {
	host := nmHost{}
	state, err := readWifiState(ctx, host)
	if err != nil {
		return state, err
	}
	switch state.Mode {
	case "client":
		// The signal shown is the access point in use, not the strongest
		// one that carries the same name.
		if seen, err := host.Survey(ctx, state.Device, scanCached); err == nil {
			if current, _ := standing(seen, state.Network.SSID); current != nil {
				state.Network.Signal = current.Signal
				state.Network.Security = current.Security
			}
		}
	case "ap":
		state.Fallback = fallbackMarked(fallbackMark())
		if state.AP != nil && state.AP.Address == "" {
			state.AP.Address = radioAddress(state.Device)
		}
	}
	return state, nil
}

func readWifiState(ctx context.Context, host nmHost) (WifiState, error) {
	devices, err := host.Devices(ctx)
	if err != nil {
		return WifiState{Mode: "down"}, err
	}
	profiles, err := host.Profiles(ctx)
	if err != nil {
		return WifiState{Mode: "down"}, err
	}
	return wifiStateOf(devices, profiles), nil
}

func radioAddress(dev string) string {
	iface, err := net.InterfaceByName(dev)
	if err != nil {
		return ""
	}
	addrs, err := iface.Addrs()
	if err != nil {
		return ""
	}
	for _, addr := range addrs {
		if ipnet, ok := addr.(*net.IPNet); ok && ipnet.IP.To4() != nil {
			return ipnet.IP.String()
		}
	}
	return ""
}

func WifiScan(ctx context.Context) ([]WifiNetwork, error) {
	seen, err := nmHost{}.Survey(ctx, "", scanFresh)
	if err != nil {
		message := err.Error()
		if message == "" {
			message = "could not list Wi-Fi networks"
		}
		return nil, fmt.Errorf("%s", message)
	}
	return networksFrom(seen), nil
}

// WifiStartAP shares the access point because a person asked for it. It
// stays up until they join a network or the machine restarts.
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
	wifiGate.Lock()
	defer wifiGate.Unlock()
	defer wifiChanged()
	host := nmHost{}
	before, _ := readWifiState(ctx, host)
	name, err := ensureAPConnection(ctx)
	if err != nil {
		return err
	}
	if err := setAPPassword(ctx, name, password); err != nil {
		return err
	}
	surveyCtx, surveyCancel := context.WithTimeout(ctx, 15*time.Second)
	seen, _ := host.Survey(surveyCtx, before.Device, scanFresh)
	surveyCancel()
	channel := quietChannel(channelHits(seen))
	if err := host.Modify(ctx, name,
		"802-11-wireless.band", "bg",
		"802-11-wireless.channel", strconv.Itoa(channel),
	); err != nil {
		return err
	}
	if _, err := nmcli(ctx, "connection", "up", name); err != nil {
		message := stripSecret(err.Error(), password)
		if before.Mode == "client" && before.Connection != "" && before.Connection != name {
			if restoreErr := host.Up(context.Background(), before.Connection, "", 20*time.Second); restoreErr != nil {
				return fmt.Errorf("%s; the previous network did not come back", message)
			}
		}
		return fmt.Errorf("%s", message)
	}
	// Without the mark the supervisor leaves this access point alone.
	_ = os.Remove(fallbackMark())
	return nil
}

func ensureAPConnection(ctx context.Context) (string, error) {
	if _, err := nmcli(ctx, "-g", "connection.id", "connection", "show", defaultAPConnection); err == nil {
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
	if _, err := nmcli(ctx, "connection", "modify", defaultAPConnection,
		"connection.interface-name", "",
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

// WifiJoin joins a network because a person chose it. hidden marks a
// network that does not broadcast its name. A join that fails puts the
// radio back on what it had, so the dashboard stays reachable.
func WifiJoin(ctx context.Context, ssid, password string, hidden bool) error {
	ssid = strings.TrimSpace(ssid)
	if ssid == "" {
		return fmt.Errorf("choose a network")
	}
	wifiGate.Lock()
	defer wifiGate.Unlock()
	defer wifiChanged()
	host := nmHost{}
	before, _ := readWifiState(ctx, host)
	err := wifiConnect(ctx, host, ssid, password, hidden)
	if err == nil {
		return nil
	}
	if before.Mode != "down" && before.Connection != "" {
		restoreErr := host.Up(context.Background(), before.Connection, "", 20*time.Second)
		if restoreErr != nil && before.Mode == "ap" {
			return fmt.Errorf("%s; the access point did not come back", err.Error())
		}
	}
	return err
}

func wifiConnect(ctx context.Context, host nmHost, ssid, password string, hidden bool) error {
	password = strings.TrimSpace(password)
	if strings.ContainsAny(password, "\r\n") {
		return fmt.Errorf("that password cannot be used")
	}
	if _, ok := ctx.Deadline(); !ok {
		var cancel context.CancelFunc
		ctx, cancel = context.WithTimeout(ctx, 45*time.Second)
		defer cancel()
	}
	// The service has no secret agent. `device wifi connect … password`
	// still asks for 802-11-wireless-security.psk, and a saved profile owned
	// by root is not readable by this user. `connection up` with a passwd-file
	// is the prompt NetworkManager will accept. Leave an existing profile's
	// stored secret alone so a wrong password cannot replace a working one.
	name, created, saveAfter, err := ensureClientConnection(ctx, host, ssid, password, hidden)
	if err != nil {
		return err
	}
	if err := activateClient(ctx, name, password); err != nil {
		if created {
			// A network that never connected is not a saved network. Left
			// behind, it would be tried again at every start.
			cleanup, cancel := context.WithTimeout(context.Background(), 10*time.Second)
			_, _ = nmcli(cleanup, "connection", "delete", name)
			cancel()
		}
		return err
	}
	if saveAfter {
		_ = rememberWifiPassword(ctx, name, password)
	}
	return nil
}

func activateClient(ctx context.Context, name, password string) error {
	if password == "" {
		_, err := nmcli(ctx, "-w", "30", "connection", "up", name)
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
	return nil
}

// ensureClientConnection returns the client profile for ssid.
// created is true when this call made it. saveAfter is true when it was
// made without storing the passphrase.
func ensureClientConnection(ctx context.Context, host nmHost, ssid, password string, hidden bool) (name string, created, saveAfter bool, err error) {
	profiles, err := host.Profiles(ctx)
	if err != nil {
		return "", false, false, err
	}
	// A network that does not broadcast its name is only joined by
	// NetworkManager on its own when the profile says it is hidden. The
	// dashboard sets hidden for a name that was typed in; a name the radio
	// can see is not hidden after all.
	if hidden {
		if seen, err := host.Survey(ctx, "", scanCached); err == nil && seenSSID(seen, ssid) {
			hidden = false
		}
	}
	if existing := clientForSSID(profiles, ssid); existing != nil {
		var settings []string
		if existing.BSSID != "" {
			// The supervisor pins a profile to one access point. A person
			// joining again wants the best one there is now.
			settings = append(settings, "802-11-wireless.bssid", "")
		}
		if hidden && !existing.Hidden {
			settings = append(settings, "802-11-wireless.hidden", "yes")
		}
		if len(settings) > 0 {
			_ = host.Modify(ctx, existing.Name, settings...)
		}
		return existing.Name, false, false, nil
	}
	iface := wifiIfname(ctx)
	conName := ssid
	if profileNamed(profiles, conName) != nil || conName == defaultAPConnection {
		conName = ssid + " client"
	}
	base := []string{
		"connection", "add",
		"type", "wifi",
		"ifname", iface,
		"con-name", conName,
		"ssid", ssid,
		"connection.autoconnect", "yes",
	}
	if hidden {
		base = append(base, "802-11-wireless.hidden", "yes")
	}
	args := base
	if password != "" {
		args = append(append([]string{}, base...),
			"802-11-wireless-security.key-mgmt", "wpa-psk",
			"802-11-wireless-security.psk", password,
			"802-11-wireless-security.psk-flags", "0",
			"802-11-wireless-security.wep-key-flags", "4",
		)
	}
	if _, err := nmcli(ctx, args...); err != nil {
		if password == "" {
			return "", false, false, err
		}
		// Creating the profile asked for a secret. Create it without one
		// and let connection up supply the passphrase.
		retry := append(append([]string{}, base...),
			"802-11-wireless-security.key-mgmt", "wpa-psk",
			"802-11-wireless-security.psk-flags", "0",
			"802-11-wireless-security.wep-key-flags", "4",
		)
		if _, err2 := nmcli(ctx, retry...); err2 != nil {
			return "", false, false, fmt.Errorf("%s", stripSecret(err2.Error(), password))
		}
		saveAfter = true
	}
	// The same card may start on another board, so the profile is not left
	// bound to this radio's name.
	_ = host.Modify(ctx, conName, "connection.interface-name", "")
	return conName, true, saveAfter, nil
}

// wifiIfname is a radio NetworkManager can use to create a profile.
// The saved profile is not left bound to that name.
func wifiIfname(ctx context.Context) string {
	devices, err := nmHost{}.Devices(ctx)
	if err != nil {
		return "*"
	}
	dev, ok := chooseWifiDevice(devices)
	if !ok || dev.Device == "" {
		return "*"
	}
	return dev.Device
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
	// The supervisor reads device states by name, so they must not be translated.
	cmd.Env = append(os.Environ(), "LC_ALL=C")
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
