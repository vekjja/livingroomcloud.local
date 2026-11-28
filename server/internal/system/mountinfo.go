package system

import "strings"

// parseMountInfo reads one /proc/self/mountinfo line.
// The device id, mount point, and source are returned. Filesystem type is ignored.
func parseMountInfo(line string) (id, point, source string, ok bool) {
	line = strings.TrimSpace(line)
	if line == "" {
		return "", "", "", false
	}
	sep := strings.Index(line, " - ")
	if sep < 0 {
		return "", "", "", false
	}
	left := strings.Fields(line[:sep])
	right := strings.Fields(line[sep+3:])
	if len(left) < 5 || len(right) < 2 {
		return "", "", "", false
	}
	return left[2], unescapeMount(left[4]), unescapeMount(right[1]), true
}

func unescapeMount(s string) string {
	return strings.NewReplacer(`\040`, " ", `\011`, "\t", `\012`, "\n", `\134`, `\`).Replace(s)
}
