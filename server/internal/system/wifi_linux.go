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
	networks, err := wifiList(ctx, false)
	if err != nil {
		return WifiNetwork{}, false
	}
	for _, network := range networks {
		if network.Active {
			return network, true
		}
	}
	return WifiNetwork{}, false
}

func WifiScan(ctx context.Context) ([]WifiNetwork, error) {
	return wifiList(ctx, true)
}

func WifiJoin(ctx context.Context, ssid, password string) error {
	ssid = strings.TrimSpace(ssid)
	if ssid == "" {
		return fmt.Errorf("choose a network")
	}
	args := []string{"-w", "20", "device", "wifi", "connect", ssid}
	if strings.TrimSpace(password) != "" {
		args = append(args, "password", password)
	}
	ctx, cancel := context.WithTimeout(ctx, 25*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "nmcli", args...)
	out, err := cmd.CombinedOutput()
	if err != nil {
		message := strings.TrimSpace(string(out))
		if password != "" {
			message = strings.ReplaceAll(message, password, "")
		}
		if message == "" {
			message = "could not join the network"
		}
		return fmt.Errorf("%s", message)
	}
	return nil
}

func wifiList(ctx context.Context, rescan bool) ([]WifiNetwork, error) {
	args := []string{"-m", "multiline", "-f", "IN-USE,SSID,SIGNAL,SECURITY", "device", "wifi", "list"}
	if rescan {
		args = append(args, "--rescan", "yes")
	}
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "nmcli", args...)
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		message := strings.TrimSpace(stderr.String())
		if message == "" {
			message = "could not list Wi-Fi networks"
		}
		return nil, fmt.Errorf("%s", message)
	}
	return parseWifiList(stdout.String()), nil
}
