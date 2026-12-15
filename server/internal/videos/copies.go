package videos

import (
	"cmp"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"livingroom.cloud/server/internal/tmdb"
)

// Copies of one video. A library that is put together from several drives
// and from downloads has many videos twice: a season on two drives, a film
// that was downloaded again in a better picture. The library lists such a
// video once, with the copy that plays best or the one the owner picked (see
// picks.go), and says where the others are. Nothing is deleted for it: which
// copy stays is the owner's to say.
//
// Two files are copies when they are the same episode of the same show, the
// same special, or the same film. Two files that only share a number are
// not: the halves of an episode, as "101a" and "101b", the discs of a film,
// and two episodes that say they are different ones by their names.

// Copy is one of the other copies of a video.
type Copy struct {
	Path string `json:"path"`
	Name string `json:"name"`
	Size int64  `json:"size"`
	// Convert, OnDrive and Folder are as on Item.
	Convert bool `json:"convert,omitempty"`
	OnDrive bool `json:"onDrive,omitempty"`
	Folder  bool `json:"folder,omitempty"`
}

var (
	// halfEpisode is the letter of half an episode: "a" in "S03E04a",
	// "1e01a" and "101a".
	halfEpisode = regexp.MustCompile(`(?i)\b(?:s?\d{1,2}\s*[ex]\s*\d{1,3}|\d{2,3})([a-d])\b`)
	// discPart is the number of a part of a film: "Disc 2", "CD1", "Part 2".
	discPart = regexp.MustCompile(`(?i)\b(?:cd|disc|disk|dvd|part|pt)\s*(\d{1,2}|[a-d])\b`)
	// discAlone is a file named for nothing but its part, as "Disc1.avi".
	discAlone = regexp.MustCompile(`(?i)^\s*(?:cd|disc|disk|dvd|part|pt)\s*\d{1,2}\s*$`)
)

// halfOf is which half of an episode a file is, "a" or "b", or "".
func halfOf(name string) string {
	base := soften(bracketed.ReplaceAllString(strings.TrimSuffix(name, filepath.Ext(name)), " "))
	if m := halfEpisode.FindStringSubmatch(base); m != nil {
		return strings.ToLower(m[1])
	}
	return ""
}

// discOf is which part of a film a file is, as "2", or "".
func discOf(name string) string {
	base := soften(bracketed.ReplaceAllString(strings.TrimSuffix(name, filepath.Ext(name)), " "))
	if m := discPart.FindStringSubmatch(base); m != nil {
		return strings.ToLower(strings.TrimLeft(m[1], "0"))
	}
	return ""
}

// ownTitle reports an episode that goes by the title its file gives it
// and not by found, the one The Movie Database has for its number: a
// special, which is counted otherwise there, and one whose file says it is
// another episode than the one with that number there. A show that is cut
// in halves is often numbered half by half there, so that "1e02b-Nurse
// Stimpy" would be called "The Big Shot", and "104 - Ricardio the Heart
// Guy" "Tree Trunks". What was found for the number is then about another
// episode.
func ownTitle(rel release, found string) bool {
	if rel.EpisodeTitle == "" {
		return false
	}
	return rel.Season == Specials || !sameEpisode(rel.EpisodeTitle, found)
}

// sameEpisode reports whether two titles are of one episode: the same, or
// with half of the words of the shorter in the other, as "Star Studded Xmas
// Spectacular" and "Star Studded Christmas Spectacular (1)". An empty one
// says nothing against it.
func sameEpisode(a, b string) bool {
	x, y := titleWords(a), titleWords(b)
	if len(x) == 0 || len(y) == 0 || tmdb.Plain(a) == tmdb.Plain(b) {
		return true
	}
	if len(x) > len(y) {
		x, y = y, x
	}
	shared := 0
	for _, word := range x {
		if slices.Contains(y, word) {
			shared++
		}
	}
	return shared*2 >= len(x)
}

// naming is what a file's name says of its place among copies. It is read
// once for a file.
type naming struct {
	full string
	// half and disc are the part the file is, and said the episode's title
	// as the file has it, plain.
	half, disc, said string
}

// which is what makes a video the one it is, for finding its copies: key is
// the same for all that may be copies of each other, and said tells apart
// those of them that say they are different by their names. l.mu is held.
func (l *Library) which(e *entry) (key, said string) {
	if e.Status != Ready || e.asked || e.proc != nil || e.Title == "" || e.full == "" {
		return "", ""
	}
	if e.naming.full != e.full {
		name := filepath.Base(e.full)
		e.naming = naming{full: e.full, half: halfOf(name), disc: discOf(name)}
		if own := readRelease(e.full); own.Season > 0 {
			e.naming.said = tmdb.Plain(own.EpisodeTitle)
		}
	}
	show := tmdb.Plain(e.Title)
	switch {
	case e.Season == Specials:
		// A special is known by its name.
		name := tmdb.Plain(e.EpisodeTitle)
		if name == "" {
			return "", ""
		}
		return strings.Join([]string{"special", show, strconv.Itoa(e.Episode), name}, "\x00"), ""
	case e.Season > 0 && e.Episode > 0:
		return strings.Join([]string{"episode", show, strconv.Itoa(e.Season), strconv.Itoa(e.Episode), strconv.Itoa(e.EpisodeTo), e.naming.half}, "\x00"), e.naming.said
	case e.Season == 0:
		// Two films of one name and year are told apart by their numbers
		// at IMDb, when both have one.
		return strings.Join([]string{"film", show, strconv.Itoa(e.Year), e.naming.disc}, "\x00"), e.IMDbID
	}
	return "", ""
}

// markCopies finds the videos that are in the list more than once. Of each,
// the copy that was picked, or else the one that plays best, has the others
// in Copies, and each of the others names it in CopyOf. keys and said are
// which for each item, by its place, and picked is when each picked copy was
// picked.
func markCopies(items []Item, keys, said []string, picked map[string]int64) {
	groups := map[string][]int{}
	for i, key := range keys {
		if key != "" {
			groups[key] = append(groups[key], i)
		}
	}
	for _, group := range groups {
		if len(group) < 2 {
			continue
		}
		// Those that say what they are, by what they say. Those that do
		// not are copies of the others when all the others say the same.
		named := map[string][]int{}
		var unnamed []int
		for _, i := range group {
			if said[i] == "" {
				unnamed = append(unnamed, i)
			} else {
				named[said[i]] = append(named[said[i]], i)
			}
		}
		switch len(named) {
		case 0:
			markOne(items, unnamed, picked)
		case 1:
			for _, same := range named {
				markOne(items, append(same, unnamed...), picked)
			}
		default:
			for _, same := range named {
				markOne(items, same, picked)
			}
		}
	}
}

// copiesOf is the paths of every copy of a video, the one that is listed
// first. A video that is there once, or that is not in the library, is the
// one path that was asked about.
func (l *Library) copiesOf(virtual string) []string {
	items := l.Items()
	listed := ""
	for _, item := range items {
		if item.Path == virtual {
			listed = item.Path
			if item.CopyOf != "" {
				listed = item.CopyOf
			}
			break
		}
	}
	for _, item := range items {
		if item.Path == listed && listed != "" {
			paths := []string{listed}
			for _, copy := range item.Copies {
				paths = append(paths, copy.Path)
			}
			return paths
		}
	}
	return []string{virtual}
}

// oldKinds are the kinds of file from before MP4 and Matroska. A browser
// plays none of them until they are converted, and what is in them is as a
// rule less sharp.
var oldKinds = map[string]bool{
	".avi": true, ".wmv": true, ".flv": true, ".mpg": true, ".mpeg": true, ".3gp": true,
}

// markOne marks the items at these places as copies of one video. The one
// to play is the one picked last. Without a pick it is the biggest, which is
// as a rule the sharpest, after those of an old kind. Of two that are as
// big, it is the one a browser plays as it is.
func markOne(items []Item, copies []int, picked map[string]int64) {
	if len(copies) < 2 {
		return
	}
	old := func(item Item) bool { return oldKinds[strings.ToLower(filepath.Ext(item.Path))] }
	slices.SortFunc(copies, func(a, b int) int {
		x, y := items[a], items[b]
		switch {
		case picked[x.Path] != picked[y.Path]:
			return cmp.Compare(picked[y.Path], picked[x.Path])
		case old(x) != old(y):
			if old(y) {
				return -1
			}
			return 1
		case x.Size != y.Size:
			return cmp.Compare(y.Size, x.Size)
		case x.Convert != y.Convert:
			if y.Convert {
				return -1
			}
			return 1
		}
		return cmp.Compare(x.Path, y.Path)
	})
	best := &items[copies[0]]
	for _, i := range copies[1:] {
		other := &items[i]
		other.CopyOf = best.Path
		best.Copies = append(best.Copies, Copy{Path: other.Path, Name: other.Name, Size: other.Size, Convert: other.Convert, OnDrive: other.OnDrive, Folder: other.Folder})
	}
}
