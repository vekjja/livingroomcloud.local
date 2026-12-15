package music

import (
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"unicode"
	"unicode/utf8"
)

// Songs say which album they are of in their tags, and tags are written by
// many hands. In the folder of one album some say "Blink 182" and others
// "Blink-182", some have the name cut off at thirty letters, as old tags
// were, some name the website they came from, and some name no album at all.
// Read song by song, that is four albums. Read folder by folder it is one,
// and the songs are listed under the name most of them give it.
//
// The same reading says whose the picture in a folder is. A "cover.jpg" in
// the folder of one album is that album's. In a folder of loose songs from
// two hundred albums it is nobody's, and was shown on all of them.

var (
	// siteName is an album that is the address of a website.
	siteName = regexp.MustCompile(`(?i)(?:https?://|www\.|\.(?:com|net|org|info|biz|fr|de|tk|ru|co\.uk|blogspot)\b)`)
	// noName is an album that says it has no name, in a few languages.
	noName = regexp.MustCompile(`(?i)^(?:unknown|untitled|title|album|track|no album|none|unknown album.*|okänt album.*|unbekanntes album.*|album inconnu.*|álbum desconocido.*)$`)
)

// cutOff is how long a name an old tag holds, or nearly. A name of that
// length that is the start of another was cut off there.
const cutOff = 28

// junkAlbum reports a name that is not an album's.
func junkAlbum(name string) bool {
	name = strings.TrimSpace(name)
	return name != "" && (siteName.MatchString(name) || noName.MatchString(name))
}

// albumFolder is the folder a song's album is in: its own, or the one above
// when its own is one disc of several.
func albumFolder(path string) string {
	dir := filepath.Dir(path)
	if discFolder.MatchString(filepath.Base(dir)) {
		return filepath.Dir(dir)
	}
	return dir
}

// folderAlbum is the album most of a folder's songs are of.
type folderAlbum struct {
	// key is its name as Plain has it, and name as most of its songs spell it.
	key, name string
	// by is the album's artist as most of its songs have it, which may be none.
	by string
	// whole says that the folder is this album's: more than half of its
	// songs name this one, or half where none names another. A folder of
	// loose songs, one of which names an album, is not that album's.
	whole bool
	// one says that no song in the folder names another album.
	one bool
}

// mostSaid is the value most often given, and of those given as often the
// longest, so that the same one is picked every time.
func mostSaid(counts map[string]int) string {
	best, found := "", false
	for value, n := range counts {
		if !found || n > counts[best] || n == counts[best] && (len(value) > len(best) || len(value) == len(best) && value < best) {
			best, found = value, true
		}
	}
	return best
}

// letters is a name as its letters and digits alone, in small letters.
// Unlike Plain it leaves nothing else out, so the start of a name that was
// cut off is still the start of the whole one.
func letters(name string) string {
	var out strings.Builder
	for _, r := range strings.ToLower(name) {
		if unicode.IsLetter(r) || unicode.IsDigit(r) {
			out.WriteRune(r)
		}
	}
	return out.String()
}

// sameAlbum reports whether two groups of one folder's songs can be one
// album: no two of them are the same track of the same disc. Two albums that
// are in one folder under names that begin alike, as "Use Your Illusion I"
// and "Use Your Illusion II", each have a first track.
func sameAlbum(a, b []Song) bool {
	type place struct{ disc, track int }
	taken := map[place]bool{}
	at := func(song Song) place { return place{max(song.Disc, 1), song.Track} }
	for _, song := range a {
		if song.Track > 0 {
			taken[at(song)] = true
		}
	}
	for _, song := range b {
		if song.Track > 0 && taken[at(song)] {
			return false
		}
	}
	return true
}

// readFolder works out what the albums of one folder's songs are. names
// answers, for each song by its place, with the name its album goes by:
// under one spelling, whole where it was cut off, and none where it was no
// album's name.
func readFolder(songs []Song) (main folderAlbum, names []string) {
	names = make([]string, len(songs))
	keys := make([]string, len(songs))
	groups := map[string][]Song{}
	spellings := map[string]map[string]int{}
	// guessed is the albums that are named after the folder, which a song
	// with no tags is. Its name is the folder's, and no album's own.
	guessed := map[string]bool{}
	for i, song := range songs {
		name := strings.TrimSpace(song.Album)
		if junkAlbum(name) {
			name = ""
		}
		key := Plain(name)
		if key == "" {
			continue
		}
		keys[i] = key
		groups[key] = append(groups[key], song)
		if spellings[key] == nil {
			spellings[key] = map[string]int{}
		}
		spellings[key][name]++
		if name == fromName(song.Path).Album || letters(name) == letters(filepath.Base(albumFolder(song.Path))) {
			guessed[key] = true
		}
	}
	order := make([]string, 0, len(groups))
	for key := range groups {
		order = append(order, key)
	}
	// The biggest first, and two as big by name, so that the answer is the
	// same every time.
	sort.Slice(order, func(a, b int) bool {
		if len(groups[order[a]]) != len(groups[order[b]]) {
			return len(groups[order[a]]) > len(groups[order[b]])
		}
		return order[a] < order[b]
	})

	// Two names for one album are put together: one that is the start of the
	// other, as a name that was cut off at thirty letters is, and one that is
	// only the folder's name beside the name most of the folder's songs give.
	// The name that stays is the one the songs say themselves, and of two of
	// those the longer.
	// partOf says whether album a's name is the start of album b's, or,
	// when b is only named after its folder, is anywhere in it: a folder is
	// often called "2003 How The West Was Won". cut says that a's name is as
	// long as an old tag holds, and so was cut off there.
	partOf := func(a, b string) (part, cut bool) {
		for short := range spellings[a] {
			for long := range spellings[b] {
				s, l := letters(short), letters(long)
				if s == "" || len(l) <= len(s) {
					continue
				}
				if strings.HasPrefix(l, s) || guessed[b] && !guessed[a] && len(s) >= 8 && strings.Contains(l, s) {
					part = true
					cut = cut || utf8.RuneCountInString(short) >= cutOff && strings.HasPrefix(l, s)
				}
			}
		}
		return part, cut
	}
	into := map[string]string{}
	final := func(key string) string {
		for into[key] != "" {
			key = into[key]
		}
		return key
	}
	// Two that have the same track are two albums, or one album twice. A
	// name that was cut off is the same album either way.
	join := func(from, to string, sure bool) {
		from, to = final(from), final(to)
		if from == to || !sure && !sameAlbum(groups[from], groups[to]) {
			return
		}
		into[from] = to
		groups[to] = append(groups[to], groups[from]...)
		delete(groups, from)
	}
	for _, a := range order {
		for _, b := range order {
			if a == b || final(a) == final(b) {
				continue
			}
			part, cut := partOf(a, b)
			if !part {
				continue
			}
			// a is a part of b. One that was cut off is b. Otherwise a name
			// that is the folder's, with more to it than the album's, gives
			// way to the one that is said.
			switch {
			case cut:
				join(a, b, true)
			case guessed[b] && !guessed[a]:
				// The folder's name says which album it is, so a track that
				// is there twice is the album twice.
				join(b, a, true)
			default:
				join(a, b, false)
			}
		}
	}
	if len(order) > 0 {
		biggest := final(order[0])
		for _, key := range order {
			if guessed[key] && final(key) != biggest && !guessed[biggest] && len(groups[final(key)]) < len(groups[biggest]) {
				join(key, biggest, false)
			}
		}
	}

	counts := map[string]int{}
	tagged := 0
	for i, key := range keys {
		if key == "" {
			continue
		}
		keys[i] = final(key)
		counts[keys[i]]++
		tagged++
	}
	spelled := map[string]string{}
	for key := range counts {
		spelled[key] = mostSaid(spellings[key])
	}
	for i, key := range keys {
		names[i] = spelled[key]
	}
	if tagged == 0 {
		return folderAlbum{one: true}, names
	}
	// The album of the folder is the one with the most songs.
	for key, n := range counts {
		if main.key == "" || n > counts[main.key] || n == counts[main.key] && key < main.key {
			main.key = key
		}
	}
	main.name, main.one = spelled[main.key], len(counts) == 1
	// Half is enough where no song names another album. One song is not: a
	// single that names its album does not make the folder that album's.
	most := counts[main.key]
	main.whole = most >= 2 && (most*2 > len(songs) || main.one && most*2 == len(songs))
	by := map[string]int{}
	for i, song := range songs {
		if keys[i] == main.key {
			by[song.AlbumArtist]++
		}
	}
	main.by = mostSaid(by)
	// A song that names no album is of the folder's album, when the folder
	// has one.
	if main.whole {
		for i, key := range keys {
			if key == "" {
				names[i] = main.name
			}
		}
	}
	return main, names
}

// inFolders calls each with the places, in songs, of the songs of one folder.
func inFolders(songs []Song, each func(places []int)) {
	folders := map[string][]int{}
	var order []string
	for i, song := range songs {
		folder := albumFolder(song.Path)
		if folders[folder] == nil {
			order = append(order, folder)
		}
		folders[folder] = append(folders[folder], i)
	}
	for _, folder := range order {
		each(folders[folder])
	}
}

// tidyAlbums puts the songs under the albums their folders say they are of.
// A song whose album somebody named by hand keeps that name: fixed says
// which those are, by path.
func tidyAlbums(songs []Song, fixed func(path string) bool) {
	inFolders(songs, func(places []int) {
		folder := make([]Song, len(places))
		for at, i := range places {
			folder[at] = songs[i]
		}
		main, names := readFolder(folder)
		for at, i := range places {
			song := &songs[i]
			if fixed != nil && fixed(song.Path) {
				continue
			}
			joined := Plain(names[at]) == main.key && Plain(song.Album) != main.key
			song.Album = names[at]
			// One that joins the folder's album is by that album's artist, as
			// the rest of it is, so that it is listed with them.
			if joined {
				song.AlbumArtist = main.by
			}
		}
	})
}

// folderCovers says, for each song by its place, whether the picture that
// lies in its folder is its cover: in the folder of one album it is, and in
// a folder of several it is the cover of the album most of the songs are of,
// when there is one, and of nothing when there is not.
func folderCovers(songs []Song) []bool {
	theirs := make([]bool, len(songs))
	inFolders(songs, func(places []int) {
		folder := make([]Song, len(places))
		for at, i := range places {
			folder[at] = onDisc(songs[i])
		}
		main, names := readFolder(folder)
		for at, i := range places {
			theirs[i] = main.one || main.whole && Plain(names[at]) == main.key
		}
	})
	return theirs
}
