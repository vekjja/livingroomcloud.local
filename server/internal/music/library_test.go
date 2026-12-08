package music

import (
	"bytes"
	"context"
	"errors"
	"image"
	"image/color"
	"image/jpeg"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// tagged is an MP3 with ID3 tags, a cover of side pixels when side is not
// zero, and one frame of sound.
func tagged(t *testing.T, tags map[string]string, side int) []byte {
	t.Helper()
	var frames bytes.Buffer
	frame := func(id string, body []byte) {
		frames.WriteString(id)
		frames.Write([]byte{byte(len(body) >> 24), byte(len(body) >> 16), byte(len(body) >> 8), byte(len(body)), 0, 0})
		frames.Write(body)
	}
	for _, id := range []string{"TIT2", "TPE1", "TALB", "TPE2", "TRCK", "TYER"} {
		if text := tags[id]; text != "" {
			frame(id, append([]byte{0}, text...))
		}
	}
	if side > 0 {
		frame("APIC", append([]byte("\x00image/jpeg\x00\x03\x00"), picture(t, side)...))
	}
	n := frames.Len()
	out := append([]byte("ID3\x03\x00\x00"), byte(n>>21&0x7F), byte(n>>14&0x7F), byte(n>>7&0x7F), byte(n&0x7F))
	out = append(out, frames.Bytes()...)
	// 128 kbps at 44.1 kHz, and a second of it.
	return append(out, append([]byte{0xFF, 0xFB, 0x90, 0x00}, make([]byte, 16000-4)...)...)
}

func picture(t *testing.T, side int) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, side, side))
	for i := range img.Pix {
		img.Pix[i] = 200
	}
	img.Set(0, 0, color.Black)
	var out bytes.Buffer
	if err := jpeg.Encode(&out, img, nil); err != nil {
		t.Fatal(err)
	}
	return out.Bytes()
}

func put(t *testing.T, path string, body []byte) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, body, 0o644); err != nil {
		t.Fatal(err)
	}
}

// looked is the catalog after a look at the folder.
func looked(l *Library) Status {
	l.mu.Lock()
	l.looked = l.looked.Add(-lookEvery)
	l.mu.Unlock()
	l.Status()
	l.Wait()
	return l.Status()
}

func byTitle(t *testing.T, songs []Song, title string) Song {
	t.Helper()
	for _, song := range songs {
		if song.Title == title {
			return song
		}
	}
	t.Fatalf("no song called %q among %+v", title, songs)
	return Song{}
}

func TestSongsAreReadFromTheirTagsAndTheirNames(t *testing.T) {
	root, data := t.TempDir(), t.TempDir()
	put(t, filepath.Join(root, "a.mp3"), tagged(t, map[string]string{
		"TIT2": "Marching Bands of Manhattan", "TPE1": "Death Cab for Cutie", "TALB": "Plans", "TRCK": "1/11", "TYER": "2005",
	}, 1200))
	put(t, filepath.Join(root, "Low", "Things We Lost", "03 sunflower.mp3"), tagged(t, nil, 0))
	put(t, filepath.Join(root, "Low", "Things We Lost", "Folder.JPG"), picture(t, 40))
	put(t, filepath.Join(root, "Drake - Best I Ever Had - example.com.mp3"), tagged(t, nil, 0))
	put(t, filepath.Join(root, ".hidden", "no.mp3"), tagged(t, nil, 0))
	put(t, filepath.Join(root, "notes.txt"), []byte("not a song"))

	l := Open(root, data)
	if first := l.Status(); first.Looked {
		t.Fatalf("a folder nobody looked at yet says it was looked at: %+v", first)
	}
	status := looked(l)
	if len(status.Songs) != 3 || !status.Looked || status.Reading {
		t.Fatalf("status = %+v", status)
	}

	plans := byTitle(t, status.Songs, "Marching Bands of Manhattan")
	if plans.Artist != "Death Cab for Cutie" || plans.Album != "Plans" || plans.Track != 1 || plans.Year != 2005 {
		t.Errorf("tagged song = %+v", plans)
	}
	if plans.DurationMs != 1000 {
		t.Errorf("a second of sound after a long tag is %d ms", plans.DurationMs)
	}
	if !plans.Own || plans.Cover == "" {
		t.Fatalf("the cover inside the song was not found: %+v", plans)
	}
	file, err := l.Cover(plans.Cover)
	if err != nil {
		t.Fatal(err)
	}
	small, err := os.Open(file)
	if err != nil {
		t.Fatal(err)
	}
	defer small.Close()
	if facts, _, err := image.DecodeConfig(small); err != nil || facts.Width != coverSide || facts.Height != coverSide {
		t.Errorf("cover is %+v, %v", facts, err)
	}

	thumb, err := l.Thumb(plans.Cover)
	if err != nil {
		t.Fatal(err)
	}
	little, err := os.Open(thumb)
	if err != nil {
		t.Fatal(err)
	}
	defer little.Close()
	if facts, _, err := image.DecodeConfig(little); err != nil || facts.Width != thumbSide {
		t.Errorf("thumb is %+v, %v", facts, err)
	}

	sunflower := byTitle(t, status.Songs, "Sunflower")
	if sunflower.Artist != "Low" || sunflower.Album != "Things We Lost" || sunflower.Track != 3 {
		t.Errorf("song named by its folders = %+v", sunflower)
	}
	if sunflower.Own || sunflower.Cover == "" {
		t.Errorf("the picture in the folder is not its cover: %+v", sunflower)
	}
	if _, err := l.Cover(sunflower.Cover); err != nil {
		t.Errorf("cover from the folder: %v", err)
	}

	drake := byTitle(t, status.Songs, "Best I Ever Had")
	if drake.Artist != "Drake" || drake.Album != "" || drake.Cover != "" {
		t.Errorf("song named by its file = %+v", drake)
	}
	if _, err := l.Cover("../../etc/passwd"); err == nil {
		t.Error("a cover that is no cover was found")
	}
}

func TestTheCatalogIsKeptAndFollowsTheFolder(t *testing.T) {
	root, data := t.TempDir(), t.TempDir()
	stays, goes := filepath.Join(root, "Stays.mp3"), filepath.Join(root, "Goes.mp3")
	put(t, stays, tagged(t, map[string]string{"TIT2": "Stays"}, 0))
	put(t, goes, tagged(t, map[string]string{"TIT2": "Goes"}, 0))
	looked(Open(root, data))

	// The next start knows the songs before it has looked.
	l := Open(root, data)
	if status := l.Status(); len(status.Songs) != 2 || !status.Looked {
		t.Fatalf("after a restart: %+v", status)
	}
	l.Wait()

	if err := os.Remove(goes); err != nil {
		t.Fatal(err)
	}
	put(t, filepath.Join(root, "New.mp3"), tagged(t, map[string]string{"TIT2": "New"}, 0))
	status := looked(l)
	if len(status.Songs) != 2 {
		t.Fatalf("songs = %+v", status.Songs)
	}
	byTitle(t, status.Songs, "New")
	byTitle(t, status.Songs, "Stays")
}

func TestNamesOfFiles(t *testing.T) {
	for rel, want := range map[string]Song{
		"Artist - Title.mp3":                      {Artist: "Artist", Title: "Title"},
		"eve - love is blind - d1designs.com.mp3": {Artist: "Eve", Title: "Love Is Blind"},
		"Mix/Artist - Title.mp3":                  {Artist: "Artist", Album: "Mix", Title: "Title"},
		"Artist/Artist - Title.mp3":               {Artist: "Artist", Title: "Title"},
		"Artist/Album/01 - Title.mp3":             {Artist: "Artist", Album: "Album", Title: "Title", Track: 1},
		"Artist/Album/12. Title.mp3":              {Artist: "Artist", Album: "Album", Title: "Title", Track: 12},
		"Artist/Album/07_some_song.mp3":           {Artist: "Artist", Album: "Album", Title: "Some Song", Track: 7},
		"Artist/99 Problems.mp3":                  {Artist: "Artist", Title: "99 Problems"},
		"Artist/50-50.mp3":                        {Artist: "Artist", Title: "50-50"},
		"1979.mp3":                                {Title: "1979"},
		"Turn The Radio Off/01 Sell Out.mp3":      {Album: "Turn The Radio Off", Title: "Sell Out", Track: 1},
		// Names as they are downloaded.
		"Mazzy Star - So Tonight That I Might See/Mazzy Star - So Tonight That I Might See (1993) - Disc 1 - Track 10 - Fade Into You.mp3": {
			Artist: "Mazzy Star", Album: "So Tonight That I Might See", Title: "Fade Into You", Track: 10, Disc: 1, Year: 1993,
		},
		"Nirvana - Nevermind (1991) [MP3 320] 88/02. In Bloom.mp3": {Artist: "Nirvana", Album: "Nevermind", Title: "In Bloom", Track: 2, Year: 1991},
		"Nirvana - Bleach (20th Anniversary Edition) [FLAC] 88/14. Intro (Live).flac": {
			Artist: "Nirvana", Album: "Bleach (20th Anniversary Edition)", Title: "Intro (Live)", Track: 14,
		},
		"Sneaker Pimps - 1996 - Becoming X/03 - 6 Underground.flac": {Artist: "Sneaker Pimps", Album: "Becoming X", Title: "6 Underground", Track: 3, Year: 1996},
		"[Punk Rock, Ska] Less Than Jake - Discography 1995-2024 FLAC (Jamal The Moroccan)/1996 - Losing Streak/01 - Automatic.flac": {
			Artist: "Less Than Jake", Album: "Losing Streak", Title: "Automatic", Track: 1, Year: 1996,
		},
		"Poe Hello 1995 FLAC+CUE (RLG)/05 Angry Johnny.flac": {Album: "Poe Hello", Title: "Angry Johnny", Track: 5, Year: 1995},
		"Hello/Hello - 04 - That Day.flac":                   {Album: "Hello", Title: "That Day", Track: 4},
	} {
		if got := fromName(filepath.FromSlash(rel)); got != want {
			t.Errorf("%s: got %+v, want %+v", rel, got, want)
		}
	}
}

// A song that is still downloading has no tags to read yet and stops in the
// middle. It is in the library once its file is whole.
func TestASongIsLeftOutWhileItDownloads(t *testing.T) {
	root, data := t.TempDir(), t.TempDir()
	whole, partial := filepath.Join(root, "Album", "01 Whole.mp3"), filepath.Join(root, "Album", "02 Partial.mp3")
	put(t, whole, tagged(t, map[string]string{"TIT2": "Whole"}, 0))
	put(t, partial, make([]byte, 16000))
	l := Open(root, data)
	downloading, away := []string{partial}, false
	l.Downloading = func(context.Context) ([]string, error) {
		if away {
			return nil, errors.New("no answer")
		}
		return downloading, nil
	}
	if songs := looked(l).Songs; len(songs) != 1 || songs[0].Title != "Whole" {
		t.Fatalf("while it downloads: %+v", songs)
	}

	// When the downloads cannot be asked about, nothing new is taken, and
	// what was there stays.
	put(t, partial, tagged(t, map[string]string{"TIT2": "Partial"}, 0))
	downloading, away = nil, true
	if songs := looked(l).Songs; len(songs) != 1 {
		t.Fatalf("with the downloads away: %+v", songs)
	}
	away = false
	songs := looked(l).Songs
	if len(songs) != 2 {
		t.Fatalf("once it is whole: %+v", songs)
	}
	byTitle(t, songs, "Partial")
}

func TestLikedSongsAndPlaylistsAreKept(t *testing.T) {
	root, data := t.TempDir(), t.TempDir()
	one, two := filepath.Join(root, "One.mp3"), filepath.Join(root, "Two.mp3")
	put(t, one, tagged(t, nil, 0))
	put(t, two, tagged(t, nil, 0))
	l := Open(root, data)
	looked(l)

	for _, path := range []string{one, two, one} {
		if err := l.Like(path, true); err != nil {
			t.Fatal(err)
		}
	}
	if err := l.Like(filepath.Join(root, "Nothing.mp3"), true); err == nil {
		t.Error("a song that is not there was liked")
	}
	if _, err := l.NewPlaylist("  ", nil); err == nil {
		t.Error("a playlist with no name was made")
	}
	list, err := l.NewPlaylist(" Road  trip ", []string{one})
	if err != nil || list.Name != "Road trip" || len(list.Songs) != 1 {
		t.Fatalf("playlist = %+v, %v", list, err)
	}
	if added, err := l.AddToPlaylist(list.ID, []string{one, two, "/elsewhere.mp3"}); err != nil || added != 1 {
		t.Fatalf("added %d, %v", added, err)
	}
	if err := l.RenamePlaylist(list.ID, "Long drive"); err != nil {
		t.Fatal(err)
	}
	if err := l.RemoveFromPlaylist(list.ID, one); err != nil {
		t.Fatal(err)
	}
	if err := l.NotePlayed(one); err != nil {
		t.Fatal(err)
	}
	if err := l.NotePlayed(two); err != nil {
		t.Fatal(err)
	}
	if err := l.NotePlayed(one); err != nil {
		t.Fatal(err)
	}

	// All of it is there after a restart.
	kept := Open(root, data).Kept()
	if len(kept.Liked) != 2 || kept.Liked[0] != one || kept.Liked[1] != two {
		t.Errorf("liked = %v", kept.Liked)
	}
	if len(kept.Playlists) != 1 || kept.Playlists[0].Name != "Long drive" || len(kept.Playlists[0].Songs) != 1 || kept.Playlists[0].Songs[0] != two {
		t.Errorf("playlists = %+v", kept.Playlists)
	}
	if len(kept.Recent) != 2 || kept.Recent[0].Path != one || kept.Recent[1].Path != two {
		t.Errorf("recent = %+v", kept.Recent)
	}

	if err := l.Like(one, false); err != nil {
		t.Fatal(err)
	}
	if err := l.DeletePlaylist(list.ID); err != nil {
		t.Fatal(err)
	}
	if err := l.DeletePlaylist(list.ID); err == nil {
		t.Error("a playlist was deleted twice")
	}
	if kept := l.Kept(); len(kept.Liked) != 1 || len(kept.Playlists) != 0 {
		t.Errorf("after taking them away: %+v", kept)
	}
}

// store stands in for the iTunes Search API: it answers every search with
// results, and serves one cover. It counts the searches.
func store(t *testing.T, results string) (asked *int) {
	t.Helper()
	asked = new(int)
	var address string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/art/600x600bb.jpg" {
			w.Write(picture(t, 700))
			return
		}
		*asked++
		io.WriteString(w, strings.ReplaceAll(results, "ART", address+"/art/100x100bb.jpg"))
	}))
	address = server.URL
	t.Cleanup(server.Close)
	endpoint, pace := storeEndpoint, storePace
	storeEndpoint, storePace = server.URL, 0
	t.Cleanup(func() { storeEndpoint, storePace = endpoint, pace })
	return asked
}

func TestTheStoreIsAskedForWhatASongLeavesOut(t *testing.T) {
	asked := store(t, `{"results": [
		{"artistName": "Various Artists", "collectionName": "Hits", "trackName": "Best I Ever Had", "collectionArtistName": "Various Artists"},
		{"artistName": "Drake", "collectionName": "Best I Ever Had - Single", "trackName": "Best I Ever Had", "artworkUrl100": "ART"},
		{"artistName": "Drake", "collectionName": "So Far Gone", "trackName": "Best I Ever Had (Explicit)", "trackNumber": 4, "discNumber": 1,
		 "artworkUrl100": "ART", "releaseDate": "2009-09-15T07:00:00Z", "primaryGenreName": "Hip-Hop/Rap",
		 "collectionViewUrl": "https://music.example/album", "artistViewUrl": "https://music.example/artist"}
	]}`)
	root, data := t.TempDir(), t.TempDir()
	put(t, filepath.Join(root, "drake - best i ever had.mp3"), tagged(t, nil, 0))
	// These say enough about themselves, and are not asked about.
	put(t, filepath.Join(root, "whole.mp3"), tagged(t, map[string]string{"TIT2": "Whole", "TPE1": "Somebody", "TALB": "Complete"}, 300))
	put(t, filepath.Join(root, "nameless.mp3"), tagged(t, nil, 0))

	l := Open(root, data)
	l.Lookup = true
	status := looked(l)
	song := byTitle(t, status.Songs, "Best I Ever Had")
	if song.Artist != "Drake" || song.Album != "So Far Gone" || song.AlbumArtist != "Drake" || song.Track != 4 || song.Year != 2009 || song.Genre != "Hip-Hop/Rap" {
		t.Errorf("song = %+v", song)
	}
	if song.Link != "https://music.example/album" || song.ArtistLink != "https://music.example/artist" {
		t.Errorf("links = %q, %q", song.Link, song.ArtistLink)
	}
	if song.Cover == "" {
		t.Fatal("the cover from the store was not kept")
	}
	if _, err := l.Cover(song.Cover); err != nil {
		t.Errorf("cover: %v", err)
	}
	if *asked != 1 {
		t.Errorf("the store was asked %d times for one song", *asked)
	}

	// The answer is kept: after a restart it shows at once and is not asked for again.
	again := Open(root, data)
	again.Lookup = true
	if song := byTitle(t, again.Status().Songs, "Best I Ever Had"); song.Album != "So Far Gone" {
		t.Errorf("after a restart: %+v", song)
	}
	looked(again)
	if *asked != 1 {
		t.Errorf("the store was asked again: %d times", *asked)
	}
}

func TestAnAlbumWithNoCoverGetsOneFromTheStore(t *testing.T) {
	asked := store(t, `{"results": [
		{"artistName": "Somebody Else", "collectionName": "Plans", "artworkUrl100": "ART"},
		{"artistName": "Death Cab for Cutie", "collectionName": "Plans (Deluxe Edition)", "artworkUrl100": "ART", "releaseDate": "2005-08-30T07:00:00Z",
		 "collectionViewUrl": "https://music.example/plans"}
	]}`)
	root, data := t.TempDir(), t.TempDir()
	for _, title := range []string{"Soul Meets Body", "Summer Skin"} {
		put(t, filepath.Join(root, title+".mp3"), tagged(t, map[string]string{"TIT2": title, "TPE1": "Death Cab For Cutie", "TALB": "Plans"}, 0))
	}
	l := Open(root, data)
	l.Lookup = true
	status := looked(l)
	one, two := byTitle(t, status.Songs, "Soul Meets Body"), byTitle(t, status.Songs, "Summer Skin")
	if one.Cover == "" || one.Cover != two.Cover || one.Year != 2005 || one.Link != "https://music.example/plans" {
		t.Errorf("songs = %+v, %+v", one, two)
	}
	// What the song says of itself stays as it is.
	if one.Artist != "Death Cab For Cutie" || one.Album != "Plans" {
		t.Errorf("the store changed what the song says: %+v", one)
	}
	if *asked != 1 {
		t.Errorf("the store was asked %d times for one album", *asked)
	}
}

func TestAStoreThatKnowsNothingOrIsAwayChangesNothing(t *testing.T) {
	asked := store(t, `{"results": []}`)
	root, data := t.TempDir(), t.TempDir()
	put(t, filepath.Join(root, "Nobody - Nothing.mp3"), tagged(t, nil, 0))
	l := Open(root, data)
	l.Lookup = true
	if song := byTitle(t, looked(l).Songs, "Nothing"); song.Artist != "Nobody" || song.Album != "" || song.Cover != "" {
		t.Errorf("song = %+v", song)
	}
	looked(l)
	if *asked != 1 {
		t.Errorf("a question with no answer was asked %d times", *asked)
	}

	// A store that does not answer is left alone for a while, and asked later.
	storeEndpoint = "http://127.0.0.1:1"
	put(t, filepath.Join(root, "Other - Song.mp3"), tagged(t, nil, 0))
	looked(l)
	if l.leaveUntil.Before(time.Now()) {
		t.Error("a store that is away is not left alone")
	}
	if _, kept := l.answers[songKey("Other", "Song")]; kept {
		t.Error("no answer was kept as an answer")
	}
}
