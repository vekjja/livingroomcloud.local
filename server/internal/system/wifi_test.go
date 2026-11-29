package system

import "testing"

func TestParseWifiList(t *testing.T) {
	text := `
IN-USE:                                 *
SSID:                                   Home
SIGNAL:                                 62
SECURITY:                               WPA2

IN-USE:                                 
SSID:                                   Cafe
SIGNAL:                                 40
SECURITY:                               --

IN-USE:                                 
SSID:                                   Home
SIGNAL:                                 20
SECURITY:                               WPA2

IN-USE:                                 
SSID:                                   
SIGNAL:                                 10
SECURITY:                               WPA2
`
	got := parseWifiList(text)
	if len(got) != 2 {
		t.Fatalf("networks = %#v", got)
	}
	if !got[0].Active || got[0].SSID != "Home" || got[0].Signal != 62 || got[0].Security != "WPA2" {
		t.Fatalf("home = %#v", got[0])
	}
	if got[1].SSID != "Cafe" || got[1].Security != "" || got[1].Active {
		t.Fatalf("cafe = %#v", got[1])
	}
}

func TestSplitTerseKeepsEscapedColons(t *testing.T) {
	got := splitTerse(`wlan0:wifi:connected:Home\:Net`)
	if len(got) != 4 || got[3] != "Home:Net" {
		t.Fatalf("fields = %#v", got)
	}
}

func TestWifiKind(t *testing.T) {
	if wifiKind("connected", "Home", "infrastructure") != "client" {
		t.Fatal("client")
	}
	if wifiKind("100 (connected)", "livingroom-ap", "ap") != "ap" {
		t.Fatal("ap")
	}
	if wifiKind("disconnected", "", "") != "down" {
		t.Fatal("down")
	}
	if wifiKind("connected", "--", "infrastructure") != "down" {
		t.Fatal("empty connection")
	}
}

func TestChooseWifiDevicePrefersTheConnectedRadio(t *testing.T) {
	text := "lo:loopback:connected:lo\nwlan0:wifi:disconnected:\nwlan1:wifi:connected:Home\n"
	dev, ok := chooseWifiDevice(parseDeviceLines(text))
	if !ok || dev.Device != "wlan1" || dev.Connection != "Home" {
		t.Fatalf("device = %#v ok=%v", dev, ok)
	}
}

func TestHostAddress(t *testing.T) {
	if hostAddress("192.168.4.1/24\n") != "192.168.4.1" {
		t.Fatal(hostAddress("192.168.4.1/24\n"))
	}
	if hostAddress("192.168.4.1/24 | 10.0.0.1/24") != "192.168.4.1" {
		t.Fatal(hostAddress("192.168.4.1/24 | 10.0.0.1/24"))
	}
}
