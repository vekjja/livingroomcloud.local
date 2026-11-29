//go:build linux

package system

import (
	"bytes"
	"context"
	"fmt"
	"os/exec"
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
	if _, ok := ctx.Deadline(); !ok {
		var cancel context.CancelFunc
		ctx, cancel = context.WithTimeout(ctx, 25*time.Second)
		defer cancel()
	}
	args := []string{"-w", "20", "device", "wifi", "connect", ssid}
	if strings.TrimSpace(password) != "" {
		args = append(args, "password", password)
	}
	_, err := nmcli(ctx, args...)
	if err != nil && password != "" {
		return fmt.Errorf("%s", strings.ReplaceAll(err.Error(), password, ""))
	}
	return err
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
