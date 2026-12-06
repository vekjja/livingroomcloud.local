package videos

import (
	"fmt"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
)

var (
	yearRe         = regexp.MustCompile(`\b(19|20)\d{2}\b`)
	episodeRe      = regexp.MustCompile(`(?i)\bs(\d{1,2})\s*e(\d{1,2})(?:\s*e(\d{1,2}))?\b`)
	animeEpisodeRe = regexp.MustCompile(`(?i)\b(\d{1,2})x(\d{1,3})\b`)
	junkWord       = regexp.MustCompile(`(?i)^(1080p|720p|2160p|480p|576p|4k|uhd|x264|x265|h\.?264|h\.?265|hevc|avc|web|dl|webrip|bluray|blu|ray|bdrip|brrip|dvdrip|hdtv|amzn|nf|hulu|dsnp|atvp|proper|repack|extended|remux|hdr|hdr10|dv|10bit|8bit|aac\d*(?:\.\d)?|ac3|eac3|dts|truehd|atmos|ddp\d*(?:\.\d)?|dd\d*(?:\.\d)?|dc|galaxyrg\d*|tgx|eztvx?|jff|yify|yts|mx|rarbg|ettv|eztv|tigole|cmrg|ntb|flux|rcvr|readnfo|subs|multi|internal)$`)
	languageWord   = regexp.MustCompile(`(?i)^(japanese|english|french|spanish|german|italian|korean|chinese|russian|portuguese|hindi|thai|swedish|danish|norwegian|finnish|dutch|polish|arabic|turkish|czech|hungarian|romanian|ukrainian|mandarin|cantonese|latin|dual|dubbed|subbed)$`)
	channelBit     = regexp.MustCompile(`^[0-9]$`)
	channelLayout  = regexp.MustCompile(`^\d\.\d$`)
)

// release is the useful part of a torrent file or folder name.
type release struct {
	Title        string
	EpisodeTitle string
	Year         int
	Season       int
	Episode      int
	EpisodeTo    int
}

func parseRelease(name string) release {
	base := soften(strings.TrimSuffix(name, filepath.Ext(name)))
	if loc := episodeRe.FindStringSubmatchIndex(base); loc != nil {
		return cutEpisode(base, loc, true)
	}
	// 01x27 is the numbering on the Death Note set. A resolution such as
	// 1920x1080 is one token, so the word boundary does not match it.
	if loc := animeEpisodeRe.FindStringSubmatchIndex(base); loc != nil {
		return cutEpisode(base, loc, false)
	}
	title, year := cleanTitle(base)
	return release{Title: title, Year: year}
}

func cutEpisode(base string, loc []int, withTo bool) release {
	var rel release
	rel.Season, _ = strconv.Atoi(base[loc[2]:loc[3]])
	rel.Episode, _ = strconv.Atoi(base[loc[4]:loc[5]])
	if withTo && loc[6] >= 0 {
		rel.EpisodeTo, _ = strconv.Atoi(base[loc[6]:loc[7]])
	}
	rel.Title, rel.Year = cleanTitle(base[:loc[0]])
	var episodeYear int
	rel.EpisodeTitle, episodeYear = cleanTitle(base[loc[1]:])
	if rel.Year == 0 {
		rel.Year = episodeYear
	}
	return rel
}

// soften turns separators into spaces. A dot between short numbers stays, so
// the episode title "1.28" and a "5.1" channel layout survive, while
// "1999.1080p" still splits into a year and a quality tag.
func soften(name string) string {
	var b strings.Builder
	b.Grow(len(name))
	for i := 0; i < len(name); i++ {
		c := name[i]
		switch c {
		case '.', '_', '-', '(', ')', '[', ']', '{', '}':
			if c == '.' && decimalDot(name, i) {
				b.WriteByte('.')
				continue
			}
			b.WriteByte(' ')
		default:
			b.WriteByte(c)
		}
	}
	return b.String()
}

func decimalDot(name string, i int) bool {
	if i == 0 || i+1 >= len(name) || !isDigit(name[i-1]) || !isDigit(name[i+1]) {
		return false
	}
	return digitRun(name, i-1, -1) <= 2 && digitRun(name, i+1, 1) <= 2
}

func digitRun(name string, start, step int) int {
	n := 0
	for j := start; j >= 0 && j < len(name) && isDigit(name[j]); j += step {
		n++
		if n > 2 {
			return n
		}
	}
	return n
}

func isDigit(c byte) bool {
	return c >= '0' && c <= '9'
}

// cleanTitle keeps the name and drops the release description.
// The title ends at the release year. Quality tags, languages, and the
// group name after that year are not part of the title, so a file named
// "Ponyo (2008) (1080p BluRay x265 Garshasp)" is "Ponyo", not "Ponyo Garshasp".
// A year with more title words after it stays in the name, as in Blade Runner 2049.
func cleanTitle(base string) (string, int) {
	fields := strings.Fields(base)
	junkAt := len(fields)
	for i, word := range fields {
		if junkWord.MatchString(word) {
			junkAt = i
			break
		}
	}
	end := junkAt
	year := 0
	for i := junkAt - 1; i >= 0; i-- {
		y, ok := exactYear(fields[i])
		if !ok || !releaseTail(fields[i+1:junkAt]) {
			continue
		}
		year = y
		end = i
		break
	}
	var words []string
	for _, word := range fields[:end] {
		if strings.EqualFold(word, "sample") {
			continue
		}
		words = append(words, word)
	}
	return strings.Join(words, " "), year
}

func exactYear(word string) (int, bool) {
	if len(word) != 4 || !yearRe.MatchString(word) {
		return 0, false
	}
	year, err := strconv.Atoi(word)
	if err != nil {
		return 0, false
	}
	return year, true
}

// releaseTail reports that the words between a year and the quality tags are
// only more release description, not the rest of the title.
func releaseTail(fields []string) bool {
	for _, word := range fields {
		if _, ok := exactYear(word); ok || junkWord.MatchString(word) || languageWord.MatchString(word) || channelBit.MatchString(word) || channelLayout.MatchString(word) {
			continue
		}
		return false
	}
	return true
}

// libraryName is the file name a browser library shows, without an extension.
func libraryName(rel release) string {
	name := rel.Title
	if name == "" {
		name = "video"
	}
	if rel.Year > 0 {
		name = fmt.Sprintf("%s (%d)", name, rel.Year)
	}
	if rel.EpisodeTitle != "" {
		return portableName(name + " - " + rel.EpisodeTitle)
	}
	if rel.Season > 0 {
		return portableName(name + " " + episodeLabel(rel))
	}
	return portableName(name)
}

// portableName is name as every drive will take it. A USB drive is usually
// exFAT or NTFS, and those refuse a file whose name holds any of
// \ / : * ? " < > | or ends in a dot or a space. Titles do: "Lion 2: The
// Movie", "What If...?". A colon becomes a dash, the way it is read aloud,
// and the rest are dropped.
func portableName(name string) string {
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

func episodeLabel(rel release) string {
	if rel.EpisodeTo > rel.Episode {
		return fmt.Sprintf("S%02dE%02d-E%02d", rel.Season, rel.Episode, rel.EpisodeTo)
	}
	return fmt.Sprintf("S%02dE%02d", rel.Season, rel.Episode)
}

func folderName(component string) string {
	rel := parseRelease(component)
	if rel.Title == "" {
		return portableName(strings.NewReplacer(".", " ", "_", " ").Replace(component))
	}
	if rel.Year > 0 && rel.Season == 0 {
		return portableName(fmt.Sprintf("%s (%d)", rel.Title, rel.Year))
	}
	if rel.EpisodeTitle != "" {
		return portableName(rel.Title + " - " + rel.EpisodeTitle)
	}
	return portableName(rel.Title)
}

func isSample(name string) bool {
	base := strings.ToLower(strings.TrimSuffix(name, filepath.Ext(name)))
	return base == "sample" || strings.HasPrefix(base, "sample-") || strings.HasPrefix(base, "sample.")
}
