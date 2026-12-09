package system

import (
	"strings"
	"unicode"

	"golang.org/x/text/unicode/norm"
)

// DefaultNetName is the network name of a device whose name has no letters or
// digits to make one from.
const DefaultNetName = "living-room"

// NetName is the name a device goes by on the network, made from the name it
// was given: "Someone's New Cloud" is someones-new-cloud. It is lower-case
// letters, digits and hyphens, at most 63, so that it can be the machine's host
// name, its name at home as someones-new-cloud.local, and its address under
// livingroom.cloud. The dashboard makes it the same way, in DeviceName.js.
func NetName(name string) string {
	var b strings.Builder
	gap := false
	for _, r := range norm.NFKD.String(strings.ToLower(name)) {
		switch {
		case unicode.Is(unicode.Mn, r):
			// The accent of a letter that had one: é is e.
		case r == '\'' || r == '’' || r == 'ʼ' || r == '`':
			// "Someone's" is one word.
		case r >= 'a' && r <= 'z' || r >= '0' && r <= '9':
			if gap && b.Len() > 0 {
				b.WriteByte('-')
			}
			gap = false
			b.WriteRune(r)
		default:
			gap = true
		}
	}
	out := b.String()
	if len(out) > 63 {
		out = strings.TrimRight(out[:63], "-")
	}
	if out == "" {
		return DefaultNetName
	}
	// A name shaped like a device's id could not be told apart from one in
	// an address under livingroom.cloud.
	if len(out) == 26 && strings.Trim(out, "abcdefghijklmnopqrstuvwxyz234567") == "" {
		out += "-cloud"
	}
	return out
}
