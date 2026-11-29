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
