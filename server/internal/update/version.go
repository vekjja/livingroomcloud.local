// Package update finds new releases, installs them over the running server,
// and reports on operating system package upgrades.
package update

import (
	"strconv"
	"strings"
)

// Version is a semantic version. Build metadata, the part after "+", is
// dropped because it does not take part in ordering.
type Version struct {
	Major, Minor, Patch int
	Pre                 []string
}

// Parse reads "1.2.3", "v1.2.3", "1.2.3-rc.1", or "1.2.3+4.gabc123".
func Parse(s string) (Version, bool) {
	s = strings.TrimPrefix(strings.TrimSpace(s), "v")
	if i := strings.IndexByte(s, '+'); i >= 0 {
		s = s[:i]
	}
	core, pre, hasPre := strings.Cut(s, "-")
	parts := strings.Split(core, ".")
	if len(parts) != 3 {
		return Version{}, false
	}
	var nums [3]int
	for i, part := range parts {
		if part == "" || strings.Trim(part, "0123456789") != "" {
			return Version{}, false
		}
		n, err := strconv.Atoi(part)
		if err != nil {
			return Version{}, false
		}
		nums[i] = n
	}
	v := Version{Major: nums[0], Minor: nums[1], Patch: nums[2]}
	if hasPre {
		if pre == "" {
			return Version{}, false
		}
		v.Pre = strings.Split(pre, ".")
	}
	return v, true
}

// Compare is negative when v is older than o, positive when it is newer.
func (v Version) Compare(o Version) int {
	for _, pair := range [][2]int{{v.Major, o.Major}, {v.Minor, o.Minor}, {v.Patch, o.Patch}} {
		if pair[0] != pair[1] {
			return sign(pair[0] - pair[1])
		}
	}
	// A release is newer than its own pre-releases.
	if len(v.Pre) == 0 || len(o.Pre) == 0 {
		return sign(len(o.Pre) - len(v.Pre))
	}
	for i := 0; i < len(v.Pre) && i < len(o.Pre); i++ {
		if c := comparePre(v.Pre[i], o.Pre[i]); c != 0 {
			return c
		}
	}
	return sign(len(v.Pre) - len(o.Pre))
}

// comparePre orders one pre-release field. Numbers sort by value and come
// before words, so rc.2 is older than rc.10.
func comparePre(a, b string) int {
	an, aErr := strconv.Atoi(a)
	bn, bErr := strconv.Atoi(b)
	switch {
	case aErr == nil && bErr == nil:
		return sign(an - bn)
	case aErr == nil:
		return -1
	case bErr == nil:
		return 1
	default:
		return strings.Compare(a, b)
	}
}

func sign(n int) int {
	switch {
	case n < 0:
		return -1
	case n > 0:
		return 1
	default:
		return 0
	}
}

// Newer reports whether candidate is a later version than current.
// A version that cannot be read, such as a development build, is never
// replaced automatically.
func Newer(candidate, current string) bool {
	c, ok := Parse(candidate)
	if !ok {
		return false
	}
	cur, ok := Parse(current)
	if !ok {
		return false
	}
	return c.Compare(cur) > 0
}
