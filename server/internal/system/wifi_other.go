//go:build !linux

package system

import (
	"context"
	"fmt"
)

// WatchWifi does nothing here. Wi-Fi is managed on the Pi.
func WatchWifi(context.Context) {}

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

func WifiJoin(context.Context, string, string, bool) error {
	return fmt.Errorf("Wi-Fi controls run on the host")
}
