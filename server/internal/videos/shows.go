package videos

import (
	"cmp"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"unicode"
	"unicode/utf8"

	"livingroom.cloud/server/internal/tmdb"
)

// Reading what a video is: a film, or an episode or a special of a show, and
// of which season. Nothing has to be renamed or moved for it: a download is
// read as it lies in the folders it came in, and so is a drive that was sorted
// by hand.
//
// It is read in two steps. readRelease reads the video's own name and the
// folders it is in, and opens nothing: "Seinfeld/Season 1/02 - The
// Stakeout.mkv" says all there is to say. A reader then looks at the video's
// surroundings: the folder of a show is the one most of whose episodes are of
// one show that the folder is named for, and what else is in that folder
// belongs to that show. So its extras are its specials and not films, a file
// that abbreviates the show's name is still of that show, and a folder of
// featurettes is not a show of its own.

// readRelease is what a video is by its own name and the names of its
// folders, without looking at what is beside it.
func readRelease(full string) release {
	name, dir := filepath.Base(full), filepath.Dir(full)
	rel := parseRelease(name)
	if rel.Season == 0 {
		// Before a season's folder, as "Season 6 Shorts" is a folder of shorts.
		if special, ok := specialOf(full); ok {
			return special
		}
		if show, season, ok := seasonFolder(dir); ok && season > 0 && show.Title != "" {
			if episode, title, ok := episodeOnly(name); ok {
				show.Season, show.Episode, show.EpisodeTitle = season, episode, title
				return show
			}
		}
		if episode, ok := numberedEpisode(full); ok {
			return episode
		}
	}
	if rel.Season == 0 {
		if special, ok := seasonSpecial(full); ok {
			return special
		}
		// A file named for nothing but its part, as "Forrest Gump/Disc1.avi",
		// is the film its folder is named for.
		if discAlone.MatchString(soften(strings.TrimSuffix(name, filepath.Ext(name)))) {
			rel.Title = ""
		}
	}
	if rel.Title != "" {
		return rel
	}
	parent, _, inSeason := seasonFolder(dir)
	if !inSeason {
		parent = parseName(filepath.Base(dir))
		// A season's folder can be its number alone, as in "The Ren and
		// Stimpy Show/1/1e01a-Stimpy's Big Day.mkv".
		if base := strings.TrimSpace(filepath.Base(dir)); bareNumber.MatchString(base) {
			if n, _ := strconv.Atoi(base); n == rel.Season || rel.Season == Specials {
				parent = folderRelease(filepath.Dir(dir))
			}
		}
	}
	parent.Season, parent.Episode, parent.EpisodeTo = rel.Season, rel.Episode, rel.EpisodeTo
	if parent.EpisodeTitle == "" {
		parent.EpisodeTitle = rel.EpisodeTitle
	}
	return parent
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
	rel := parseName(spaced(strings.TrimSpace(filepath.Base(dir))))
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

// nameWords is a name in lower-case words, without what is in brackets and
// without the punctuation around a word, for telling whether a file starts
// with a show's name: "Soul Eater NOT!" is "soul eater not". A word that is
// only punctuation is an empty one, so that the words stay in step with the
// name's own.
func nameWords(name string) []string {
	words := strings.Fields(strings.ToLower(soften(bracketed.ReplaceAllString(name, " "))))
	for i, word := range words {
		if word == "&" {
			words[i] = "and"
			continue
		}
		words[i] = strings.TrimFunc(word, func(r rune) bool { return !unicode.IsLetter(r) && !unicode.IsDigit(r) })
	}
	return words
}

// titleWords is the words of a show's name, as nameWords has them, without
// the empty ones. "TheOffice" is "the office".
func titleWords(name string) []string {
	return slices.DeleteFunc(nameWords(spaced(strings.TrimSpace(name))), func(word string) bool { return word == "" })
}

// initials is the first letters of the words: "athf" for Aqua Teen Hunger
// Force.
func initials(words []string) string {
	var out strings.Builder
	for _, word := range words {
		r, _ := utf8.DecodeRuneInString(word)
		out.WriteRune(r)
	}
	return out.String()
}

// numberedEpisode reads a file named for its show and a number, as cartoons
// and anime often are: "Death Note/Death Note - 01 - Rebirth.avi", "Trigun/[Group]
// Trigun - 001 - Peace Maker.mkv", "Beast Wars/Season 1/Beast Wars - 101 - The
// Web.avi" (season 1, episode 1), or "Berserk/Berserk ep 01.mkv". A number is
// taken for an episode only when a folder above names the show and the file
// starts with that name, so "Toy Story/Toy Story 3.mkv" stays a film. A number
// of one figure also needs a season's folder or a mark such as "ep". A name
// with a year in it needs a season's folder, so "Star Wars Episode 4 (1977)"
// and "Ocean's 11 (1960)" stay films, unless the number starts with 0 and
// nothing but the year follows it, as in "Afro Samurai.01 2007 1080p.mp4".
func numberedEpisode(full string) (release, bool) {
	stem := strings.TrimSuffix(filepath.Base(full), filepath.Ext(full))
	words := nameWords(stem)
	original := strings.Fields(soften(bracketed.ReplaceAllString(stem, " ")))
	if len(words) == 0 || len(words) != len(original) {
		return release{}, false
	}
	dir := filepath.Dir(full)
	seasonShow, season, inSeason := seasonFolder(dir)
	dated := parseName(stem).Year > 0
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
		if digits == "" || !sure && !marked && !inSeason && len(digits) < 2 {
			return release{}, false
		}
		title, _ := episodeTitle(strings.Join(original[i+1:], " "))
		if dated && !inSeason && (digits[0] != '0' || title != "") {
			return release{}, false
		}
		s, episode, ok := seasonAndEpisode(digits, season)
		if !ok {
			return release{}, false
		}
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
		"featurette": true, "featurettes": true, "extra": true, "extras": true, "xtra": true, "xtras": true,
		"bonus": true, "nc": true, "ncop": true, "nced": true,
	}
	// partWords number a part of something and say nothing else.
	partWords = map[string]bool{
		"book": true, "disc": true, "disk": true, "volume": true, "vol": true, "part": true, "pt": true, "and": true,
	}
	// collectionWords are what a folder of many shows or films is called. A
	// folder of shorts in one is no show's.
	collectionWords = map[string]bool{
		"movies": true, "films": true, "videos": true, "series": true, "shows": true, "tv": true,
		"media": true, "cartoons": true, "anime": true, "kids": true,
	}
	seasonMark  = regexp.MustCompile(`^s\d{1,2}$`)
	bareNumber  = regexp.MustCompile(`^\d{1,2}$`)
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
		case word == "" || partWords[word]:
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
	// The folder above may be a season's, as in "Show/s01/NC/NCOP.mkv" and
	// "Show/1/Extra/Pencil Test.mkv". The show is above that.
	for bareNumber.MatchString(strings.TrimSpace(filepath.Base(dir))) && dir != filepath.Dir(dir) {
		dir = filepath.Dir(dir)
	}
	show := folderRelease(dir)
	if season, _, isSeason := seasonFolder(dir); isSeason {
		show = season
	}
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
// name in front of it, or its initials, unless that is all of it. "Regular
// Show - Fun Run" is called "Fun Run", "ATHF X01 Carl on Health" is "X01 Carl
// on Health", and "Regular Show (Short)" is called "Regular Show".
func withoutShow(stem, show string) string {
	words := strings.Fields(soften(bracketed.ReplaceAllString(shortInName.ReplaceAllString(stem, " "), " ")))
	named := nameWords(show)
	switch {
	case len(words) > len(named) && slices.Equal(nameWords(strings.Join(words[:len(named)], " ")), named):
		words = words[len(named):]
	case len(words) > 1 && len(named) >= 3 && strings.ToLower(words[0]) == initials(titleWords(show)):
		words = words[1:]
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

// relation is how a name stands to a show's.
type relation int

const (
	// unrelated is the name of something else.
	unrelated relation = iota
	// sameShow is the show's name written another way: with other capitals
	// or punctuation, by its initials, or by its last words, as "Crypt" for
	// "Tales from the Crypt".
	sameShow
	// showExtras is a name for the show's extras: the show's with nothing
	// added but words such as "OVA" or "Featurettes", or such words alone.
	showExtras
)

// relate says how the name title stands to the show called show.
func relate(title, show string) relation {
	t, s := titleWords(title), titleWords(show)
	if len(t) == 0 || len(s) == 0 {
		return unrelated
	}
	plain := tmdb.Plain(strings.Join(t, " "))
	switch {
	case plain == tmdb.Plain(strings.Join(s, " ")):
		return sameShow
	case len(s) >= 3 && plain == initials(s), len(t) >= 3 && initials(t) == tmdb.Plain(strings.Join(s, " ")):
		return sameShow
	case len(t) < len(s) && len(plain) >= 4 && slices.Equal(s[len(s)-len(t):], t):
		return sameShow
	}
	// What the name adds to the show's.
	rest := t
	switch {
	case len(t) > len(s) && slices.Equal(t[:len(s)], s):
		rest = t[len(s):]
	case len(s) >= 3 && t[0] == initials(s):
		rest = t[1:]
	}
	special, years := false, len(rest) < len(t)
	for _, word := range rest {
		switch {
		case specialWords[word]:
			special = true
		case len(word) == 4 && allNumbers.MatchString(word):
		case partWords[word] || allNumbers.MatchString(word):
			years = false
		default:
			return unrelated
		}
	}
	switch {
	case special:
		return showExtras
	case years:
		// The show's name and the years it ran.
		return sameShow
	}
	return unrelated
}

const (
	// mostInAFolder is how many videos a folder is looked through for. One
	// with more is no show's folder.
	mostInAFolder = 4000
	// showLevels is how many folders above a video its show's folder is
	// looked for, inside a library's folder.
	showLevels = 6
)

// reader reads what videos are, in their surroundings, and keeps what it
// read until it is told to forget: going through a drive of thousands of
// videos again takes a small computer a while. The zero value reads a video
// with the two folders it is in.
type reader struct {
	// stops lists the folders the libraries are in: their own, a drive's,
	// and the owner's. A show's folder is a folder in one of them, so a
	// folder of many shows, such as "Series", is none. Nil is none.
	stops func() []string

	mu     sync.Mutex
	read   map[string]release
	shows  map[string]showFolder
	number int
}

// showFolder is what a folder was found to be: the folder of a show, or not.
type showFolder struct {
	show release
	ok   bool
}

// forget has everything read again, after folders changed.
func (r *reader) forget() {
	r.mu.Lock()
	r.read, r.shows, r.number = nil, nil, r.number+1
	r.mu.Unlock()
}

// fresh answers with a number that changes whenever what is kept is thrown
// away: what was read meanwhile is then not kept.
func (r *reader) fresh() int {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.read == nil {
		r.read, r.shows = map[string]release{}, map[string]showFolder{}
	}
	return r.number
}

// release is what the video at full is: by its name and folders, and by the
// show whose folder it is in.
func (r *reader) release(full string) release {
	number := r.fresh()
	r.mu.Lock()
	rel, known := r.read[full]
	r.mu.Unlock()
	if known {
		return rel
	}
	rel = readRelease(full)
	if show, ok := r.showAround(full); ok {
		rel = inShow(full, rel, show)
	}
	if rel.Season == 0 && rel.Year == 0 {
		if film, ok := r.filmFolder(full); ok {
			rel = film
		}
	}
	r.mu.Lock()
	if r.number == number {
		r.read[full] = rel
	}
	r.mu.Unlock()
	return rel
}

// inShow is the video that was read as rel, in the folder of show.
func inShow(full string, rel, show release) release {
	stem := strings.TrimSuffix(filepath.Base(full), filepath.Ext(full))
	special := release{Title: show.Title, Year: show.Year, Season: Specials, EpisodeTitle: withoutShow(stem, show.Title)}
	if rel.Season == 0 {
		// Not an episode by its name, among a show's episodes: one of its
		// extras, or a film of it.
		return special
	}
	switch relate(rel.Title, show.Title) {
	case sameShow:
		rel.Title = show.Title
		if rel.Year == 0 {
			rel.Year = show.Year
		}
	case showExtras:
		// "Attack On Titan OAD - 01" is no first episode of a show called
		// "Attack On Titan OAD".
		if rel.Season != Specials {
			return special
		}
		rel.Title, rel.Year = show.Title, show.Year
	}
	return rel
}

// filmFolder reads a film whose own name does not say its year from the
// folder it is in, when that is named for it with the year and holds no
// other film: "Taxi Driver (1976)/TaxiDriver720pmkv.mkv", "Ninja.Assasin.
// 2009.720p.Bluray.x264-CRHD/crhd-na.mkv", and the two discs in "Lawless.
// 2012.BDRip.XviD-SPARKS". A file's name is often short for something. Its
// folder's is how the film was published.
func (r *reader) filmFolder(full string) (release, bool) {
	dir := filepath.Dir(full)
	if r.stops != nil && slices.ContainsFunc(r.stops(), func(stop string) bool { return stop != "" && samePath(stop, dir) }) {
		return release{}, false
	}
	folder := folderRelease(dir)
	if _, _, isSeason := seasonFolder(dir); isSeason || folder.Title == "" || folder.Year == 0 {
		return release{}, false
	}
	beside, err := os.ReadDir(dir)
	if err != nil {
		return release{}, false
	}
	whole := 0
	for _, d := range beside {
		name := d.Name()
		if d.IsDir() || !isVideo(name) || extra(name) {
			continue
		}
		if own := parseRelease(name); own.Season != 0 || own.Year != 0 {
			return release{}, false
		}
		if discOf(name) == "" {
			whole++
		}
	}
	if whole > 1 {
		return release{}, false
	}
	return folder, true
}

// showAround finds the show whose folder the video at full is in. The
// nearest folder that is a show's says which. A folder further up that is
// the same show's, or the show's that one is extras of, says it better: in
// "Aqua Teen Hunger Force/ATHF S01/ATHF S01E01 Rabbot.mp4" the show is Aqua
// Teen Hunger Force.
func (r *reader) showAround(full string) (release, bool) {
	levels := 2
	var stops []string
	if r.stops != nil {
		stops = r.stops()
	}
	for _, stop := range stops {
		if stop != "" && inside(stop, full) {
			levels = showLevels
		}
	}
	var show release
	found := false
	dir := filepath.Dir(full)
	for n := 0; n < levels && dir != filepath.Dir(dir); n, dir = n+1, filepath.Dir(dir) {
		if slices.ContainsFunc(stops, func(stop string) bool { return stop != "" && samePath(stop, dir) }) {
			break
		}
		here, ok := r.showIn(dir)
		if ok && (!found || relate(show.Title, here.Title) != unrelated) {
			show, found = here, true
		}
	}
	return show, found
}

// showIn says whether dir is the folder of a show, and of which: more than
// half of the episodes in it, and in the folders in it, are of one show, at
// least two of them, and the folder is named for that show.
func (r *reader) showIn(dir string) (release, bool) {
	number := r.fresh()
	r.mu.Lock()
	known, seen := r.shows[dir]
	r.mu.Unlock()
	if seen {
		return known.show, known.ok
	}
	found := findShow(dir)
	r.mu.Lock()
	if r.number == number {
		r.shows[dir] = found
	}
	r.mu.Unlock()
	return found.show, found.ok
}

// findShow is showIn without what is kept.
func findShow(dir string) showFolder {
	type group struct {
		episodes int
		titles   map[string]int
		years    map[int]int
	}
	groups := map[string]*group{}
	episodes, videos := 0, 0
	err := filepath.WalkDir(dir, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			if path == dir {
				return err
			}
			return nil
		}
		name := d.Name()
		if d.IsDir() {
			if path != dir && (strings.HasPrefix(name, ".") || notVideoFolders[strings.ToLower(name)]) {
				return fs.SkipDir
			}
			return nil
		}
		if !isVideo(name) || extra(name) {
			return nil
		}
		if videos++; videos > mostInAFolder {
			return fs.SkipAll
		}
		rel := readRelease(path)
		if rel.Season <= 0 || rel.Season == Specials || rel.Episode <= 0 || rel.Title == "" {
			return nil
		}
		key := tmdb.Plain(rel.Title)
		if groups[key] == nil {
			groups[key] = &group{titles: map[string]int{}, years: map[int]int{}}
		}
		groups[key].episodes++
		groups[key].titles[rel.Title]++
		if rel.Year > 0 {
			groups[key].years[rel.Year]++
		}
		episodes++
		return nil
	})
	if err != nil || videos > mostInAFolder {
		return showFolder{}
	}
	// The show is the one with the most episodes. Those that go by another
	// name for it, or by a name for its extras, as "OAD" episodes do, are
	// its own. The name is the one most of its episodes spell it with.
	type candidate struct {
		*group
		title string
		own   int
	}
	var all []candidate
	for _, g := range groups {
		all = append(all, candidate{group: g, title: commonest(g.titles)})
	}
	slices.SortFunc(all, func(a, b candidate) int {
		return cmp.Or(cmp.Compare(b.episodes, a.episodes), cmp.Compare(a.title, b.title))
	})
	// Only the few with the most episodes can be it.
	var most candidate
	for i := range min(len(all), 4) {
		c := &all[i]
		for _, other := range all {
			if other.group == c.group || relate(other.title, c.title) != unrelated {
				c.own += other.episodes
			}
		}
		if c.own > most.own {
			most = *c
		}
	}
	if most.group == nil || most.episodes < 2 || most.own*2 <= episodes {
		return showFolder{}
	}
	title := most.title
	named := folderRelease(dir)
	if folder, _, isSeason := seasonFolder(dir); isSeason {
		named = folder
	}
	if !namedFor(named.Title, title) {
		return showFolder{}
	}
	out := release{Title: title, Year: named.Year}
	// A folder that spells out what the files abbreviate says the name.
	if w := titleWords(named.Title); len(w) >= 3 && initials(w) == tmdb.Plain(title) {
		out.Title = strings.TrimSpace(spaced(named.Title))
	}
	// The year is the folder's, or the one most of the episodes agree on.
	for year, n := range most.years {
		if out.Year == 0 && n*2 > most.episodes {
			out.Year = year
		}
	}
	return showFolder{show: out, ok: true}
}

// mixedCase reports a name written with both capitals and small letters.
func mixedCase(name string) bool {
	return name != strings.ToLower(name) && name != strings.ToUpper(name)
}

// namedFor reports whether a folder called folder is named for the show
// called show: by its name, in any of the ways relate knows, or by a name
// that starts with the show's, as a download's folder does: "Tripping the
// Rift (2004-2008) Complete Series + Movie". A folder may also say only the
// start of the name, as "Courage" for Courage the Cowardly Dog.
func namedFor(folder, show string) bool {
	if relate(show, folder) != unrelated || relate(folder, show) != unrelated {
		return true
	}
	f, s := titleWords(folder), titleWords(show)
	if len(f) == 0 || len(s) == 0 || collectionWords[strings.Join(f, " ")] {
		return false
	}
	short, long := f, s
	if len(short) > len(long) {
		short, long = long, short
	}
	return slices.Equal(long[:len(short)], short)
}

// releaseOf is what the video at full is, read with the two folders it is
// in. A library reads with its own reader, which knows where its folders
// are (see Library.releaseOf).
func releaseOf(full string) release {
	return new(reader).release(full)
}
