package system

import (
	"strings"

	"golang.org/x/text/unicode/norm"
)

// DefaultNetName is the network name of a device whose name has no letters or
// digits to make one from.
const DefaultNetName = "livingroom"

// NetName is the name a device goes by on the network, made from the name it
// was given: "Someone's New Cloud" is someonesnewcloud. Letters and digits are
// kept, accents come off them, and spaces and everything else are left out.
// A hyphen that was typed stays. It is at most 63 long, so that it can be the
// machine's host name, its name at home as someonesnewcloud.local, and its
// address under livingroom.cloud. The dashboard makes it the same way, in
// DeviceName.js.
func NetName(name string) string {
	var b strings.Builder
	hyphen := false
	for _, r := range norm.NFKD.String(strings.ToLower(name)) {
		switch {
		case r >= 'a' && r <= 'z' || r >= '0' && r <= '9':
			if hyphen && b.Len() > 0 {
				b.WriteByte('-')
			}
			hyphen = false
			b.WriteRune(r)
		case r == '-':
			// One at a time, and never at either end.
			hyphen = true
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
