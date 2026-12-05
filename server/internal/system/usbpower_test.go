package system

import (
	"encoding/binary"
	"fmt"
	"os"
	"path/filepath"
	"testing"
)

func writeTree(t *testing.T, root string, files map[string][]byte) {
	t.Helper()
	for name, data := range files {
		path := filepath.Join(root, name)
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, data, 0o644); err != nil {
			t.Fatal(err)
		}
	}
}

func number(n uint32) []byte {
	b := make([]byte, 4)
	binary.BigEndian.PutUint32(b, n)
	return b
}

func TestUSBPower(t *testing.T) {
	ports := "sys/bus/usb/devices/usb1/1-0:1.0/usb1-port%d/over_current_count"
	cases := []struct {
		name  string
		files map[string][]byte
		want  USBPower
	}{
		{"a Pi 5 on a 3 A supply that tripped", map[string][]byte{
			"proc/device-tree/chosen/power/max_current":            number(3000),
			"proc/device-tree/chosen/power/usb_max_current_enable": number(0),
			filepathf(ports, 1): []byte("1\n"),
			filepathf(ports, 2): []byte("2\n"),
		}, USBPower{Limited: true, OverCurrent: 3}},
		{"the 5 A supply", map[string][]byte{
			"proc/device-tree/chosen/power/max_current": number(5000),
		}, USBPower{}},
		{"the limit lifted in config.txt", map[string][]byte{
			"proc/device-tree/chosen/power/max_current":            number(3000),
			"proc/device-tree/chosen/power/usb_max_current_enable": number(1),
		}, USBPower{}},
		{"not a Pi 5", map[string][]byte{}, USBPower{}},
	}
	for _, c := range cases {
		root := t.TempDir()
		writeTree(t, root, c.files)
		if got := usbPowerAt(root); got != c.want {
			t.Errorf("%s: %+v, want %+v", c.name, got, c.want)
		}
	}
}

func filepathf(format string, n int) string {
	return filepath.FromSlash(fmt.Sprintf(format, n))
}
