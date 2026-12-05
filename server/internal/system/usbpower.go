package system

import (
	"encoding/binary"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

// USBPower is what the board says about power for its USB ports.
type USBPower struct {
	// Limited is a Raspberry Pi 5 on a power supply that is not the 5 A
	// one. Its firmware then gives all the USB ports together 600 mA, which
	// is enough for a flash drive and too little for most hard drives.
	Limited bool `json:"limited"`
	// OverCurrent counts the times a USB port drew more than it was allowed
	// since the machine started. The port is switched off when it does.
	OverCurrent int `json:"overCurrent"`
}

// ReadUSBPower reads the USB power state of this machine. A machine that
// is not a Pi 5 reports nothing limited.
func ReadUSBPower() USBPower {
	return usbPowerAt("/")
}

func usbPowerAt(root string) USBPower {
	var p USBPower
	power := filepath.Join(root, "proc/device-tree/chosen/power")
	supply, okSupply := deviceTreeNumber(filepath.Join(power, "max_current"))
	forced, _ := deviceTreeNumber(filepath.Join(power, "usb_max_current_enable"))
	p.Limited = okSupply && supply > 0 && supply < 5000 && forced == 0
	ports, _ := filepath.Glob(filepath.Join(root, "sys/bus/usb/devices/usb*/*/usb*-port*/over_current_count"))
	for _, file := range ports {
		data, err := os.ReadFile(file)
		if err != nil {
			continue
		}
		if n, err := strconv.Atoi(strings.TrimSpace(string(data))); err == nil && n > 0 {
			p.OverCurrent += n
		}
	}
	return p
}

// deviceTreeNumber reads a device tree value: one 32-bit big-endian number.
func deviceTreeNumber(file string) (uint32, bool) {
	data, err := os.ReadFile(file)
	if err != nil || len(data) < 4 {
		return 0, false
	}
	return binary.BigEndian.Uint32(data[:4]), true
}
