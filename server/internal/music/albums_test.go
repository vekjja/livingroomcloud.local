package music

import (
	"path/filepath"
	"testing"
)

// The songs of one album's folder name it in many ways, and are one album.
func TestAFolderOfOneAlbumIsOneAlbum(t *testing.T) {
	in := func(folder string, songs ...Song) []Song {
		for i := range songs {
			songs[i].Path = filepath.Join("/Music", folder, songs[i].Title+".mp3")
		}
		return songs
	}
	albums := func(songs []Song) map[string]int {
		tidyAlbums(songs, nil)
		out := map[string]int{}
		for _, song := range songs {
			out[song.Album]++
		}
		return out
	}
	same := func(name string, got, want map[string]int) {
		t.Helper()
		if len(got) != len(want) {
			t.Errorf("%s: %v, want %v", name, got, want)
			return
		}
		for album, n := range want {
			if got[album] != n {
				t.Errorf("%s: %v, want %v", name, got, want)
				return
			}
		}
	}

	same("spellings", albums(in("Blink 182 - New Album",
		Song{Title: "a", Album: "Blink 182", Track: 1}, Song{Title: "b", Album: "Blink 182", Track: 2}, Song{Title: "c", Album: "Blink-182", Track: 3},
	)), map[string]int{"Blink 182": 3})

	same("a name that was cut off", albums(in("The Places You Have Come to Fear The Most",
		Song{Title: "a", Album: "The Places You Have Come to Fear The Most", Track: 1},
		Song{Title: "b", Album: "The Places You Have Come to Fear The Most", Track: 2},
		// The same track again, as a second copy of the album would be.
		Song{Title: "c", Album: "The Places You have Come To fe", Track: 2},
	)), map[string]int{"The Places You Have Come to Fear The Most": 3})

	same("a website and no album", albums(in("Infected Mushroom - Legend Of The Black Shawarma",
		Song{Title: "a", Album: "Legend Of The Black Shawarma", Track: 1}, Song{Title: "b", Album: "Legend Of The Black Shawarma", Track: 2},
		Song{Title: "c", Album: "http://vepl.fr"}, Song{Title: "d"},
	)), map[string]int{"Legend Of The Black Shawarma": 4})

	same("the folder's name beside the album's", albums(in("2003 How The West Was Won",
		Song{Title: "a", Album: "2003 How The West Was Won", Track: 1}, Song{Title: "b", Album: "2003 How The West Was Won", Track: 2}, Song{Title: "c", Album: "2003 How The West Was Won", Track: 3},
		Song{Title: "d", Album: "How the West Was Won", Track: 4},
	)), map[string]int{"How the West Was Won": 4})

	// Two albums whose names begin alike each have a first track, and stay two.
	same("two albums", albums(in("Guns N' Roses",
		Song{Title: "a", Album: "Use Your Illusion I", Track: 1}, Song{Title: "b", Album: "Use Your Illusion I", Track: 2},
		Song{Title: "c", Album: "Use Your Illusion II", Track: 1}, Song{Title: "d", Album: "Use Your Illusion II", Track: 2},
	)), map[string]int{"Use Your Illusion I": 2, "Use Your Illusion II": 2})

	// In a folder of loose songs nothing is anybody's album but its own, and a
	// website is no album.
	same("loose songs", albums(in("Singles",
		Song{Title: "a", Album: "Some Hearts"}, Song{Title: "b", Album: "Louder Now"}, Song{Title: "c", Album: "www.example.com"}, Song{Title: "d"},
	)), map[string]int{"Some Hearts": 1, "Louder Now": 1, "": 2})

	// One song that names an album does not make a folder of loose songs its
	// album.
	same("mostly loose", albums(in("Downloads",
		Song{Title: "a", Album: "Plans"}, Song{Title: "b"}, Song{Title: "c"}, Song{Title: "d"},
	)), map[string]int{"Plans": 1, "": 3})

	// The discs of an album are one folder.
	discs := []Song{
		{Path: "/Music/The Wall/CD 1/a.mp3", Album: "The Wall", Track: 1},
		{Path: "/Music/The Wall/CD 2/b.mp3", Album: "The Wall", Track: 1, Disc: 2},
		{Path: "/Music/The Wall/CD 2/c.mp3"},
	}
	same("discs", albums(discs), map[string]int{"The Wall": 3})

	// A name somebody gave by hand stays.
	fixed := in("Record", Song{Title: "a", Album: "Record"}, Song{Title: "b", Album: "Record"}, Song{Title: "c", Album: "Mine"})
	tidyAlbums(fixed, func(path string) bool { return filepath.Base(path) == "c.mp3" })
	if fixed[2].Album != "Mine" {
		t.Errorf("a name given by hand became %q", fixed[2].Album)
	}

	// One that joins the folder's album is by its artist.
	joined := in("Record", Song{Title: "a", Album: "Record", AlbumArtist: "Band"}, Song{Title: "b", Album: "Record", AlbumArtist: "Band"}, Song{Title: "c", Artist: "Guest"})
	tidyAlbums(joined, nil)
	if joined[2].Album != "Record" || joined[2].AlbumArtist != "Band" {
		t.Errorf("the song that joined is %+v", joined[2])
	}
}

// The picture in a folder is the cover of the album the folder is of, and
// of nothing in a folder of many.
func TestAFolderPictureIsOneAlbumsCover(t *testing.T) {
	songs := []Song{
		{Path: "/Music/Record/a.mp3", Album: "Record"},
		{Path: "/Music/Record/b.mp3", Album: "Record"},
		{Path: "/Music/Record/b2.mp3", Album: "Record"},
		{Path: "/Music/Record/c.mp3"},
		{Path: "/Music/Record/d.mp3", Album: "Another"},
		{Path: "/Music/Mix/e.mp3", Album: "One"},
		{Path: "/Music/Mix/f.mp3", Album: "Two"},
		{Path: "/Music/Mix/g.mp3", Album: "Three"},
		{Path: "/Music/Loose/h.mp3"},
		{Path: "/Music/Loose/i.mp3"},
	}
	want := []bool{true, true, true, true, false, false, false, false, true, true}
	for i, theirs := range folderCovers(songs) {
		if theirs != want[i] {
			t.Errorf("%s: the folder's picture is its cover: %v, want %v", songs[i].Path, theirs, want[i])
		}
	}
}

// Read from the folder itself: a picture in a folder of songs from many
// albums is on none of them, and the songs of one album's folder are under
// one name, with the folder's picture.
func TestAMixedFolderHasNoCoverOfItsOwn(t *testing.T) {
	root, data := t.TempDir(), t.TempDir()
	song := func(folder, file, title, album string) {
		put(t, filepath.Join(root, folder, file), tagged(t, map[string]string{"TIT2": title, "TPE1": "Somebody", "TALB": album}, 0))
	}
	song("Mix", "a.mp3", "Mixed One", "Some Hearts")
	song("Mix", "b.mp3", "Mixed Two", "Louder Now")
	song("Mix", "c.mp3", "Mixed Three", "So Far Gone")
	put(t, filepath.Join(root, "Mix", "folder.jpg"), picture(t, 40))
	song("Blink 182 - New Album", "01.mp3", "Feeling This", "Blink 182")
	song("Blink 182 - New Album", "02.mp3", "Obvious", "Blink 182")
	song("Blink 182 - New Album", "03.mp3", "I Miss You", "Blink-182")
	put(t, filepath.Join(root, "Blink 182 - New Album", "cover.jpg"), picture(t, 40))

	l := opened(t, root, data)
	status := looked(l)
	for _, title := range []string{"Mixed One", "Mixed Two", "Mixed Three"} {
		if got := byTitle(t, status.Songs, title); got.Cover != "" {
			t.Errorf("%s has the picture of its folder for a cover: %+v", title, got)
		}
	}
	for _, title := range []string{"Feeling This", "Obvious", "I Miss You"} {
		got := byTitle(t, status.Songs, title)
		if got.Album != "Blink 182" || got.Cover == "" {
			t.Errorf("%s is %+v", title, got)
		}
	}
}
