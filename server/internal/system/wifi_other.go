//go:build !linux

package system

import (
	"context"
	"fmt"
)

func WifiCurrent(context.Context) (WifiNetwork, bool) {
	return WifiNetwork{}, false
}

func WifiScan(context.Context) ([]WifiNetwork, error) {
	return nil, fmt.Errorf("Wi-Fi controls run on the host")
}

func WifiJoin(context.Context, string, string) error {
	return fmt.Errorf("Wi-Fi controls run on the host")
}
