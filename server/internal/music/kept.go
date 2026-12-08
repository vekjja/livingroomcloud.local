package music

import (
	"crypto/rand"
	"encoding/hex"
	"log/slog"
	"path/filepath"
	"slices"
	"time"
)

const (
	mostPlaylists = 500
	mostSongs     = 10000
	mostRecent    = 100
	longestName   = 80
)

// Playlist is a list of songs somebody put together, by their paths. A song
// that has gone from the folder stays on it, for the day it is back.
type Playlist struct {
	ID      string   `json:"id"`
	Name    string   `json:"name"`
	Songs   []string `json:"songs"`
	Created int64    `json:"created"`
}

// Played is a song and when it was last started.
type Played struct {
	Path string `json:"path"`
	At   int64  `json:"at"`
}

// Kept is what the household made of its music. It is one for everybody who
// uses the device.
type Kept struct {
	// Liked is the liked songs, the one liked last first.
	Liked     []string   `json:"liked"`
	Playlists []Playlist `json:"playlists"`
	// Recent is what was played, the last first, each song once.
	Recent []Played `json:"recent"`
}

// tidy makes the lists that are empty say so as lists, which is what the
// dashboard expects of them.
func (k *Kept) tidy() {
	if k.Liked == nil {
		k.Liked = []string{}
	}
	if k.Playlists == nil {
		k.Playlists = []Playlist{}
	}
	if k.Recent == nil {
		k.Recent = []Played{}
	}
	for i := range k.Playlists {
		if k.Playlists[i].Songs == nil {
			k.Playlists[i].Songs = []string{}
		}
	}
}

// copy is one that stays as it is when the library's changes.
func (k Kept) copy() Kept {
	out := Kept{Liked: slices.Clone(k.Liked), Playlists: slices.Clone(k.Playlists), Recent: slices.Clone(k.Recent)}
	for i := range out.Playlists {
		out.Playlists[i].Songs = slices.Clone(out.Playlists[i].Songs)
	}
	out.tidy()
	return out
}

// Kept answers with the liked songs, the playlists and what was played.
func (l *Library) Kept() Kept {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.kept.copy()
}

// change makes one change to what is kept and writes it down. A change
// that is refused changes nothing.
func (l *Library) change(alter func(k *Kept) error) error {
	l.mu.Lock()
	defer l.mu.Unlock()
	next := l.kept.copy()
	if err := alter(&next); err != nil {
		return err
	}
	if err := writeJSON(filepath.Join(l.data, "kept.json"), next); err != nil {
		slog.Warn("🎵 could not keep the playlists", "err", err)
		return Problem("Could not save that")
	}
	l.kept = next
	return nil
}

// known says whether path is a song of the catalog. l.mu is held.
func (l *Library) known(path string) bool {
	_, ok := l.songs[path]
	return ok
}

// Like puts a song among the liked ones, or takes it out.
func (l *Library) Like(path string, liked bool) error {
	return l.change(func(k *Kept) error {
		k.Liked = slices.DeleteFunc(k.Liked, func(other string) bool { return other == path })
		if !liked {
			return nil
		}
		if !l.known(path) {
			return Problem("That song is not in the library")
		}
		if len(k.Liked) >= mostSongs {
			return Problem("That is a lot of liked songs. Take one out first")
		}
		k.Liked = slices.Insert(k.Liked, 0, path)
		return nil
	})
}

// NotePlayed records that a song was started.
func (l *Library) NotePlayed(path string) error {
	return l.change(func(k *Kept) error {
		if !l.known(path) {
			return Problem("That song is not in the library")
		}
		k.Recent = slices.DeleteFunc(k.Recent, func(other Played) bool { return other.Path == path })
		k.Recent = slices.Insert(k.Recent, 0, Played{Path: path, At: time.Now().UnixMilli()})
		if len(k.Recent) > mostRecent {
			k.Recent = k.Recent[:mostRecent]
		}
		return nil
	})
}

func playlistName(name string) (string, error) {
	name = clean(name)
	if name == "" {
		return "", Problem("Give the playlist a name")
	}
	if len([]rune(name)) > longestName {
		return "", Problem("That name is too long")
	}
	return name, nil
}

// find answers with the playlist called id, to be changed.
func (k *Kept) find(id string) (*Playlist, error) {
	for i := range k.Playlists {
		if k.Playlists[i].ID == id {
			return &k.Playlists[i], nil
		}
	}
	return nil, Problem("That playlist is gone")
}

// add puts songs at the end of a playlist. One that is on it already is
// left where it is. It answers how many were put on.
func (l *Library) add(list *Playlist, songs []string) (int, error) {
	added := 0
	for _, path := range songs {
		if !l.known(path) || slices.Contains(list.Songs, path) {
			continue
		}
		if len(list.Songs) >= mostSongs {
			return added, Problem("That playlist is full")
		}
		list.Songs = append(list.Songs, path)
		added++
	}
	return added, nil
}

// NewPlaylist makes a playlist called name, with songs on it to start with.
func (l *Library) NewPlaylist(name string, songs []string) (Playlist, error) {
	var made Playlist
	err := l.change(func(k *Kept) error {
		name, err := playlistName(name)
		if err != nil {
			return err
		}
		if len(k.Playlists) >= mostPlaylists {
			return Problem("That is a lot of playlists. Delete one first")
		}
		var id [8]byte
		if _, err := rand.Read(id[:]); err != nil {
			return err
		}
		made = Playlist{ID: hex.EncodeToString(id[:]), Name: name, Songs: []string{}, Created: time.Now().UnixMilli()}
		if _, err := l.add(&made, songs); err != nil {
			return err
		}
		k.Playlists = append(k.Playlists, made)
		return nil
	})
	return made, err
}

// RenamePlaylist gives a playlist another name.
func (l *Library) RenamePlaylist(id, name string) error {
	return l.change(func(k *Kept) error {
		list, err := k.find(id)
		if err != nil {
			return err
		}
		list.Name, err = playlistName(name)
		return err
	})
}

// DeletePlaylist takes a playlist away. Its songs stay in the library.
func (l *Library) DeletePlaylist(id string) error {
	return l.change(func(k *Kept) error {
		if _, err := k.find(id); err != nil {
			return err
		}
		k.Playlists = slices.DeleteFunc(k.Playlists, func(list Playlist) bool { return list.ID == id })
		return nil
	})
}

// AddToPlaylist puts songs at the end of a playlist and answers how many
// were not on it yet.
func (l *Library) AddToPlaylist(id string, songs []string) (int, error) {
	added := 0
	err := l.change(func(k *Kept) error {
		list, err := k.find(id)
		if err != nil {
			return err
		}
		added, err = l.add(list, songs)
		return err
	})
	return added, err
}

// RemoveFromPlaylist takes one song off a playlist.
func (l *Library) RemoveFromPlaylist(id, path string) error {
	return l.change(func(k *Kept) error {
		list, err := k.find(id)
		if err != nil {
			return err
		}
		list.Songs = slices.DeleteFunc(list.Songs, func(other string) bool { return other == path })
		return nil
	})
}
