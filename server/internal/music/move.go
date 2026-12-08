package music

import (
	"context"
	"io/fs"
	"log/slog"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"livingroom.cloud/server/internal/carry"
)

// Moving songs from the device to a USB drive. A song is known by its path,
// so everything that is kept about it gets the new one.

// Movable is a song that can be moved to a drive. One that is on a drive, or
// that the library does not have, cannot.
func (l *Library) Movable(path string) (Song, bool) {
	l.mu.Lock()
	defer l.mu.Unlock()
	song, ok := l.songs[path]
	return song, ok && inside(l.root, path)
}

// Where is where a song is that had this path before it was moved, or "".
func (l *Library) Where(was string) string {
	l.mu.Lock()
	defer l.mu.Unlock()
	if was == "" || l.known(was) {
		return ""
	}
	for path, song := range l.songs {
		if song.Was == was {
			return path
		}
	}
	return ""
}

// Move moves songs that are in one folder to the music folder to, which is on
// the drive that is mounted at mount. They are in the same folders there. The
// cover and whatever else lies with them goes too once no other song is there
// to use it. copied is told of each part that is on the drive.
func (l *Library) Move(ctx context.Context, songs []string, mount, to string, copied func(int64)) error {
	going := map[string]bool{}
	for _, path := range songs {
		if _, ok := l.Movable(path); !ok || filepath.Dir(path) != filepath.Dir(songs[0]) {
			return carry.Problem("It is not on the device any more")
		}
		going[path] = true
	}
	if len(going) == 0 {
		return nil
	}
	dir := filepath.Dir(songs[0])
	place := func(path string) string {
		rel, err := filepath.Rel(l.root, path)
		if err != nil {
			rel = filepath.Base(path)
		}
		return filepath.Join(to, carry.Path(rel))
	}
	load, err := carry.To(mount)
	if err != nil {
		return err
	}
	for path := range going {
		if err = load.Copy(ctx, path, place(path), copied); err != nil {
			load.Drop()
			return err
		}
	}
	whole := dir != l.root && onlyLeftovers(dir, going)
	if err := l.takeAlong(ctx, load, dir, whole, going, place); err != nil {
		load.Drop()
		return err
	}
	if err := load.Place(); err != nil {
		return err
	}

	l.mu.Lock()
	all := make(map[string]Song, len(l.songs))
	for path, song := range l.songs {
		all[path] = song
	}
	edits := make(map[string]Edit, len(l.edits))
	for path, edit := range l.edits {
		edits[path] = edit
	}
	corrected := false
	for path := range going {
		song, ok := all[path]
		info, err := os.Stat(place(path))
		if !ok || err != nil {
			// It was deleted while it was being copied.
			l.mu.Unlock()
			load.Drop()
			return carry.ErrChanged
		}
		delete(all, path)
		song.Path, song.Was, song.Size, song.Modified = place(path), path, info.Size(), info.ModTime().UnixMilli()
		all[song.Path] = song
		if edit, ok := edits[path]; ok {
			delete(edits, path)
			edits[song.Path] = edit
			corrected = true
		}
	}
	l.songs, l.edits = all, edits
	l.list = l.shown(all)
	l.deleted++
	l.mu.Unlock()

	l.keepCatalog()
	if corrected {
		if err := writeJSON(filepath.Join(l.data, "edits.json"), edits); err != nil {
			slog.Warn("🎵 could not keep the names", "err", err)
		}
	}
	_ = l.change(func(k *Kept) error {
		for i, path := range k.Liked {
			if going[path] {
				k.Liked[i] = place(path)
			}
		}
		for i, played := range k.Recent {
			if going[played.Path] {
				k.Recent[i].Path = place(played.Path)
			}
		}
		for i := range k.Playlists {
			for j, path := range k.Playlists[i].Songs {
				if going[path] {
					k.Playlists[i].Songs[j] = place(path)
				}
			}
		}
		return nil
	})
	if err := load.Clear(); err != nil {
		slog.Warn("💽 the songs are on the drive, and some also still on the device", "folder", dir, "err", err)
	}
	if whole {
		if onlyLeftovers(dir, nil) {
			_ = os.RemoveAll(dir)
		}
		for dir = filepath.Dir(dir); inside(l.root, dir) && os.Remove(dir) == nil; dir = filepath.Dir(dir) {
		}
	}
	slog.Info("💽 songs moved to a drive", "count", len(going), "to", filepath.Dir(place(songs[0])))
	return nil
}

// takeAlong copies what lies with the songs that move: all of it when the
// folder is left without any, and otherwise their words and the cover.
func (l *Library) takeAlong(ctx context.Context, load *carry.Load, dir string, whole bool, going map[string]bool, place func(string) string) error {
	if whole {
		return filepath.WalkDir(dir, func(path string, d fs.DirEntry, err error) error {
			if err != nil || !d.Type().IsRegular() || going[path] || strings.HasPrefix(d.Name(), ".") || litter[strings.ToLower(d.Name())] {
				return nil
			}
			return load.Copy(ctx, path, place(path), nil)
		})
	}
	words := []string{}
	for path := range going {
		words = append(words, strings.TrimSuffix(path, filepath.Ext(path))+".lrc")
	}
	beside, _ := os.ReadDir(dir)
	for _, d := range beside {
		path := filepath.Join(dir, d.Name())
		if !d.Type().IsRegular() {
			continue
		}
		if slices.Contains(words, path) {
			if err := load.Copy(ctx, path, place(path), nil); err != nil {
				return err
			}
		}
		if folderPicture(d.Name()) && dir != l.root {
			if err := load.Also(ctx, path, place(path)); err != nil {
				return err
			}
		}
	}
	return nil
}
