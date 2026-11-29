//go:build !linux

package system

import (
	"context"
	"fmt"
)

func WifiCurrent(context.Context) (WifiNetwork, bool) {
	return WifiNetwork{}, false
}

func WifiStatus(context.Context) (WifiState, error) {
	return WifiState{
		Mode:    "down",
		Profile: &WifiAP{SSID: defaultAPSSID, Address: defaultAPAddress},
	}, nil
}

func WifiStartAP(context.Context, string) error {
	return fmt.Errorf("Wi-Fi controls run on the host")
}

func WifiScan(context.Context) ([]WifiNetwork, error) {
	return nil, fmt.Errorf("Wi-Fi controls run on the host")
}

func WifiJoin(context.Context, string, string) error {
	return fmt.Errorf("Wi-Fi controls run on the host")
}
