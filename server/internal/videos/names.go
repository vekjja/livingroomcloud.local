package videos

import (
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"livingroom.cloud/server/internal/carry"
)

var (
	yearRe    = regexp.MustCompile(`\b(19|20)\d{2}\b`)
	episodeRe = regexp.MustCompile(`(?i)\bs(\d{1,2})\s*e(\d{1,2})[ab]?(?:\s*e(\d{1,2})[ab]?)?\b`)
	// gluedEpisode is a name written as one word, as "GravityFallsS01E01".
	gluedEpisode   = regexp.MustCompile(`[a-z](S(\d{2})E(\d{2}))\b`)
	animeEpisodeRe = regexp.MustCompile(`(?i)\b(\d{1,2})x(\d{1,3})\b`)
	junkWord       = regexp.MustCompile(`(?i)^(1080p|720p|2160p|480p|576p|4k|uhd|x264|x265|h\.?264|h\.?265|hevc|avc|web|dl|webrip|bluray|blu|ray|bdrip|brrip|dvdrip|hdtv|amzn|nf|hulu|dsnp|atvp|proper|repack|extended|remux|hdr|hdr10|dv|10bit|8bit|aac\d*(?:\.\d)?|ac3|eac3|dts|truehd|atmos|ddp\d*(?:\.\d)?|dd\d*(?:\.\d)?|dc|galaxyrg\d*|tgx|eztvx?|jff|yify|yts|mx|rarbg|ettv|eztv|tigole|cmrg|ntb|flux|rcvr|readnfo|subs|multi|internal)$`)
	languageWord   = regexp.MustCompile(`(?i)^(japanese|english|french|spanish|german|italian|korean|chinese|russian|portuguese|hindi|thai|swedish|danish|norwegian|finnish|dutch|polish|arabic|turkish|czech|hungarian|romanian|ukrainian|mandarin|cantonese|latin|dual|dubbed|subbed)$`)
	channelBit     = regexp.MustCompile(`^[0-9]$`)
	channelLayout  = regexp.MustCompile(`^\d\.\d$`)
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

var (
	// seasonWord finds the season in a folder's name, as in "Season 1",
	// "Series 2" or "Seinfeld.S01.1080p".
	seasonWord = regexp.MustCompile(`(?i)\b(?:season|series)\s*(\d{1,2})\b|\bs(\d{1,2})\b`)
	// episodeAlone is a file named by its episode alone, such as
	// "01 - Pilot", "E01" or "Episode 1", once soften has had it.
	episodeAlone = regexp.MustCompile(`(?i)^(?:e|ep|episode)?\s*(\d{1,3})(?:\s+(.*))?$`)
)

// seasonFolder reads the folder dir as one that holds a season of a show.
// "Season 1", "S01" and "Specials" say only which season it is, and the show
// is the folder they are in, as in "Seinfeld/Season 1". "Seinfeld Season 1"
// and "Seinfeld.S01.1080p.BluRay" say both. ok is false for any other folder.
// Specials are season 0, which the library has no place for, so only the
// show is known from them.
func seasonFolder(dir string) (show release, season int, ok bool) {
	soft := soften(bracketed.ReplaceAllString(filepath.Base(dir), " "))
	if strings.EqualFold(strings.TrimSpace(soft), "specials") {
		ok = true
	} else if loc := seasonWord.FindStringSubmatchIndex(soft); loc != nil {
		// One of the two ways of writing it matched, and has the number.
		at := 2
		if loc[at] < 0 {
			at = 4
		}
		season, _ = strconv.Atoi(soft[loc[at]:loc[at+1]])
		show.Title, show.Year = cleanTitle(soft[:loc[0]])
		ok = true
	}
	if !ok {
		return release{}, 0, false
	}
	if show.Title == "" {
		show = folderRelease(filepath.Dir(dir))
	}
	return show, season, true
}

// folderRelease is the show or film a folder is named for, as
// "Seinfeld (1989)", "[Group] Trigun (1998)" or "TheOffice".
func folderRelease(dir string) release {
	rel := parseRelease(spaced(strings.TrimSpace(bracketed.ReplaceAllString(filepath.Base(dir), " "))))
	return release{Title: rel.Title, Year: rel.Year}
}

var (
	// bracketed is what is in square or curly brackets, which is the group
	// that made a file, its quality, or such.
	bracketed = regexp.MustCompile(`\[[^\]]*\]|\{[^}]*\}`)
	// episodeNumber is an episode's number, with "a" or "b" for half of one.
	episodeNumber = regexp.MustCompile(`^(\d{1,3})[ab]?$`)
	// markedEpisode is an episode's number with a mark, as "E17".
	markedEpisode = regexp.MustCompile(`^e(\d{1,3})$`)
	camelBreak    = regexp.MustCompile(`([a-z])([A-Z])`)
)

// spaced puts spaces into a name written as one word: "TheOffice" is "The
// Office". A name with spaces or dots in it already is as it is.
func spaced(name string) string {
	if strings.ContainsAny(name, " ._-") {
		return name
	}
	return camelBreak.ReplaceAllString(name, "$1 $2")
}

// nameWords is a name in lower-case words, without what is in brackets, for
// telling whether a file starts with a show's name.
func nameWords(name string) []string {
	return strings.Fields(strings.ToLower(soften(bracketed.ReplaceAllString(name, " "))))
}

// numberedEpisode reads a file named for its show and a number, as cartoons
// and anime often are: "Death Note/Death Note - 01 - Rebirth.avi", "Trigun/[Group]
// Trigun - 001 - Peace Maker.mkv", "Beast Wars/Season 1/Beast Wars - 101 - The
// Web.avi" (season 1, episode 1), or "Berserk/Berserk ep 01.mkv". A number is
// taken for an episode only when a folder above names the show and the file
// starts with that name, so "Toy Story/Toy Story 3.mkv" stays a film. A number
// of one figure also needs a season's folder or a mark such as "ep", and a
// name with a year in it a season's folder, so "Star Wars Episode 4 (1977)"
// stays a film too.
func numberedEpisode(full string) (release, bool) {
	stem := strings.TrimSuffix(filepath.Base(full), filepath.Ext(full))
	words := nameWords(stem)
	original := strings.Fields(soften(bracketed.ReplaceAllString(stem, " ")))
	if len(words) == 0 || len(words) != len(original) {
		return release{}, false
	}
	dir := filepath.Dir(full)
	seasonShow, season, inSeason := seasonFolder(dir)
	dated := parseRelease(stem).Year > 0
	// The shows the folders name, nearest first.
	var shows []release
	if inSeason && seasonShow.Title != "" {
		shows = append(shows, seasonShow)
	}
	for i, d := 0, dir; i < 3 && d != filepath.Dir(d); i, d = i+1, filepath.Dir(d) {
		if _, _, isSeason := seasonFolder(d); !isSeason {
			if show := folderRelease(d); show.Title != "" {
				shows = append(shows, show)
			}
		}
	}
	// at reads the episode that starts at words[i], if one does.
	at := func(i int, show release, sure bool) (release, bool) {
		marked := false
		if i < len(words) && (words[i] == "ep" || words[i] == "episode" || words[i] == "e") {
			marked, i = true, i+1
		}
		if i >= len(words) {
			return release{}, false
		}
		digits := ""
		if m := episodeNumber.FindStringSubmatch(words[i]); m != nil {
			digits = m[1]
		} else if m := markedEpisode.FindStringSubmatch(words[i]); m != nil {
			digits, marked = m[1], true
		}
		if digits == "" || dated && !inSeason || !sure && !marked && !inSeason && len(digits) < 2 {
			return release{}, false
		}
		s, episode, ok := seasonAndEpisode(digits, season)
		if !ok {
			return release{}, false
		}
		title, _ := episodeTitle(strings.Join(original[i+1:], " "))
		return release{Title: show.Title, Year: show.Year, Season: s, Episode: episode, EpisodeTitle: title}, true
	}
	// The number comes after the show's name, or after the start of it, as
	// in "Spiderman TAS/Season 2/Spiderman - 201 - Neogenic Nightmare.avi".
	// A folder whose whole name starts the file wins over a nearer one that
	// only starts with what the file says, as "Little Witch Academia" over
	// "Little Witch Academia (01-25) (Batch)".
	first := slices.IndexFunc(words, func(word string) bool { return episodeNumber.MatchString(word) })
	for _, whole := range []bool{true, false} {
		for _, show := range shows {
			named := nameWords(show.Title)
			switch {
			case len(named) == 0:
			case whole && len(words) > len(named) && slices.Equal(words[:len(named)], named):
				if rel, ok := at(len(named), show, false); ok {
					return rel, true
				}
			case !whole && first > 0 && first < len(named) && slices.Equal(named[:first], words[:first]):
				if rel, ok := at(first, show, false); ok {
					return rel, true
				}
			}
		}
	}
	// A marked number after a name no folder has, as "Berkserk ep 01" in
	// "Berserk", or one alone, as "E17 Autobot Spike" in "Transformers".
	// The show is the nearest folder that names one.
	if len(shows) > 0 {
		for i, word := range words {
			if word == "ep" || word == "episode" || i == 0 && markedEpisode.MatchString(word) {
				if rel, ok := at(i, shows[0], true); ok {
					return rel, true
				}
			}
		}
	}
	return release{}, false
}

// seasonAndEpisode reads an episode's number. Three figures that do not start
// with 0 are the season and the episode, as 101 for the first of season 1,
// unless the season's folder says another season: then they are the episode
// alone, as anime counts them. So are one or two figures, or three that start
// with 0. Their season is the folder's, or 1.
func seasonAndEpisode(digits string, folderSeason int) (season, episode int, ok bool) {
	n, _ := strconv.Atoi(digits)
	if len(digits) == 3 && digits[0] != '0' && n%100 > 0 && (folderSeason == 0 || folderSeason == int(digits[0]-'0')) {
		return int(digits[0] - '0'), n % 100, true
	}
	if n == 0 {
		return Specials, 0, true
	}
	if folderSeason == 0 {
		folderSeason = 1
	}
	return folderSeason, n, true
}

// episodeOnly reads a file named by its episode alone, such as "01 - Pilot.mkv",
// "E01.mkv" or "Episode 1.mkv". It answers the episode, and its title when the
// name has one.
func episodeOnly(name string) (episode int, title string, ok bool) {
	base := strings.TrimSpace(soften(strings.TrimSuffix(name, filepath.Ext(name))))
	if strings.EqualFold(base, "pilot") {
		return 1, "Pilot", true
	}
	m := episodeAlone.FindStringSubmatch(base)
	if m == nil {
		return 0, "", false
	}
	if episode, _ = strconv.Atoi(m[1]); episode == 0 {
		return 0, "", false
	}
	title, _ = episodeTitle(m[2])
	return episode, title, true
}

var (
	// specialWords say that a folder holds a show's specials or shorts.
	specialWords = map[string]bool{
		"special": true, "specials": true, "short": true, "shorts": true, "webisode": true, "webisodes": true,
		"minisode": true, "minisodes": true, "ova": true, "ovas": true, "oad": true, "oads": true,
	}
	// collectionWords are what a folder of many shows or films is called. A
	// folder of shorts in one is no show's.
	collectionWords = map[string]bool{
		"movies": true, "films": true, "videos": true, "series": true, "shows": true, "tv": true,
		"media": true, "cartoons": true, "anime": true, "kids": true,
	}
	seasonMark  = regexp.MustCompile(`^s\d{1,2}$`)
	allNumbers  = regexp.MustCompile(`^\d+$`)
	shortInName = regexp.MustCompile(`(?i)\(\s*short\s*\)`)
	// numberedSpecial is a special named by its number, as "01 - The
	// Christmas Special" or "E01".
	numberedSpecial = regexp.MustCompile(`(?i)^\s*((e|ep|episode)[\s.]*\d{1,3}\b|\d{1,3}\s*-)`)
)

// specialsFolder reports whether a folder holds a show's specials or shorts
// and is named for nothing else: "Specials", "Shorts", "Season 6 Shorts",
// "Specials (1995-2014)" or "Season 0". "Pixar Shorts" is named for
// something of its own.
func specialsFolder(name string) bool {
	words := nameWords(name)
	special, zero := false, false
	for _, word := range words {
		switch {
		case specialWords[word]:
			special = true
		case word == "season" || seasonMark.MatchString(word) || allNumbers.MatchString(word):
			if strings.Trim(word, "s0") == "" {
				zero = true
			}
		default:
			return false
		}
	}
	return special || zero && len(words) > 0
}

// specialOf reads a video in a show's folder of specials or shorts, as
// "Regular Show/Shorts/Season 6 Shorts/Fun Run (Short).mp4", or in a folder in
// one, as "Regular Show/Shorts/College Shorts (2005-06)/2 In The AM PM.mkv".
// The show is the folder above it. The special is called as the file is,
// without "(Short)".
func specialOf(full string) (release, bool) {
	dir := filepath.Dir(full)
	seen := false
	for level := 0; dir != filepath.Dir(dir); level++ {
		if specialsFolder(filepath.Base(dir)) {
			seen = true
		} else if seen {
			break
		} else if level >= 1 {
			return release{}, false
		}
		dir = filepath.Dir(dir)
	}
	show := folderRelease(dir)
	if !seen || show.Title == "" || collectionWords[strings.ToLower(show.Title)] {
		return release{}, false
	}
	name := filepath.Base(full)
	stem := shortInName.ReplaceAllString(strings.TrimSuffix(name, filepath.Ext(name)), " ")
	rel := release{Title: show.Title, Year: show.Year, Season: Specials}
	// A number at the start is its number only when a dash or a mark says
	// so: "2 In The AM PM" is a short's whole name.
	if episode, title, ok := episodeOnly(stem + filepath.Ext(name)); ok && numberedSpecial.MatchString(stem) {
		rel.Episode, rel.EpisodeTitle = episode, title
		return rel, true
	}
	rel.EpisodeTitle = withoutShow(stem, show.Title)
	return rel, true
}

// withoutShow is a special's title from its file's name: without the show's
// name in front of it, unless that is all of it. "Regular Show - Fun Run" is
// called "Fun Run", and "Regular Show (Short)" is called "Regular Show".
func withoutShow(stem, show string) string {
	words := strings.Fields(soften(bracketed.ReplaceAllString(shortInName.ReplaceAllString(stem, " "), " ")))
	if named := nameWords(show); len(words) > len(named) && slices.Equal(nameWords(strings.Join(words[:len(named)], " ")), named) {
		words = words[len(named):]
	}
	title, _ := episodeTitle(strings.Join(words, " "))
	return title
}

// seasonSpecial reads a file that names its show and a season but no
// episode, as "The IT Crowd S05 The Internet Is Coming.mp4". It is one of the
// show's specials.
func seasonSpecial(full string) (release, bool) {
	stem := strings.TrimSuffix(filepath.Base(full), filepath.Ext(full))
	soft := soften(bracketed.ReplaceAllString(stem, " "))
	loc := seasonWord.FindStringIndex(soft)
	if loc == nil {
		return release{}, false
	}
	title, year := cleanTitle(soft[:loc[0]])
	if title == "" {
		return release{}, false
	}
	special, _ := episodeTitle(soft[loc[1]:])
	return release{Title: title, Year: year, Season: Specials, EpisodeTitle: special}, true
}

// besideShows remembers which show the episodes in a folder are of. A video
// is read by its name often, also while the library is locked, so the folder
// is read again only after besideFor, or once it is forgotten: when the
// owner's folders are looked through, or something changed in Files.
var besideShows = struct {
	sync.Mutex
	known map[string]besideShow
}{known: map[string]besideShow{}}

const besideFor = 10 * time.Minute

type besideShow struct {
	at   time.Time
	show release
	ok   bool
}

// forgetBeside has the folders read again.
func forgetBeside() {
	besideShows.Lock()
	besideShows.known = map[string]besideShow{}
	besideShows.Unlock()
}

// amongEpisodes reads a video that is not an episode by its name, in a folder
// of a show's episodes that is the show's own or one of its seasons': as
// "Archer/Archer Season 6/Archer Conan 2015 01 20 Sterling Archer.m4v",
// "Beast Wars/season 3/Beast Wars - SF1 - Deleted Scene.avi" or "Eureeka's
// Castle/Eureeka's Castle.avi". It is one of that show's specials. A folder of
// episodes of more than one show, as a folder of downloads is, says nothing.
func amongEpisodes(full string) (release, bool) {
	show, ok := episodesIn(filepath.Dir(full))
	if !ok {
		return release{}, false
	}
	stem := strings.TrimSuffix(filepath.Base(full), filepath.Ext(full))
	return release{Title: show.Title, Year: show.Year, Season: Specials, EpisodeTitle: withoutShow(stem, show.Title)}, true
}

// episodesIn is the show whose episodes are in dir, when dir is that show's
// folder or one of its seasons'.
func episodesIn(dir string) (release, bool) {
	besideShows.Lock()
	known, seen := besideShows.known[dir]
	besideShows.Unlock()
	if seen && time.Since(known.at) < besideFor {
		return known.show, known.ok
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return release{}, false
	}
	var show release
	shows := 0
	for _, d := range entries {
		if d.IsDir() || !isVideo(d.Name()) || extra(d.Name()) {
			continue
		}
		rel := readRelease(filepath.Join(dir, d.Name()))
		if rel.Season <= 0 || rel.Season == Specials || rel.Episode <= 0 || rel.Title == "" {
			continue
		}
		if shows == 0 || !slices.Equal(nameWords(rel.Title), nameWords(show.Title)) {
			show, shows = release{Title: rel.Title, Year: rel.Year}, shows+1
		}
	}
	ok := shows == 1 && namesShow(dir, show.Title)
	besideShows.Lock()
	if len(besideShows.known) > 4096 {
		besideShows.known = map[string]besideShow{}
	}
	besideShows.known[dir] = besideShow{at: time.Now(), show: show, ok: ok}
	besideShows.Unlock()
	return show, ok
}

// namesShow reports whether dir is the folder of the show called title, or
// of one of its seasons.
func namesShow(dir, title string) bool {
	named := nameWords(title)
	if folder, _, isSeason := seasonFolder(dir); isSeason {
		return slices.Equal(nameWords(folder.Title), named)
	}
	return slices.Equal(nameWords(folderRelease(dir).Title), named)
}

func isSample(name string) bool {
	base := strings.ToLower(strings.TrimSuffix(name, filepath.Ext(name)))
	return base == "sample" || strings.HasPrefix(base, "sample-") || strings.HasPrefix(base, "sample.")
}
