package music

import (
	"crypto/sha1"
	"encoding/hex"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"unicode"

	"github.com/dhowden/tag"

	"livingroom.cloud/server/internal/media"
)

// Song is one file of the music folder and what is known about it.
type Song struct {
	Path        string `json:"path"`
	Size        int64  `json:"size"`
	Modified    int64  `json:"modified"`
	Title       string `json:"title"`
	Artist      string `json:"artist,omitempty"`
	Album       string `json:"album,omitempty"`
	AlbumArtist string `json:"albumArtist,omitempty"`
	Track       int    `json:"track,omitempty"`
	Disc        int    `json:"disc,omitempty"`
	Year        int    `json:"year,omitempty"`
	Genre       string `json:"genre,omitempty"`
	DurationMs  int64  `json:"durationMs,omitempty"`
	// Cover names the picture of the song, for Library.Cover. Songs with
	// the same picture have the same name.
	Cover string `json:"cover,omitempty"`
	// Own says the picture is inside the song. Otherwise it is the one
	// that lies in the song's folder, when there is one.
	Own bool `json:"own,omitempty"`
	// Link is the page of the song's album in the store, and ArtistLink
	// the artist's, for a song the store was asked about.
	Link       string `json:"link,omitempty"`
	ArtistLink string `json:"artistLink,omitempty"`
	// Was is the path the song had before it was moved to a drive, for a
	// dashboard that still has it in its queue.
	Was string `json:"was,omitempty"`
}

// Types are the kinds of file that count as songs.
var Types = map[string]bool{
	".mp3": true, ".wav": true, ".ogg": true, ".m4a": true, ".aac": true, ".flac": true,
}

// read looks into the song at path, which is rel inside the music folder.
// What the tags leave out is taken from the names of the file and its
// folders. picture is the cover inside the song, when it has one.
func read(path, rel string, info os.FileInfo) (song Song, picture []byte) {
	song = Song{Path: path, Size: info.Size(), Modified: info.ModTime().UnixMilli()}
	tags := readTags(path)
	if tags != nil {
		song.Title = clean(tags.Title())
		song.Artist = clean(tags.Artist())
		song.Album = clean(tags.Album())
		song.AlbumArtist = clean(tags.AlbumArtist())
		song.Genre = clean(tags.Genre())
		song.Track, _ = tags.Track()
		song.Disc, _ = tags.Disc()
		if year := tags.Year(); year > 0 && year < 10000 {
			song.Year = year
		}
		if art := tags.Picture(); art != nil && len(art.Data) > 0 {
			picture = art.Data
			sum := sha1.Sum(art.Data)
			song.Cover, song.Own = hex.EncodeToString(sum[:10]), true
		}
	}
	named := fromName(rel)
	// A song that says what it is called is believed about the rest too:
	// one with no album is a single, whatever folder it is in.
	if song.Title == "" {
		song.Title = named.Title
		if song.Album == "" {
			song.Album = named.Album
		}
		if song.Track == 0 {
			song.Track, song.Disc = named.Track, named.Disc
		}
		if song.Year == 0 {
			song.Year = named.Year
		}
	}
	if song.Artist == "" {
		song.Artist = named.Artist
	}
	if probed, err := media.Probe(path); err == nil {
		song.DurationMs = probed.DurationMs
	}
	return song, picture
}

// readTags answers nil for a file with no tags, or with tags that cannot be
// read. The reader is not ours, so a file that upsets it is one of those.
func readTags(path string) (tags tag.Metadata) {
	f, err := os.Open(path)
	if err != nil {
		return nil
	}
	defer f.Close()
	defer func() {
		if recover() != nil {
			tags = nil
		}
	}()
	tags, err = tag.ReadFrom(f)
	if err != nil {
		return nil
	}
	return tags
}

// A number at the start of a name is the song's place on its album when it
// is set off from the rest: "01 Song", "1. Song", "7 - Song", "12_Song". In
// "99 Problems" it is the start of the name.
var numbered = []*regexp.Regexp{
	regexp.MustCompile(`^(\d{1,3})\s*[.)]?\s+-\s+(\S.*)$`),
	regexp.MustCompile(`^(\d{1,3})[.)]\s+(\S.*)$`),
	regexp.MustCompile(`^(0\d)[\s._-]+(\S.*)$`),
	regexp.MustCompile(`^([1-9]\d)[._-]([^\d\s].*)$`),
}

var (
	dashes  = regexp.MustCompile(`\s+-\s*|\s*-\s+`)
	website = regexp.MustCompile(`(?i)\b[\w-]+\.(com|net|org|info|biz|co|me|ru|to|cc)\b`)
	spaces  = regexp.MustCompile(`\s+`)

	// What a download adds to a name: "[FLAC]", "(1993)", "Disc 1",
	// "Track 4", and how it was encoded.
	boxed       = regexp.MustCompile(`\[[^\]]*\]|\{[^}]*\}`)
	yearBraced  = regexp.MustCompile(`\(((?:19|20)\d{2})\)`)
	yearAlone   = regexp.MustCompile(`^(?:19|20)\d{2}$`)
	yearWord    = regexp.MustCompile(`\b((?:19|20)\d{2})\b`)
	discPiece   = regexp.MustCompile(`(?i)^(?:disc|disk|cd)\s*(\d{1,2})$`)
	trackPiece  = regexp.MustCompile(`(?i)^track\s*(\d{1,3})$`)
	numberPiece = regexp.MustCompile(`^\d{1,3}$`)
	everything  = regexp.MustCompile(`(?i)\b(discography|complete works|collection)\b.*$`)
	encoding    = regexp.MustCompile(`(?i)\b(flac|mp3|aac|alac|ogg|opus|wav|320|256|192|v0|v2|kbps|cbr|vbr|web|vinyl|lossless|24bit|16bit|cue|log)\b`)
)

var (
	// The disc at the end of an album's name: "Gold [CD1]", "Gold (Disc 2 of
	// 3)", "Gold - CD 2".
	discBoxed = regexp.MustCompile(`(?i)\s*[(\[{]\s*(?:disc|disk|cd)\s*(\d{1,2})(?:\s*(?:of|/)\s*\d{1,2})?\s*[)\]}]$`)
	discSaid  = regexp.MustCompile(`(?i)(?:\s*[,:-]\s*|\s+)(?:disc|disk|cd)\s*(\d{1,2})(?:\s*(?:of|/)\s*\d{1,2})?$`)
	// Or only its number, as in "OK Computer (2)".
	discBare = regexp.MustCompile(`\s*[(\[{](\d{1,2})[)\]}]$`)
	// The folder of one disc of an album: "CD1", "Disc 2", "CD 1 - Dawn To Dusk".
	discFolder = regexp.MustCompile(`(?i)^(?:disc|disk|cd)[\s._-]*(\d{1,2})(?:\D.*)?$`)
)

// onDisc answers with the song under the name of its whole album. The discs
// of one album are often named as if each were an album, and would be listed
// as that many. A number alone may also be part of the name, so it is taken
// for the disc only when the song says the same.
func onDisc(song Song) Song {
	if song.Album == "" {
		return song
	}
	// Any other name has no disc at its end, and most are other names.
	if strings.IndexByte("0123456789)]}", song.Album[len(song.Album)-1]) >= 0 {
		for _, form := range []*regexp.Regexp{discBoxed, discSaid, discBare} {
			m := form.FindStringSubmatchIndex(song.Album)
			if m == nil || m[0] == 0 {
				continue
			}
			disc := number(song.Album[m[2]:m[3]])
			if disc == 0 || (form == discBare && disc != song.Disc) {
				continue
			}
			song.Album, song.Disc = song.Album[:m[0]], disc
			break
		}
	}
	if song.Disc == 0 {
		if m := discFolder.FindStringSubmatch(filepath.Base(filepath.Dir(song.Path))); m != nil {
			song.Disc = number(m[1])
		}
	}
	return song
}

func number(digits string) int {
	n := 0
	for _, digit := range digits {
		n = n*10 + int(digit-'0')
	}
	return n
}

// pieces is a name cut at its dashes.
func pieces(name string) []string {
	var out []string
	for _, piece := range dashes.Split(name, -1) {
		if piece = strings.TrimSpace(piece); piece != "" {
			out = append(out, piece)
		}
	}
	return out
}

// fromFolder reads the name of a folder an album was downloaded into:
// "Artist - Album (1991) [MP3 320]", "Artist - 1996 - Album", "1996 -
// Album", or "[Rock] Artist - Discography 1995-2024 FLAC", which names
// only the artist. What it does not name stays empty.
func fromFolder(name string) (artist, album string, year int) {
	// What is in square brackets describes the download. A name ends at
	// the first of them that is not in front.
	for {
		loc := boxed.FindStringIndex(name)
		if loc == nil || strings.TrimSpace(name[:loc[0]]) != "" {
			break
		}
		name = name[loc[1]:]
	}
	if loc := boxed.FindStringIndex(name); loc != nil {
		name = name[:loc[0]]
	}
	whole := false
	if loc := everything.FindStringIndex(name); loc != nil && strings.TrimSpace(name[:loc[0]]) != "" {
		name, whole = name[:loc[0]], true
	}
	// So does what follows the year: "Hello 1995 FLAC+CUE".
	if m := yearBraced.FindStringSubmatchIndex(name); m != nil {
		year, name = number(name[m[2]:m[3]]), name[:m[0]]
	} else if m := yearWord.FindStringSubmatchIndex(name); m != nil && strings.TrimSpace(name[:m[0]]) != "" {
		if rest := strings.TrimSpace(name[m[1]:]); rest == "" || encoding.MatchString(rest) {
			year, name = number(name[m[2]:m[3]]), name[:m[0]]
		}
	}
	var named []string
	for _, piece := range pieces(name) {
		if year == 0 && yearAlone.MatchString(piece) {
			year = number(piece)
			continue
		}
		named = append(named, tidy(piece))
	}
	switch {
	case len(named) == 0:
		// A folder called "1999" is that album.
		if year > 0 {
			return "", fmt.Sprint(year), 0
		}
		return "", "", 0
	case whole:
		return named[0], "", 0
	case len(named) == 1:
		return "", named[0], year
	}
	return named[0], strings.Join(named[1:], " - "), year
}

// fromName reads what the names of a file and its folders say about a song
// that has no tags: "Artist - Title.mp3", "Artist/Album/01 Title.mp3", and
// the long names of a download, such as "Artist - Album (1993) - Disc 1 -
// Track 4 - Title.mp3". Website names tacked on the end are dropped.
func fromName(rel string) Song {
	parts := strings.Split(filepath.ToSlash(rel), "/")
	base := parts[len(parts)-1]
	base = strings.TrimSpace(boxed.ReplaceAllString(strings.TrimSuffix(base, filepath.Ext(base)), " "))
	folders := parts[:len(parts)-1]

	var named Song
	for _, form := range numbered {
		if m := form.FindStringSubmatch(base); m != nil {
			named.Track, base = number(m[1]), m[2]
			break
		}
	}
	cut := pieces(base)
	for len(cut) > 1 && website.MatchString(cut[len(cut)-1]) {
		cut = cut[:len(cut)-1]
	}
	// The pieces that count the song are taken out. With them in a name,
	// what is between the artist and the title is the album.
	var words []string
	counted := false
	for i, piece := range cut {
		last := i == len(cut)-1
		if m := yearBraced.FindStringSubmatchIndex(piece); m != nil && strings.TrimSpace(piece[:m[0]]) != "" {
			named.Year, piece = number(piece[m[2]:m[3]]), strings.TrimSpace(piece[:m[0]])
		}
		switch m := discPiece.FindStringSubmatch(piece); {
		case m != nil && !last:
			named.Disc, counted = number(m[1]), true
		case trackPiece.MatchString(piece) && !last:
			named.Track, counted = number(trackPiece.FindStringSubmatch(piece)[1]), true
		case numberPiece.MatchString(piece) && !last && i > 0 && named.Track == 0:
			named.Track, counted = number(piece), true
		case yearAlone.MatchString(piece) && !last && i > 0:
			named.Year = number(piece)
		default:
			words = append(words, tidy(piece))
		}
	}

	// The folder of one disc is in the folder of the album.
	if len(folders) > 1 {
		if m := discFolder.FindStringSubmatch(folders[len(folders)-1]); m != nil {
			folders = folders[:len(folders)-1]
			if named.Disc == 0 {
				named.Disc = number(m[1])
			}
		}
	}
	var folderArtist, folderAlbum, above string
	if len(folders) > 0 {
		var year int
		folderArtist, folderAlbum, year = fromFolder(folders[len(folders)-1])
		if named.Year == 0 {
			named.Year = year
		}
	}
	if len(folders) > 1 {
		artist, album, _ := fromFolder(folders[len(folders)-2])
		if above = artist; above == "" {
			above = album
		}
	}
	// A folder that holds loose songs is the artist's. One that holds
	// numbered songs is an album.
	if len(folders) == 1 && folderArtist == "" && named.Track == 0 && len(words) < 2 {
		folderArtist, folderAlbum = folderAlbum, ""
	}

	switch {
	case len(words) >= 3 && counted:
		named.Artist, named.Album, named.Title = words[0], strings.Join(words[1:len(words)-1], " - "), words[len(words)-1]
	case len(words) == 2 && counted && strings.EqualFold(words[0], folderAlbum):
		// "Album - 04 - Title", in the album's folder.
		named.Title = words[1]
	case len(words) >= 2:
		named.Artist, named.Title = words[0], strings.Join(words[1:], " - ")
	case len(words) == 1:
		named.Title = words[0]
	default:
		named.Title = tidy(base)
	}
	if named.Artist == "" {
		if named.Artist = folderArtist; named.Artist == "" {
			named.Artist = above
		}
	}
	// The folder of a song is its album, unless it is the artist's own.
	if named.Album == "" && !strings.EqualFold(folderAlbum, named.Artist) {
		named.Album = folderAlbum
	}
	return named
}

// clean is a tag as it is shown: on one line, with nothing around it.
func clean(text string) string {
	text = strings.Map(func(r rune) rune {
		if unicode.IsControl(r) {
			return ' '
		}
		return r
	}, text)
	return strings.TrimSpace(spaces.ReplaceAllString(text, " "))
}

// tidy makes a readable name of a file's. One typed all in lower case reads
// better with capitals.
func tidy(text string) string {
	text = clean(strings.ReplaceAll(text, "_", " "))
	if text == "" || text != strings.ToLower(text) {
		return text
	}
	start := true
	return strings.Map(func(r rune) rune {
		upper := start
		start = r == ' ' || r == '('
		if upper {
			return unicode.ToUpper(r)
		}
		return r
	}, text)
}
