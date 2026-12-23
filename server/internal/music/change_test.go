package music

import (
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

func exists(path string) bool {
	_, err := os.Stat(path)
	return err == nil
}

// titles is the songs that are listed, by name.
func titles(status Status) []string {
	out := []string{}
	for _, song := range status.Songs {
		out = append(out, song.Title)
	}
	return out
}

func TestMusicOnADriveComesAndGoesWithIt(t *testing.T) {
	root, drive, data := t.TempDir(), t.TempDir(), t.TempDir()
	put(t, filepath.Join(root, "a.mp3"), tagged(t, map[string]string{"TIT2": "Here", "TPE1": "Low"}, 0))
	onDrive := filepath.Join(drive, "Low", "Drums", "01 There.mp3")
	put(t, onDrive, tagged(t, map[string]string{"TIT2": "There", "TPE1": "Low", "TALB": "Drums"}, 0))
	// A song with no tags is named after the folders in its music folder.
	put(t, filepath.Join(drive, "Mimi", "Alone", "02 Quiet.mp3"), tagged(t, nil, 0))

	l := opened(t, root, data)
	plugged := []string{drive}
	l.Drives = func() []string { return plugged }
	status := looked(l)
	if got := titles(status); len(got) != 3 {
		t.Fatalf("with the drive: %v", got)
	}
	if quiet := byTitle(t, status.Songs, "Quiet"); quiet.Artist != "Mimi" || quiet.Album != "Alone" {
		t.Fatalf("a song named by its folders: %+v", quiet)
	}
	if err := l.Like(onDrive, true); err != nil {
		t.Fatal(err)
	}

	// Without the drive its songs are not in the library. What is known of
	// them is kept, also when the server starts again meanwhile.
	plugged = nil
	if got := titles(looked(l)); !reflect.DeepEqual(got, []string{"Here"}) {
		t.Fatalf("without the drive: %v", got)
	}
	l = opened(t, root, data)
	l.Drives = func() []string { return plugged }
	if got := titles(looked(l)); !reflect.DeepEqual(got, []string{"Here"}) {
		t.Fatalf("after a restart without the drive: %v", got)
	}
	if kept := l.Kept(); len(kept.Liked) != 1 {
		t.Fatalf("liked = %v", kept.Liked)
	}

	// Back again it is not read again: a song with tags that now say another
	// thing, and the size and time it had, is as it was.
	info, err := os.Stat(onDrive)
	if err != nil {
		t.Fatal(err)
	}
	put(t, onDrive, tagged(t, map[string]string{"TIT2": "Other", "TPE1": "Low", "TALB": "Drums"}, 0))
	if err := os.Chtimes(onDrive, info.ModTime(), info.ModTime()); err != nil {
		t.Fatal(err)
	}
	plugged = []string{drive}
	if err := os.Truncate(onDrive, info.Size()); err != nil {
		t.Fatal(err)
	}
	if err := os.Chtimes(onDrive, info.ModTime(), info.ModTime()); err != nil {
		t.Fatal(err)
	}
	byTitle(t, looked(l).Songs, "There")
}

func TestDeletingAnAlbumTakesItsFolderAlong(t *testing.T) {
	root, data := t.TempDir(), t.TempDir()
	album := filepath.Join(root, "Low", "Drums")
	one, two := filepath.Join(album, "01 One.mp3"), filepath.Join(album, "CD2", "02 Two.mp3")
	other := filepath.Join(root, "Mimi", "Alone", "01 Alone.mp3")
	noted := filepath.Join(root, "Mixed", "01 Mixed.mp3")
	for _, path := range []string{one, two, other, noted} {
		put(t, path, tagged(t, nil, 0))
	}
	put(t, filepath.Join(album, "cover.jpg"), picture(t, 40))
	put(t, filepath.Join(album, "rip.log"), []byte("log"))
	put(t, filepath.Join(album, ".DS_Store"), []byte("x"))
	put(t, filepath.Join(root, "Mixed", "my thesis.pdf"), []byte("mine"))
	outside := filepath.Join(t.TempDir(), "outside.mp3")
	put(t, outside, tagged(t, nil, 0))

	l := opened(t, root, data)
	looked(l)
	if err := l.Like(one, true); err != nil {
		t.Fatal(err)
	}
	if err := l.NotePlayed(two); err != nil {
		t.Fatal(err)
	}
	list, err := l.NewPlaylist("Both", []string{one, other, two})
	if err != nil {
		t.Fatal(err)
	}

	// Only songs of the library are deleted, whatever was asked for.
	var problem Problem
	if _, err := l.Delete([]string{outside, filepath.Join(album, "cover.jpg"), "/etc/hosts"}); !errors.As(err, &problem) {
		t.Fatalf("what is not a song: %v", err)
	}
	if !exists(outside) || !exists(filepath.Join(album, "cover.jpg")) {
		t.Fatal("a file that is not a song of the library was deleted")
	}

	// One song of it leaves the rest where it is.
	if n, err := l.Delete([]string{two}); n != 1 || err != nil {
		t.Fatalf("one song: %d, %v", n, err)
	}
	if exists(filepath.Join(album, "CD2")) || !exists(one) || !exists(filepath.Join(album, "cover.jpg")) {
		t.Fatal("after deleting one song")
	}
	// The last one takes the folder along, and the artist's, which is empty.
	if n, err := l.Delete([]string{one, noted}); n != 2 || err != nil {
		t.Fatalf("the rest: %d, %v", n, err)
	}
	if exists(filepath.Join(root, "Low")) || !exists(root) || !exists(other) {
		t.Fatal("the folders after deleting the album")
	}
	if !exists(filepath.Join(root, "Mixed", "my thesis.pdf")) {
		t.Fatal("a file that did not come with the songs was deleted")
	}
	if got := titles(l.Status()); !reflect.DeepEqual(got, []string{"Alone"}) {
		t.Fatalf("songs = %v", got)
	}
	kept := l.Kept()
	if len(kept.Liked) != 0 || len(kept.Recent) != 0 || !reflect.DeepEqual(kept.Playlists[0].Songs, []string{other}) || kept.Playlists[0].ID != list.ID {
		t.Fatalf("kept = %+v", kept)
	}
	if got := titles(looked(opened(t, root, data))); !reflect.DeepEqual(got, []string{"Alone"}) {
		t.Fatalf("after a restart: %v", got)
	}
}

func TestNamesArePutRight(t *testing.T) {
	root, data := t.TempDir(), t.TempDir()
	one, two, guest := filepath.Join(root, "1.mp3"), filepath.Join(root, "2.mp3"), filepath.Join(root, "3.mp3")
	put(t, one, tagged(t, map[string]string{"TIT2": "One", "TPE1": "Beetles", "TALB": "Abby Road", "TRCK": "1"}, 0))
	put(t, two, tagged(t, map[string]string{"TIT2": "Too", "TPE1": "Beetles", "TALB": "Abby Road", "TRCK": "2"}, 0))
	put(t, guest, tagged(t, map[string]string{"TIT2": "Three", "TPE1": "Billy", "TPE2": "Beetles", "TALB": "Abby Road", "TRCK": "3"}, 0))
	l := opened(t, root, data)
	looked(l)

	if err := l.Rename([]string{one, two, guest}, Edit{Album: " Abbey  Road ", Artist: "The Beatles", Year: 1969}); err != nil {
		t.Fatal(err)
	}
	if err := l.Rename([]string{two}, Edit{Title: "Two"}); err != nil {
		t.Fatal(err)
	}
	check := func(songs []Song) {
		t.Helper()
		for title, artist := range map[string]string{"One": "The Beatles", "Two": "The Beatles", "Three": "Billy"} {
			song := byTitle(t, songs, title)
			if song.Artist != artist || song.AlbumArtist != "The Beatles" || song.Album != "Abbey Road" || song.Year != 1969 {
				t.Errorf("%s = %+v", title, song)
			}
		}
	}
	check(l.Status().Songs)
	l.Wait()
	// They hold after a restart, and the tags are as they were.
	again := opened(t, root, data)
	check(looked(again).Songs)
	if song, _ := again.song(one); song.Album != "Abby Road" {
		t.Errorf("the song itself says %q", song.Album)
	}

	for name, err := range map[string]error{
		"two titles at once":  l.Rename([]string{one, two}, Edit{Title: "Both"}),
		"no such song":        l.Rename([]string{"/nowhere.mp3"}, Edit{Title: "Nothing"}),
		"a year from nowhere": l.Rename([]string{one}, Edit{Year: 12345}),
	} {
		var problem Problem
		if !errors.As(err, &problem) {
			t.Errorf("%s: %v", name, err)
		}
	}
}

func TestAPlaylistIsArranged(t *testing.T) {
	root, data := t.TempDir(), t.TempDir()
	var songs []string
	for _, name := range []string{"a", "b", "c", "d"} {
		path := filepath.Join(root, name+".mp3")
		put(t, path, tagged(t, map[string]string{"TIT2": name, "TPE1": "Low"}, 0))
		songs = append(songs, path)
	}
	a, b, c, d := songs[0], songs[1], songs[2], songs[3]
	l := opened(t, root, data)
	looked(l)
	list, err := l.NewPlaylist("Order", []string{a, b, c})
	if err != nil {
		t.Fatal(err)
	}
	// One that is not on it is not put on by this, and one that was left out
	// stays on, at the end.
	if err := l.ArrangePlaylist(list.ID, []string{c, d, a, c}); err != nil {
		t.Fatal(err)
	}
	if got := l.Kept().Playlists[0].Songs; !reflect.DeepEqual(got, []string{c, a, b}) {
		t.Fatalf("songs = %v", got)
	}
}

func TestListenedCountsWhatWasPlayedLastAndMost(t *testing.T) {
	root, data := t.TempDir(), t.TempDir()
	song := func(name, artist, albumArtist string) string {
		path := filepath.Join(root, name+".mp3")
		put(t, path, tagged(t, map[string]string{"TIT2": name, "TPE1": artist, "TPE2": albumArtist, "TALB": "On " + name}, 0))
		return path
	}
	low, mimi, mixed, liked := song("low", "Low", ""), song("mimi", "Mimi", ""), song("mixed", "Guest", "Various Artists"), song("liked", "Dylan", "")
	song("never", "Never", "")
	l := opened(t, root, data)
	looked(l)
	for _, path := range []string{mixed, low, low, low, mimi} {
		if err := l.NotePlayed(path); err != nil {
			t.Fatal(err)
		}
	}
	if err := l.Like(liked, true); err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, artist := range l.Listened() {
		names = append(names, artist.Artist)
	}
	if !reflect.DeepEqual(names, []string{"Low", "Mimi", "Guest", "Dylan"}) {
		t.Fatalf("listened = %v", names)
	}
	if recent := l.Kept().Recent; recent[1].Path != low || recent[1].Times != 3 {
		t.Fatalf("recent = %+v", recent)
	}
}
