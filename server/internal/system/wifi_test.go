package system

import "testing"

func TestQuietChannel(t *testing.T) {
	if got := quietChannel(nil); got != 6 {
		t.Fatalf("empty survey = %d", got)
	}
	// Channel 6 is crowded, so the access point moves to 1.
	got := quietChannel([]channelHit{{channel: 6, signal: 80}, {channel: 11, signal: 20}})
	if got != 1 {
		t.Fatalf("crowded 6 = %d", got)
	}
	// A strong network on 2 overlaps 1 and leaves 11 quieter than 6.
	got = quietChannel([]channelHit{{channel: 2, signal: 90}})
	if got != 11 {
		t.Fatalf("channel 2 = %d", got)
	}
	if got := quietChannel([]channelHit{{channel: 36, signal: 90}}); got != 6 {
		t.Fatalf("5 GHz only = %d", got)
	}
}

func TestParseChannelSurvey(t *testing.T) {
	hits := parseChannelSurvey("1:70\n6:40\nbad\n11:\n")
	if len(hits) != 2 || hits[0].channel != 1 || hits[0].signal != 70 || hits[1].channel != 6 {
		t.Fatalf("hits = %#v", hits)
	}
}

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

func TestParseWifiListWithoutBlankLines(t *testing.T) {
	text := `
IN-USE:                                  
SSID:                                   Not Your iPhone
SIGNAL:                                 100
SECURITY:                               WPA2
IN-USE:                                  
SSID:                                   connectedness
SIGNAL:                                 80
SECURITY:                               WPA2
IN-USE:                                  
SSID:                                   --
SIGNAL:                                 80
SECURITY:                               WPA2
IN-USE:                                 *
SSID:                                   connectedness
SIGNAL:                                 66
SECURITY:                               WPA2
IN-USE:                                  
SSID:                                   connectedness5GHz
SIGNAL:                                 42
SECURITY:                               WPA2
`
	got := parseWifiList(text)
	if len(got) != 3 {
		t.Fatalf("networks = %#v", got)
	}
	if got[0].SSID != "Not Your iPhone" || got[0].Signal != 100 || got[0].Active {
		t.Fatalf("first = %#v", got[0])
	}
	if got[1].SSID != "connectedness" || !got[1].Active || got[1].Signal != 80 {
		t.Fatalf("connectedness = %#v", got[1])
	}
	if got[2].SSID != "connectedness5GHz" || got[2].Signal != 42 {
		t.Fatalf("last = %#v", got[2])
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

func TestValidAPPassword(t *testing.T) {
	if err := ValidAPPassword("  "); err != nil {
		t.Fatal(err)
	}
	if err := ValidAPPassword("correct horse"); err != nil {
		t.Fatal(err)
	}
	if err := ValidAPPassword("short"); err == nil {
		t.Fatal("expected a short password to be rejected")
	}
	if !apSecured("wpa-psk") || apSecured("none") || !apSecured("sae") {
		t.Fatal("security")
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
