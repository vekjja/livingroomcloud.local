package videos

import (
	"context"
	"io/fs"
	"log/slog"
	"os"
	"path/filepath"
	"strings"

	"livingroom.cloud/server/internal/carry"
)

// Moving videos from the device to a USB drive.
//
// A video is at the same place on the drive's shelf as it was on the device's.
// The library names a video by that place, so it is the same video to
// everything that knows it: the dashboard that is playing it, the place it was
// watched to, and the catalog.

const (
	errMoveGone = carry.Problem("It is not in the library any more")
	errMoveBusy = carry.Problem("It is being converted. Move it once that is done")
	errOnDrive  = carry.Problem("It is on a drive already")
	errInFolder = carry.Problem("It is in one of your own folders, so it stays where it is")
)

// onDrive reports whether full is on one of the drives the library uses.
func (p Places) onDrive(full string) bool {
	for _, dirs := range [][]string{p.Roots, p.Shelves} {
		for _, dir := range dirs {
			if inside(dir, full) {
				return true
			}
		}
	}
	return false
}

// movable says why a video cannot be moved now, or nil. l.mu is held.
func (l *Library) movable(e *entry) error {
	switch {
	case e == nil || e.full == "" || e.removed:
		return errMoveGone
	case l.currentPlaces().onDrive(e.full):
		return errOnDrive
	case l.inFolders(e.full):
		return errInFolder
	case e.Status != Ready || e.asked || e.proc != nil || e.audioPick > 0:
		return errMoveBusy
	}
	return nil
}

// Movable is what a video is called and what it takes on a drive, or why it
// cannot be moved now.
func (l *Library) Movable(virtual string) (string, int64, error) {
	l.mu.Lock()
	e := l.entries[virtual]
	if err := l.movable(e); err != nil {
		l.mu.Unlock()
		return "", 0, err
	}
	size, original, title := e.Size, e.original, e.Title
	if title == "" {
		title = e.Name
	}
	if e.Season > 0 {
		title += " " + episodeLabel(release{Season: e.Season, Episode: e.Episode, EpisodeTo: e.EpisodeTo})
	}
	l.mu.Unlock()
	if info, err := os.Stat(original); original != "" && err == nil {
		size += info.Size()
	}
	return title, size, nil
}

// baseOf is the folder a video's place in the library is counted from.
func (l *Library) baseOf(full string) string {
	if shelf := l.shelfOf(full); shelf != "" {
		return shelf
	}
	return l.rootOf(full)
}

// belongings is a video and what goes with it: the file it arrived as, its
// poster and its subtitles. When nothing else is in its folder to watch, the
// whole folder goes.
func (l *Library) belongings(full, original string) []string {
	out := []string{full}
	ours := map[string]bool{full: true}
	if original != "" {
		out = append(out, original)
		ours[original] = true
	}
	add := func(path string, d fs.DirEntry) {
		if d.Type().IsRegular() && !ours[path] && !strings.HasPrefix(d.Name(), ".") && !isVideo(d.Name()) {
			ours[path] = true
			out = append(out, path)
		}
	}
	dir := filepath.Dir(full)
	if filepath.Clean(l.baseOf(full)) != dir && l.alone(dir, ours) {
		_ = filepath.WalkDir(dir, func(path string, d fs.DirEntry, err error) error {
			if err == nil && !d.IsDir() {
				add(path, d)
			}
			return nil
		})
		return out
	}
	// The others in the folder keep what is theirs.
	stem := strings.ToLower(strings.TrimSuffix(filepath.Base(full), filepath.Ext(full))) + "."
	beside, _ := os.ReadDir(dir)
	for _, d := range beside {
		if strings.HasPrefix(strings.ToLower(d.Name()), stem) {
			add(filepath.Join(dir, d.Name()), d)
		}
	}
	return out
}

// alone reports whether dir has no videos but ours, and no download is
// filling it.
func (l *Library) alone(dir string, ours map[string]bool) bool {
	only := true
	err := filepath.WalkDir(dir, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if !d.IsDir() && isVideo(d.Name()) && !ours[path] && !isSample(d.Name()) {
			only = false
			return fs.SkipAll
		}
		return nil
	})
	return err == nil && only && !l.downloadingInto(dir)
}

// Move moves a video from the device to shelf, which is on the drive that is
// mounted at mount. copied is told of each part that is on the drive. The
// video can be watched all the while.
func (l *Library) Move(ctx context.Context, virtual, mount, shelf string, copied func(int64)) error {
	l.mu.Lock()
	e := l.entries[virtual]
	err := l.movable(e)
	var full, original string
	if err == nil {
		full, original = e.full, e.original
	}
	l.mu.Unlock()
	if err != nil {
		return err
	}
	base := l.baseOf(full)
	place := func(file string) string {
		rel, err := filepath.Rel(base, file)
		if err != nil {
			rel = filepath.Base(file)
		}
		return filepath.Join(shelf, carry.Path(rel))
	}
	load, err := carry.To(mount)
	if err != nil {
		return err
	}
	for _, file := range l.belongings(full, original) {
		// The posters and subtitles are no part of the size that was given.
		told := copied
		if file != full && file != original {
			told = nil
		}
		if err := load.Copy(ctx, file, place(file), told); err != nil {
			load.Drop()
			return err
		}
	}

	// A scan that has seen the old file and not the new one would take the
	// video for a new one.
	l.scanning.Lock()
	defer l.scanning.Unlock()
	l.mu.Lock()
	if err = l.movable(e); err == nil && (l.entries[virtual] != e || e.full != full) {
		err = carry.ErrChanged
	}
	l.mu.Unlock()
	if err == nil {
		err = load.Place()
	}
	if err != nil {
		load.Drop()
		return err
	}
	// The drive may not have had a shelf until now.
	l.refreshPlaces()
	dest := place(full)
	next := l.virtualOf(dest)
	poster := l.posterVirtual(dest)
	info, err := os.Stat(dest)

	l.mu.Lock()
	if err == nil {
		if err = l.movable(e); err == nil && (l.entries[virtual] != e || e.full != full) {
			err = carry.ErrChanged
		}
		if err == nil && next != virtual && l.entries[next] != nil {
			err = carry.ErrTaken
		}
	}
	if err != nil {
		l.mu.Unlock()
		load.Drop()
		return err
	}
	delete(l.entries, virtual)
	e.Path, e.Name, e.full, e.stamp = next, filepath.Base(dest), dest, stampOf(info)
	if e.original != "" {
		e.setOriginal(place(e.original))
	}
	if poster != "" {
		e.Poster = poster
	}
	l.entries[next] = e
	rec := e.record(next)
	l.mu.Unlock()

	l.moved(virtual, next)
	if next != virtual && l.Catalog != nil {
		_ = l.Catalog.Relocate(ctx, virtual, next)
		_ = l.Catalog.Delete(ctx, virtual)
		_ = l.Catalog.Save(ctx, rec)
	}
	if err := load.Clear(); err != nil {
		slog.Warn("💽 the video is on the drive, and also still on the device", "path", next, "err", err)
	}
	l.removeEmptied(filepath.Dir(full), base)
	slog.Info("💽 video moved to a drive", "path", next, "to", dest)
	l.poke()
	return nil
}

// removeEmptied deletes the folder a video was in when nothing to watch is
// left in it, and the ones above it when they are empty.
func (l *Library) removeEmptied(dir, base string) {
	base = filepath.Clean(base)
	if dir == base || !inside(base, dir) || !l.alone(dir, nil) {
		return
	}
	if err := os.RemoveAll(dir); err != nil {
		slog.Warn("💽 could not remove the folder the video was in", "dir", dir, "err", err)
		return
	}
	for dir = filepath.Dir(dir); dir != base && inside(base, dir) && os.Remove(dir) == nil; dir = filepath.Dir(dir) {
	}
}
