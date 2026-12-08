package carry

import (
	"path/filepath"
	"strings"
)

// Name is name as every drive will take it. A USB drive is usually
// exFAT or NTFS, and those refuse a file whose name holds any of
// \ / : * ? " < > | or ends in a dot or a space. Titles do: "Lion 2: The
// Movie", "What If...?". A colon becomes a dash, the way it is read aloud,
// and the rest are dropped.
func Name(name string) string {
	name = strings.ReplaceAll(name, ": ", " - ")
	var b strings.Builder
	b.Grow(len(name))
	for _, r := range name {
		switch {
		case r == ':' || r == '/' || r == '\\' || r == '|':
			b.WriteByte('-')
		case r == '"':
			b.WriteByte('\'')
		case r == '*' || r == '?' || r == '<' || r == '>' || r < 0x20 || r == 0x7f:
		default:
			b.WriteRune(r)
		}
	}
	name = strings.Join(strings.Fields(b.String()), " ")
	name = strings.TrimRight(name, ". ")
	if name == "" {
		return "video"
	}
	return name
}

// Path is a path below a folder as every drive will take it. Names
// that any drive takes stay exactly as they are.
func Path(rel string) string {
	parts := strings.Split(filepath.ToSlash(rel), "/")
	for i, part := range parts {
		if !strings.ContainsAny(part, `\:*?"<>|`) && strings.TrimRight(part, ". ") == part {
			continue
		}
		ext := ""
		if i == len(parts)-1 {
			ext = filepath.Ext(part)
		}
		parts[i] = Name(strings.TrimSuffix(part, ext)) + ext
	}
	return filepath.FromSlash(strings.Join(parts, "/"))
}
