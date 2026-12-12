package music

import (
	"io/fs"
	"log/slog"
	"os"
	"path/filepath"
	"slices"
	"strings"
)

// Edit is what somebody put right about a song: its name, who it is by, or
// what it is on. The file and its tags stay as they are. What is empty is as
// the song says.
type Edit struct {
	Title       string `json:"title,omitempty"`
	Artist      string `json:"artist,omitempty"`
	Album       string `json:"album,omitempty"`
	AlbumArtist string `json:"albumArtist,omitempty"`
	Year        int    `json:"year,omitempty"`
}

func (e Edit) with(song Song) Song {
	if e.Title != "" {
		song.Title = e.Title
	}
	if e.Artist != "" {
		song.Artist = e.Artist
	}
	if e.Album != "" {
		song.Album = e.Album
	}
	if e.AlbumArtist != "" {
		song.AlbumArtist = e.AlbumArtist
	}
	if e.Year != 0 {
		song.Year = e.Year
	}
	return song
}

// Rename puts right what songs are called. A title is for one song, as no
// two of an album are called the same. Album, artist and year are for all of
// them. What is empty stays.
//
// The artist given with a title is who that song is by. Without one it is
// who the album is by, and each song of it but a guest's.
func (l *Library) Rename(paths []string, to Edit) error {
	to = Edit{Title: clean(to.Title), Artist: clean(to.Artist), Album: clean(to.Album), Year: to.Year}
	for _, name := range []string{to.Title, to.Artist, to.Album} {
		if len([]rune(name)) > longestTag {
			return Problem("That name is too long")
		}
	}
	if to.Year < 0 || to.Year > 9999 {
		return Problem("That is not a year")
	}
	if to.Title != "" && len(paths) != 1 {
		return Problem("Songs are named one at a time")
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	shown := make(map[string]Song, len(l.list))
	for _, song := range l.list {
		shown[song.Path] = song
	}
	next := make(map[string]Edit, len(l.edits)+len(paths))
	for path, edit := range l.edits {
		next[path] = edit
	}
	found := false
	for _, path := range paths {
		song, ok := shown[path]
		if !ok {
			continue
		}
		found = true
		edit := next[path]
		if to.Title != "" {
			edit.Title = to.Title
		}
		if to.Album != "" {
			edit.Album = to.Album
		}
		if to.Year != 0 {
			edit.Year = to.Year
		}
		if to.Artist != "" {
			if to.Title != "" || strings.EqualFold(song.Artist, albumBy(song)) {
				edit.Artist = to.Artist
			}
			if to.Title == "" && (song.Album != "" || edit.Album != "") {
				edit.AlbumArtist = to.Artist
			}
		}
		next[path] = edit
	}
	if !found {
		return Problem("Those songs are not in the library")
	}
	if err := writeJSON(filepath.Join(l.data, "edits.json"), next); err != nil {
		slog.Warn("🎵 could not keep the names", "err", err)
		return Problem("Could not save that")
	}
	l.edits = next
	l.list = l.shown(l.songs)
	// The store may know a cover under the new name. It is asked after the
	// next look at the folder, which is due now.
	l.soon = true
	return nil
}

// What comes with the songs of an album and is of no use without them: their
// pictures, and the files that a ripper or a download adds.
var besideSongs = map[string]bool{
	".jpg": true, ".jpeg": true, ".png": true, ".gif": true, ".webp": true, ".bmp": true,
	".cue": true, ".log": true, ".nfo": true, ".m3u": true, ".m3u8": true, ".pls": true,
	".sfv": true, ".md5": true, ".ffp": true, ".accurip": true, ".lrc": true, ".url": true,
}

// Files that a computer leaves in every folder it opens.
var litter = map[string]bool{".ds_store": true, "thumbs.db": true, "desktop.ini": true}

// onlyLeftovers reports whether nothing is in a folder, or in the folders in
// it, but what came with songs that have gone, or are about to.
func onlyLeftovers(dir string, going map[string]bool) bool {
	only := true
	err := filepath.WalkDir(dir, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() || going[path] {
			return nil
		}
		name := strings.ToLower(d.Name())
		if !litter[name] && !strings.HasPrefix(name, "._") && !besideSongs[filepath.Ext(name)] {
			only = false
			return fs.SkipAll
		}
		return nil
	})
	return err == nil && only
}

// Delete removes songs for good: their files, and their places among the
// liked songs and on the playlists. A folder that is left with nothing but
// what came with them goes too. It answers how many songs were deleted.
func (l *Library) Delete(paths []string) (int, error) {
	gone := map[string]bool{}
	folders := map[string]bool{}
	var failed error
	for _, path := range paths {
		// Only a song of the catalog is deleted, whatever was asked for.
		l.mu.Lock()
		known := l.known(path)
		l.mu.Unlock()
		if !known {
			continue
		}
		if err := os.Remove(path); err != nil && !os.IsNotExist(err) {
			slog.Warn("🎵 could not delete the song", "path", path, "err", err)
			failed = err
			continue
		}
		gone[path] = true
		folders[filepath.Dir(path)] = true
	}
	if len(gone) == 0 {
		if failed != nil {
			return 0, Problem("That could not be deleted")
		}
		return 0, Problem("That is not in the library any more")
	}
	// The owner's own folders are left as they are.
	roots := l.tidied()
	for dir := range folders {
		for _, root := range roots {
			// Up to the music folder, and never that one itself.
			for inside(root, dir) && onlyLeftovers(dir, nil) {
				if err := os.RemoveAll(dir); err != nil {
					slog.Warn("🎵 could not delete the folder", "path", dir, "err", err)
					break
				}
				dir = filepath.Dir(dir)
			}
		}
	}

	l.mu.Lock()
	songs := make(map[string]Song, len(l.songs))
	for path, song := range l.songs {
		if !gone[path] {
			songs[path] = song
		}
	}
	edits := make(map[string]Edit, len(l.edits))
	for path, edit := range l.edits {
		if !gone[path] {
			edits[path] = edit
		}
	}
	corrected := len(edits) != len(l.edits)
	l.songs, l.edits = songs, edits
	l.list = l.shown(songs)
	l.deleted++
	l.mu.Unlock()
	l.keepCatalog()
	if corrected {
		if err := writeJSON(filepath.Join(l.data, "edits.json"), edits); err != nil {
			slog.Warn("🎵 could not keep the names", "err", err)
		}
	}
	err := l.change(func(k *Kept) error {
		out := func(path string) bool { return gone[path] }
		k.Liked = slices.DeleteFunc(k.Liked, out)
		k.Recent = slices.DeleteFunc(k.Recent, func(played Played) bool { return gone[played.Path] })
		for i := range k.Playlists {
			k.Playlists[i].Songs = slices.DeleteFunc(k.Playlists[i].Songs, out)
		}
		return nil
	})
	slog.Info("🎵 songs deleted", "count", len(gone))
	if err == nil && failed != nil {
		err = Problem("Some of it could not be deleted")
	}
	return len(gone), err
}
