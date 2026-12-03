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

func TestChannelHitsComeFromTheSurvey(t *testing.T) {
	seen := parseSurvey("*:E8\\:9F\\:80\\:89\\:6B\\:3A:Home:6:80:WPA2\n :AA\\:BB\\:CC\\:DD\\:EE\\:FF:Cafe:11:20:--\n")
	if got := quietChannel(channelHits(seen)); got != 1 {
		t.Fatalf("channel = %d", got)
	}
}

// These rows are from a Pi 5 on NetworkManager 1.52.
const piSurvey = `*:E8\:9F\:80\:89\:6B\:3A:connectedness:11:71:WPA2
 :E8\:9F\:80\:89\:6B\:3B:connectedness5GHz:149:70:WPA2
 :E8\:9F\:80\:89\:74\:FE:connectedness:6:65:WPA2
 :EE\:9F\:80\:89\:74\:FE::6:64:WPA2
 :E8\:9F\:80\:89\:74\:B2:connectedness:1:60:WPA2
 :AA\:00\:00\:00\:00\:01:Cafe\: Open:3:40:
`

func TestParseSurvey(t *testing.T) {
	seen := parseSurvey(piSurvey)
	if len(seen) != 6 {
		t.Fatalf("access points = %#v", seen)
	}
	first := seen[0]
	if !first.InUse || first.BSSID != "E8:9F:80:89:6B:3A" || first.SSID != "connectedness" || first.Channel != 11 || first.Signal != 71 || first.Security != "WPA2" {
		t.Fatalf("first = %#v", first)
	}
	if seen[3].SSID != "" || seen[3].Signal != 64 {
		t.Fatalf("hidden network = %#v", seen[3])
	}
	if seen[5].SSID != "Cafe: Open" || seen[5].Security != "" {
		t.Fatalf("escaped name = %#v", seen[5])
	}
	if !seenSSID(seen, "connectedness5GHz") || seenSSID(seen, "") || seenSSID(seen, "Elsewhere") {
		t.Fatal("seenSSID")
	}
	if !seenBSSID(seen, "e8:9f:80:89:74:b2") || seenBSSID(seen, "00:00:00:00:00:00") {
		t.Fatal("seenBSSID")
	}
	current, best := standing(seen, "connectedness")
	if current == nil || current.Signal != 71 || best == nil || best.BSSID != "E8:9F:80:89:6B:3A" {
		t.Fatalf("standing = %#v %#v", current, best)
	}
}

func TestNetworksListEachNameOnce(t *testing.T) {
	got := networksFrom(parseSurvey(` :00\:00\:00\:00\:00\:01:Home:1:20:WPA2
*:00\:00\:00\:00\:00\:02:Home:6:62:WPA2
 :00\:00\:00\:00\:00\:03:Cafe:11:40:--
 :00\:00\:00\:00\:00\:04::11:90:WPA2
 :00\:00\:00\:00\:00\:05:Home:11:75:WPA2
`))
	if len(got) != 2 {
		t.Fatalf("networks = %#v", got)
	}
	// The strongest signal is shown, and the network stays marked connected.
	if got[0].SSID != "Home" || got[0].Signal != 75 || !got[0].Active || got[0].Security != "WPA2" {
		t.Fatalf("home = %#v", got[0])
	}
	if got[1].SSID != "Cafe" || got[1].Security != "" || got[1].Active {
		t.Fatalf("cafe = %#v", got[1])
	}
}

// This is what the Pi prints for its three saved Wi-Fi profiles.
const piProfiles = `connection.id:connectedness
connection.interface-name:wlan0
connection.autoconnect:yes
connection.autoconnect-priority:0
connection.timestamp:1796320235
802-11-wireless.ssid:connectedness
802-11-wireless.mode:infrastructure
802-11-wireless.bssid:E8:9F:80:89:6B:3A
802-11-wireless.hidden:no
802-11-wireless-security.key-mgmt:wpa-psk
ipv4.addresses:

connection.id:livingroom-ap
connection.interface-name:
connection.autoconnect:no
connection.autoconnect-priority:-100
connection.timestamp:1796320221
802-11-wireless.ssid:Living Room Cloud
802-11-wireless.mode:ap
802-11-wireless.bssid:
802-11-wireless.hidden:no
ipv4.addresses:10.0.0.10/24

connection.id:connectedness5GHz
connection.interface-name:wlan0
connection.autoconnect:yes
connection.autoconnect-priority:0
connection.timestamp:0
802-11-wireless.ssid:connectedness5GHz
802-11-wireless.mode:infrastructure
802-11-wireless.bssid:
802-11-wireless.hidden:no
802-11-wireless-security.key-mgmt:wpa-psk
ipv4.addresses:
`

func TestParseProfiles(t *testing.T) {
	profiles := parseProfiles(piProfiles)
	if len(profiles) != 3 {
		t.Fatalf("profiles = %#v", profiles)
	}
	home := profiles[0]
	if home.Name != "connectedness" || home.SSID != "connectedness" || home.BSSID != "E8:9F:80:89:6B:3A" ||
		home.Ifname != "wlan0" || !home.Autoconnect || home.Timestamp != 1796320235 || home.accessPoint() || home.KeyMgmt != "wpa-psk" {
		t.Fatalf("home = %#v", home)
	}
	ap := profileNamed(profiles, defaultAPConnection)
	if ap == nil || !ap.accessPoint() || ap.SSID != "Living Room Cloud" || ap.Address != "10.0.0.10" || ap.Priority != -100 || ap.Autoconnect || ap.KeyMgmt != "" {
		t.Fatalf("access point = %#v", ap)
	}
	saved := joinable(profiles)
	if len(saved) != 2 {
		t.Fatalf("saved = %#v", saved)
	}
	// Both are in range. The one that connected last goes first.
	near := inRange(saved, parseSurvey(piSurvey))
	if len(near) != 2 || near[0].Name != "connectedness" {
		t.Fatalf("near = %#v", near)
	}
	if got := inRange(saved, parseSurvey(" :00\\:00\\:00\\:00\\:00\\:01:Elsewhere:1:50:WPA2\n")); len(got) != 0 {
		t.Fatalf("out of range = %#v", got)
	}
	if clientForSSID(profiles, "Living Room Cloud") != nil || clientForSSID(profiles, "connectedness5GHz") == nil {
		t.Fatal("clientForSSID")
	}
}

func TestSavedNetworksLeaveOutWhatWasSwitchedOff(t *testing.T) {
	profiles := []wifiProfile{
		{Name: "Home", SSID: "Home", Autoconnect: true},
		{Name: "Guest", SSID: "Guest", Autoconnect: false},
		{Name: "Hidden", SSID: "Quiet", Autoconnect: true, Hidden: true, Priority: 5},
		{Name: defaultAPConnection, SSID: "Living Room Cloud", Mode: "ap"},
	}
	saved := joinable(profiles)
	if len(saved) != 2 {
		t.Fatalf("saved = %#v", saved)
	}
	// A hidden network never shows in a scan, so it always counts, and a
	// higher priority goes first.
	near := inRange(saved, []seenAP{{SSID: "Home"}})
	if len(near) != 2 || near[0].Name != "Hidden" || near[1].Name != "Home" {
		t.Fatalf("near = %#v", near)
	}
}

func TestWifiStateOf(t *testing.T) {
	profiles := parseProfiles(piProfiles)
	client := wifiStateOf(parseDeviceLines("wlan0:wifi:connected:connectedness\nlo:loopback:connected (externally):lo\np2p-dev-wlan0:wifi-p2p:disconnected:\neth0:ethernet:unavailable:\n"), profiles)
	if client.Mode != "client" || !client.Connected || client.Network.SSID != "connectedness" || client.Device != "wlan0" || client.AP != nil {
		t.Fatalf("client = %#v", client)
	}
	if client.Profile == nil || client.Profile.SSID != "Living Room Cloud" || client.Profile.Address != "10.0.0.10" || client.Profile.Secured {
		t.Fatalf("profile = %#v", client.Profile)
	}
	// The saved networks are listed without the access point, the one
	// used last first.
	if len(client.Saved) != 2 || client.Saved[0] != "connectedness" || client.Saved[1] != "connectedness5GHz" {
		t.Fatalf("saved = %#v", client.Saved)
	}
	sharing := wifiStateOf(parseDeviceLines("wlan0:wifi:connected:livingroom-ap\n"), profiles)
	if sharing.Mode != "ap" || sharing.Connected || sharing.AP == nil || sharing.AP.SSID != "Living Room Cloud" || sharing.AP.Address != "10.0.0.10" {
		t.Fatalf("sharing = %#v ap=%#v", sharing, sharing.AP)
	}
	// They are still listed while sharing, which is when they are needed.
	if len(sharing.Saved) != 2 {
		t.Fatalf("saved while sharing = %#v", sharing.Saved)
	}
	joining := wifiStateOf(parseDeviceLines("wlan0:wifi:connecting (getting IP configuration):connectedness\n"), profiles)
	if joining.Mode != "down" || joining.Connected {
		t.Fatalf("joining = %#v", joining)
	}
	none := wifiStateOf(parseDeviceLines("eth0:ethernet:connected:Wired connection 1\n"), nil)
	if none.Mode != "down" || none.Profile == nil || none.Profile.SSID != defaultAPSSID {
		t.Fatalf("no radio = %#v", none)
	}
}

func TestCountStations(t *testing.T) {
	dump := "Station e8:9f:80:89:6b:3a (on wlan0)\n\tinactive time:\t0 ms\n\trx bytes:\t639594\nStation 02:00:00:00:00:01 (on wlan0)\n\tinactive time:\t12 ms\n"
	if got := countStations(dump); got != 2 {
		t.Fatalf("stations = %d", got)
	}
	if got := countStations(""); got != 0 {
		t.Fatalf("empty = %d", got)
	}
}

func TestWiredUp(t *testing.T) {
	if wiredUp(parseDeviceLines("wlan0:wifi:connected:Home\neth0:ethernet:unavailable:\n")) {
		t.Fatal("an unplugged cable is not a link")
	}
	if !wiredUp(parseDeviceLines("wlan0:wifi:disconnected:\nusb0:ethernet:connected:Wired connection 2\n")) {
		t.Fatal("a cable link was missed")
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
