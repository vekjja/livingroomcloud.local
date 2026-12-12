package videos

import (
	"fmt"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"

	"livingroom.cloud/server/internal/carry"
)

var (
	yearRe    = regexp.MustCompile(`\b(19|20)\d{2}\b`)
	episodeRe = regexp.MustCompile(`(?i)\bs(\d{1,2})\s*e(\d{1,2})[ab]?(?:\s*e(\d{1,2})[ab]?)?\b`)
	// gluedEpisode is a name written as one word, as "GravityFallsS01E01".
	gluedEpisode   = regexp.MustCompile(`[a-z](S(\d{2})E(\d{2}))\b`)
	animeEpisodeRe = regexp.MustCompile(`(?i)\b(\d{1,2})x(\d{1,3})\b`)
	// bareEpisode is a season and an episode without the "s", as "1e01a".
	bareEpisode   = regexp.MustCompile(`(?i)\b(\d{1,2})e(\d{1,2})[ab]?\b`)
	junkWord      = regexp.MustCompile(`(?i)^(1080p|720p|2160p|480p|576p|4k|uhd|x264|x265|h\.?264|h\.?265|hevc|avc|web|dl|webrip|bluray|blu|ray|bdrip|brrip|dvdrip|hdtv|amzn|nf|hulu|dsnp|atvp|proper|repack|extended|remux|hdr|hdr10|dv|10bit|8bit|aac\d*(?:\.\d)?|ac3|eac3|dts|truehd|atmos|ddp\d*(?:\.\d)?|dd\d*(?:\.\d)?|dc|galaxyrg\d*|tgx|eztvx?|jff|yify|yts|mx|rarbg|ettv|eztv|tigole|cmrg|ntb|flux|rcvr|readnfo|subs|multi|internal)$`)
	languageWord  = regexp.MustCompile(`(?i)^(japanese|english|french|spanish|german|italian|korean|chinese|russian|portuguese|hindi|thai|swedish|danish|norwegian|finnish|dutch|polish|arabic|turkish|czech|hungarian|romanian|ukrainian|mandarin|cantonese|latin|dual|dubbed|subbed)$`)
	channelBit    = regexp.MustCompile(`^[0-9]$`)
	channelLayout = regexp.MustCompile(`^\d\.\d$`)
)

// Specials is the season a show's specials and shorts are in: those that a
// name calls season 0, as "S00E07", and those in a folder of their own, as
// "Specials" or "Shorts". It is a season like the others, so they are listed
// with their show, and it comes after the others. The Movie Database calls
// it season 0.
const Specials = 1000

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
	// What is in square brackets is the group that made the file, or its
	// quality, as "[HorribleSubs]" or "[1080p]".
	base := soften(bracketed.ReplaceAllString(strings.TrimSuffix(name, filepath.Ext(name)), " "))
	if loc := episodeRe.FindStringSubmatchIndex(base); loc != nil {
		return cutEpisode(base, loc, true)
	}
	// 01x27 is the numbering on the Death Note set. A resolution such as
	// 1920x1080 is one token, so the word boundary does not match it.
	if loc := animeEpisodeRe.FindStringSubmatchIndex(base); loc != nil {
		return cutEpisode(base, loc, false)
	}
	if loc := bareEpisode.FindStringSubmatchIndex(base); loc != nil {
		return cutEpisode(base, loc, false)
	}
	if loc := gluedEpisode.FindStringSubmatchIndex(base); loc != nil {
		rel := cutEpisode(base, []int{loc[2], loc[3], loc[4], loc[5], loc[6], loc[7], -1, -1}, false)
		rel.Title = spaced(base[:loc[2]])
		return rel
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
	// Season 0, and episode 0 of a season, as "S03E00", are specials.
	unnumbered := rel.Episode == 0
	if rel.Season == 0 || unnumbered {
		rel.Season, rel.EpisodeTo = Specials, 0
	}
	rel.Title, rel.Year = cleanTitle(base[:loc[0]])
	var episodeYear int
	after := base[loc[1]:]
	if unnumbered {
		// Its title is all that tells it from the others, so the tags that
		// come before it are passed over, as "HDTV" in "S03E00.HDTV.Heart.
		// of.Archness".
		words := strings.Fields(after)
		for len(words) > 0 && junkWord.MatchString(words[0]) && !tagWord.MatchString(words[0]) && !titleWord.MatchString(words[0]) {
			words = words[1:]
		}
		after = strings.Join(words, " ")
	}
	rel.EpisodeTitle, episodeYear = episodeTitle(after)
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
	return titleBefore(fields, junkAt)
}

var (
	// tagWord is a word that only a release's tags have: a resolution, or a
	// codec, also stuck to another word as in "DLx264".
	tagWord = regexp.MustCompile(`(?i)^(\d{3,4}p|4k|uhd)$|x26[45]|h\.?26[45]|hevc|xvid|divx`)
	// titleWord is a tag that is a word of titles too, as "The Web".
	titleWord = regexp.MustCompile(`(?i)^(web|proper|extended|internal|dc|subs)$`)
)

// episodeTitle is cleanTitle for an episode's title, which is more often a
// plain phrase: "The Web" is an episode of Beast Wars. A word such as "Web"
// or "Proper" ends it only where more tags follow, as in "Web DL".
func episodeTitle(text string) (string, int) {
	fields := strings.Fields(text)
	tagsAt := len(fields)
	tag := func(i int) bool {
		return i < len(fields) && (tagWord.MatchString(fields[i]) || junkWord.MatchString(fields[i]) || channelLayout.MatchString(fields[i]))
	}
	for i, word := range fields {
		if tagWord.MatchString(word) || junkWord.MatchString(word) && (!titleWord.MatchString(word) || tag(i+1)) {
			tagsAt = i
			break
		}
	}
	return titleBefore(fields, tagsAt)
}

// titleBefore is the title in the words before junkAt, where the tags
// begin, and the year at the end of it.
func titleBefore(fields []string, junkAt int) (string, int) {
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
		return carry.Name(name + " - " + rel.EpisodeTitle)
	}
	if rel.Season > 0 {
		return carry.Name(name + " " + episodeLabel(rel))
	}
	return carry.Name(name)
}

// nameFor is the file name a video gets when it is renamed, without its
// extension. In the owner's own folders an episode keeps its number in its
// name, as "Seinfeld (1989) - S01E02 - The Stakeout", so that it is read as
// that episode again by its name alone.
func (l *Library) nameFor(full string, rel release) string {
	if rel.Season <= 0 || rel.Season == Specials && rel.Episode <= 0 || !l.inFolders(full) {
		return libraryName(rel)
	}
	name := libraryName(release{Title: rel.Title, Year: rel.Year}) + " - " + episodeLabel(rel)
	if rel.EpisodeTitle != "" {
		name += " - " + rel.EpisodeTitle
	}
	return carry.Name(name)
}

func episodeLabel(rel release) string {
	if rel.Season == Specials {
		if rel.Episode <= 0 {
			return "S00"
		}
		rel.Season = 0
	}
	if rel.EpisodeTo > rel.Episode {
		return fmt.Sprintf("S%02dE%02d-E%02d", rel.Season, rel.Episode, rel.EpisodeTo)
	}
	return fmt.Sprintf("S%02dE%02d", rel.Season, rel.Episode)
}

func folderName(component string) string {
	rel := parseRelease(component)
	if rel.Title == "" {
		return carry.Name(strings.NewReplacer(".", " ", "_", " ").Replace(component))
	}
	if rel.Year > 0 && rel.Season == 0 {
		return carry.Name(fmt.Sprintf("%s (%d)", rel.Title, rel.Year))
	}
	if rel.EpisodeTitle != "" {
		return carry.Name(rel.Title + " - " + rel.EpisodeTitle)
	}
	return carry.Name(rel.Title)
}

// isSample reports a sample of a video, which a download often brings:
// "sample.mkv", "sample-film.mkv" or "Sample 1.mkv".
func isSample(name string) bool {
	base := strings.ToLower(strings.TrimSuffix(name, filepath.Ext(name)))
	return base == "sample" || strings.HasPrefix(base, "sample-") || strings.HasPrefix(base, "sample.") || numberedSample.MatchString(base)
}

var numberedSample = regexp.MustCompile(`^sample[ _]?\d{1,2}$`)
