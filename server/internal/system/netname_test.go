package system

import (
	"strings"
	"testing"
)

// The dashboard makes network names the same way. Its copy of these is in
// DeviceName.js: keep the two in step.
func TestNetName(t *testing.T) {
	for name, want := range map[string]string{
		"Someone's New Cloud":        "someones-new-cloud",
		"Living Room":                "living-room",
		"  Kevin’s   Den!! ":         "kevins-den",
		"Café Olé":                   "cafe-ole",
		"Room 101":                   "room-101",
		"A-B_C.D":                    "a-b-c-d",
		"🎬🍿":                         "living-room",
		"---":                        "living-room",
		strings.Repeat("a", 70):      strings.Repeat("a", 63),
		strings.Repeat("ab ", 30):    strings.TrimSuffix(strings.Repeat("ab-", 21), "-"),
		"abcdefghijklmnopqrstuvwxyz": "abcdefghijklmnopqrstuvwxyz-cloud",
	} {
		if got := NetName(name); got != want {
			t.Errorf("NetName(%q) = %q, want %q", name, got, want)
		}
	}
}
