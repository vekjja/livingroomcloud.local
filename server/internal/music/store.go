package music

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"
	"unicode"
)

// What a song's tags and names leave out is asked of the iTunes Search API,
// as The Movie Database is asked about videos: the album a loose song is from, and the
// cover of an album that has none. It needs no key. Apple asks for about
// twenty questions a minute at most, so they are asked one at a time, with
// a pause between them, and every answer is kept.

// storeEndpoint is where the questions go. Tests point it at a local server.
var storeEndpoint = "https://itunes.apple.com/search"

// storePace is the pause between two questions.
var storePace = 4 * time.Second

const (
	// A question that found nothing is asked again after this long, for
	// music the store did not have yet.
	askAgainAfter = 30 * 24 * time.Hour
	// When the store cannot be reached, or says to slow down, it is left
	// alone for this long.
	leaveAloneFor = 15 * time.Minute
	// How many pixels a side the cover is asked for at.
	artSide = "600x600bb"
)

// Found is what the store said about one song or one album. Only Asked is
// set when it knew nothing.
type Found struct {
	// Asked is when, in milliseconds.
	Asked       int64  `json:"asked"`
	Title       string `json:"title,omitempty"`
	Artist      string `json:"artist,omitempty"`
	Album       string `json:"album,omitempty"`
	AlbumArtist string `json:"albumArtist,omitempty"`
	Track       int    `json:"track,omitempty"`
	Disc        int    `json:"disc,omitempty"`
	Year        int    `json:"year,omitempty"`
	Genre       string `json:"genre,omitempty"`
	// Art is where the cover is, and Cover the name of the copy kept of it.
	Art   string `json:"art,omitempty"`
	Cover string `json:"cover,omitempty"`
	// Link is the album's page in the store, and ArtistLink the artist's.
	Link       string `json:"link,omitempty"`
	ArtistLink string `json:"artistLink,omitempty"`
	// Songs says that an album was looked for among the songs too.
	Songs bool `json:"songs,omitempty"`
}

func (f Found) hit() bool { return f.Link != "" || f.Art != "" || f.Album != "" }

// due says whether the question called key is to be asked again. One that
// found nothing is, after a while. An album that was not looked for among
// the songs is at once, as that finds albums the first search does not.
func (f Found) due(key string) bool {
	if f.hit() {
		return false
	}
	if strings.HasPrefix(key, albumKeys) && !f.Songs {
		return true
	}
	return time.Since(time.UnixMilli(f.Asked)) > askAgainAfter
}

type storeResult struct {
	Kind           string `json:"wrapperType"`
	Artist         string `json:"artistName"`
	Collection     string `json:"collectionName"`
	CollectionBy   string `json:"collectionArtistName"`
	Track          string `json:"trackName"`
	Art            string `json:"artworkUrl100"`
	Link           string `json:"collectionViewUrl"`
	ArtistLink     string `json:"artistViewUrl"`
	Released       string `json:"releaseDate"`
	Genre          string `json:"primaryGenreName"`
	TrackNumber    int    `json:"trackNumber"`
	DiscNumber     int    `json:"discNumber"`
	CollectionKind string `json:"collectionType"`
}

var (
	bracketed = regexp.MustCompile(`\([^)]*\)|\[[^\]]*\]`)
	featuring = regexp.MustCompile(`(?i)\s+(feat\.?|ft\.?|featuring)\s.*$`)
	// "Best I Ever Had - Single" is a song sold by itself, not an album.
	single = regexp.MustCompile(`(?i)\s+-\s+(single|ep)$`)
)

// Plain is a name as it is compared: without what is in brackets, who else
// is on it, capitals, punctuation, or a leading "the".
func Plain(name string) string {
	name = featuring.ReplaceAllString(bracketed.ReplaceAllString(name, " "), "")
	name = strings.TrimPrefix(strings.ToLower(strings.TrimSpace(name)), "the ")
	var out strings.Builder
	for _, r := range name {
		switch {
		case unicode.IsLetter(r) || unicode.IsDigit(r):
			out.WriteRune(r)
		case r == '&':
			out.WriteString("and")
		}
	}
	return out.String()
}

// sameArtist is true for the artist, and for the artist with guests.
func sameArtist(ours, theirs string) bool {
	a, b := Plain(ours), Plain(theirs)
	return a != "" && (a == b || strings.HasPrefix(b, a))
}

// songKey and albumKey name a question, so that it is asked once however
// many songs want its answer.
func songKey(artist, title string) string { return "song\x00" + Plain(artist) + "\x00" + Plain(title) }
func albumKey(artist, album string) string {
	return albumKeys + Plain(artist) + "\x00" + Plain(album)
}

// albumKeys is what the name of every question about an album starts with.
const albumKeys = "album\x00"

// wanted names the question a song has for the store, or "" when it has
// none: a song that is from no album wants to know which, and a song of an
// album with no cover wants the cover. A song that does not say who it is
// by cannot be told from others with its name, and is not asked about.
func wanted(song Song) string {
	if song.Artist == "" || song.Title == "" {
		return ""
	}
	if song.Album == "" {
		return songKey(song.Artist, song.Title)
	}
	if song.Cover == "" {
		return albumKey(albumBy(song), song.Album)
	}
	return ""
}

func albumBy(song Song) string {
	if song.AlbumArtist != "" {
		return song.AlbumArtist
	}
	return song.Artist
}

// with answers with the song as it is shown: what it says of itself, and
// from the store only what it leaves out.
func (f Found) with(song Song) Song {
	if !f.hit() {
		return song
	}
	if song.Album == "" {
		// The store's spelling, where it is the same name.
		if strings.EqualFold(song.Title, f.Title) {
			song.Title = f.Title
		}
		if strings.EqualFold(song.Artist, f.Artist) {
			song.Artist = f.Artist
		}
		song.Album, song.AlbumArtist = f.Album, f.AlbumArtist
		if song.Album != "" && song.Track == 0 {
			song.Track, song.Disc = f.Track, f.Disc
		}
	}
	if song.Cover == "" {
		song.Cover = f.Cover
	}
	if song.Year == 0 {
		song.Year = f.Year
	}
	if song.Genre == "" {
		song.Genre = f.Genre
	}
	song.Link, song.ArtistLink = f.Link, f.ArtistLink
	return song
}

// errStoreAway means the store could not be asked now. It is not the same
// as the store knowing nothing.
var errStoreAway = errors.New("the store could not be asked")

// askStore asks the question a song has, which wanted named.
func askStore(ctx context.Context, song Song) (Found, error) {
	found := Found{Asked: time.Now().UnixMilli()}
	loose := song.Album == ""
	term, entity := albumBy(song)+" "+song.Album, "album"
	if loose {
		term, entity = song.Artist+" "+song.Title, "song"
	}
	results, err := searchStore(ctx, term, entity)
	if err != nil {
		return found, err
	}
	var best *storeResult
	if loose {
		best = songAmong(results, song)
	} else if best = albumAmong(results, song); best == nil {
		// The store sells albums that its search for albums leaves out. The
		// songs of such an album are found, and say the same about it.
		time.Sleep(storePace)
		if results, err = searchStore(ctx, term, "song"); err != nil {
			return found, err
		}
		best, found.Songs = albumAmong(results, song), true
	}
	if best == nil {
		return found, nil
	}
	found.Art = strings.Replace(best.Art, "100x100bb", artSide, 1)
	found.Link, found.ArtistLink = albumPage(best.Link), best.ArtistLink
	found.Genre = clean(best.Genre)
	if len(best.Released) >= 4 {
		fmt.Sscanf(best.Released[:4], "%d", &found.Year)
	}
	if loose {
		found.Title, found.Artist = clean(best.Track), clean(best.Artist)
		// A song sold by itself is from no album, but has a cover.
		if !single.MatchString(best.Collection) {
			found.Album, found.Track, found.Disc = clean(best.Collection), best.TrackNumber, best.DiscNumber
			found.AlbumArtist = clean(best.CollectionBy)
			if found.AlbumArtist == "" {
				found.AlbumArtist = found.Artist
			}
		}
	}
	return found, nil
}

// songAmong picks the result that is the song, or nil. The album the song is
// from is better than a collection of several artists, or the song sold by
// itself.
func songAmong(results []storeResult, song Song) *storeResult {
	var best *storeResult
	for i := range results {
		result := &results[i]
		if !sameArtist(song.Artist, result.Artist) || Plain(result.Track) != Plain(song.Title) {
			continue
		}
		if result.CollectionBy == "" && !single.MatchString(result.Collection) {
			return result
		}
		if best == nil {
			best = result
		}
	}
	return best
}

// albumAmong picks the first result that is the song's album, or a song of
// that album, or nil.
func albumAmong(results []storeResult, song Song) *storeResult {
	for i := range results {
		result := &results[i]
		if Plain(result.Collection) == Plain(song.Album) && sameArtist(albumBy(song), result.Artist) {
			return result
		}
	}
	return nil
}

// albumPage is the address of an album's page. The one that comes with a
// song has the page open at that song, which i names.
func albumPage(link string) string {
	address, err := url.Parse(link)
	if err != nil {
		return link
	}
	q := address.Query()
	q.Del("i")
	address.RawQuery = q.Encode()
	return address.String()
}

func searchStore(ctx context.Context, term, entity string) ([]storeResult, error) {
	q := url.Values{}
	q.Set("term", clean(bracketed.ReplaceAllString(term, " ")))
	q.Set("media", "music")
	q.Set("entity", entity)
	q.Set("limit", "15")
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, storeEndpoint+"?"+q.Encode(), nil)
	if err != nil {
		return nil, err
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, errStoreAway
	}
	defer res.Body.Close()
	body, err := io.ReadAll(io.LimitReader(res.Body, 2<<20))
	if err != nil || res.StatusCode != http.StatusOK {
		return nil, errStoreAway
	}
	var answer struct {
		Results []storeResult `json:"results"`
	}
	if json.Unmarshal(body, &answer) != nil {
		return nil, errStoreAway
	}
	return answer.Results, nil
}

// fetchArt downloads a cover from the store.
func fetchArt(ctx context.Context, address string) ([]byte, error) {
	if !strings.HasPrefix(address, "https://") && !strings.HasPrefix(address, "http://") {
		return nil, errors.New("not an address")
	}
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, address, nil)
	if err != nil {
		return nil, err
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("the cover answered %d", res.StatusCode)
	}
	return io.ReadAll(io.LimitReader(res.Body, 20<<20))
}
