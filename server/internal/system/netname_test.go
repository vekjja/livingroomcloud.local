package system

import (
	"strings"
	"testing"
)

// The dashboard makes network names the same way. Its copy of these is in
// DeviceName.js: keep the two in step.
func TestNetName(t *testing.T) {
	for name, want := range map[string]string{
		"Someone's New Cloud":        "someonesnewcloud",
		"Living Room":                "livingroom",
		"KevCloud":                   "kevcloud",
		"  Kevin’s   Den!! ":         "kevinsden",
		"Café Olé":                   "cafeole",
		"Room 101":                   "room101",
		"A-B_C.D":                    "a-bcd",
		"Den - 2":                    "den-2",
		"-Den--Room-":                "den-room",
		"🎬🍿":                         "livingroom",
		"---":                        "livingroom",
		strings.Repeat("a", 70):      strings.Repeat("a", 63),
		strings.Repeat("ab-", 30):    strings.Repeat("ab-", 21)[:62],
		"abcdefghijklmnopqrstuvwxyz": "abcdefghijklmnopqrstuvwxyz-cloud",
	} {
		if got := NetName(name); got != want {
			t.Errorf("NetName(%q) = %q, want %q", name, got, want)
		}
	}
}
