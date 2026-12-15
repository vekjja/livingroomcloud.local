package videos

import (
	"context"
	"encoding/json"
	"errors"
	"io/fs"
	"log/slog"
	"os"
	"path/filepath"
	"sort"
	"strings"
)

// With OnDemand a video stays in the library as it arrived until a browser
// asks for it. This file is what that takes: the request to convert one
// video, the refusal a browser gets until it is done, and the list that
// remembers which videos are waiting.

// ErrNoFFmpeg is returned when a conversion is asked for on a machine that
// cannot do one.
var ErrNoFFmpeg = errors.New("ffmpeg is not installed on the server")

// Convert queues a library video to be made playable in a browser. It
// returns the path the video will have when that is done, which is the same
// video under an MP4 name. With keep the file as it arrived stays beside the
// MP4, for a TV to play; without it the MP4 takes its place. Asking again
// for a video that is already queued, or already plays in a browser, changes
// nothing.
func (l *Library) Convert(ctx context.Context, virtual string, keep bool) (string, error) {
	target, _, err := l.ask(ctx, virtual, keep)
	return target, err
}

// ask is Convert, and says whether this call is what queued the video.
func (l *Library) ask(ctx context.Context, virtual string, keep bool) (path string, queued bool, err error) {
	virtual = strings.TrimSpace(virtual)
	l.mu.Lock()
	e, ok := l.entries[virtual]
	if !ok || e.full == "" {
		l.mu.Unlock()
		return "", false, fs.ErrNotExist
	}
	if e.asked && e.target != "" {
		target := l.virtualOf(e.target)
		l.mu.Unlock()
		return target, false, nil
	}
	if e.Status != Ready {
		l.mu.Unlock()
		return "", false, ErrNotReady
	}
	if !e.Convert {
		l.mu.Unlock()
		return virtual, false, nil
	}
	full, stamp := e.full, e.stamp
	l.mu.Unlock()

	if !HasFFmpeg() {
		return "", false, ErrNoFFmpeg
	}
	p, err := probeFile(ctx, full)
	if err != nil {
		return "", false, err
	}
	if p.Video == nil {
		return "", false, errors.New("no video stream")
	}
	pl := planFor(p)
	// The same name with an MP4 ending, in the same folder, so the poster
	// beside it and the title it was found under stay where they are.
	target := strings.TrimSuffix(full, filepath.Ext(full)) + ".mp4"
	if occupied(target, full) {
		return "", false, errors.New(filepath.Base(target) + " already exists in this folder; remove one of them to convert this file")
	}

	l.mu.Lock()
	defer l.mu.Unlock()
	// The file was replaced, renamed, or queued by someone else meanwhile.
	if now, ok := l.entries[virtual]; !ok || now != e || e.stamp != stamp || e.Status != Ready {
		return "", false, ErrNotReady
	}
	e.probe, e.Duration = p, p.Duration
	if pl.ready {
		// It plays after all: an MP4 that was only assumed not to.
		e.Convert, e.Changes = false, nil
		return virtual, false, nil
	}
	e.Changes = pl.changes
	e.target = target
	e.asked, e.moveOnly, e.keep = true, false, keep
	e.Status, e.Progress, e.Error = Queued, 0, ""
	e.Order = l.highestOrder() + 1
	slog.Info("🎬 video conversion asked for", "path", e.Path, "keep original", keep, "changes", strings.Join(e.Changes, ", "))
	l.poke()
	return l.virtualOf(target), true, nil
}

// GroupConvert says what ConvertGroup did with the episodes it was given.
type GroupConvert struct {
	// Queued is how many joined the line.
	Queued int `json:"queued"`
	// Failed is how many could not. The others are queued all the same.
	Failed int `json:"failed"`
}

// ConvertGroup queues every episode of a show, or of one season when season
// is greater than zero, that a browser cannot play as it is. They join the
// line in the order they are watched in. An episode that already plays, or is
// already in the line, is left alone. An error means that none was queued.
func (l *Library) ConvertGroup(ctx context.Context, title string, season int, keep bool) (GroupConvert, error) {
	var out GroupConvert
	title = strings.TrimSpace(title)
	if title == "" {
		return out, errors.New("missing title")
	}
	waiting, known := l.unconverted(title, season)
	if !known {
		return out, fs.ErrNotExist
	}
	var first error
	for _, virtual := range waiting {
		_, queued, err := l.ask(ctx, virtual, keep)
		if errors.Is(err, ErrNoFFmpeg) {
			return out, err
		}
		if err != nil {
			slog.Warn("🎬 could not queue an episode", "path", virtual, "err", err)
			out.Failed++
			if first == nil {
				first = err
			}
			continue
		}
		if queued {
			out.Queued++
		}
	}
	slog.Info("🎬 episodes queued for converting", "title", title, "season", season, "queued", out.Queued, "failed", out.Failed)
	if out.Queued == 0 {
		return out, first
	}
	return out, nil
}

// unconverted lists a group's episodes that are still as they arrived, in the
// order they are watched in. known is false when there is no such group.
func (l *Library) unconverted(title string, season int) (paths []string, known bool) {
	l.mu.Lock()
	defer l.mu.Unlock()
	var waiting []*entry
	for _, e := range l.entries {
		if e.removed || !groupMatch(e.Title, e.Season, title, season) {
			continue
		}
		known = true
		if e.Status == Ready && e.Convert {
			waiting = append(waiting, e)
		}
	}
	sort.Slice(waiting, func(i, j int) bool {
		a, b := waiting[i], waiting[j]
		if a.Season != b.Season {
			return a.Season < b.Season
		}
		if a.Episode != b.Episode {
			return a.Episode < b.Episode
		}
		return a.Path < b.Path
	})
	for _, e := range waiting {
		paths = append(paths, e.Path)
	}
	return paths, known
}

// inLine reports a library video whose conversion was asked for and is not
// done. It stays in the library as it arrived until the MP4 takes its place.
func (e *entry) inLine() bool {
	return e.asked && (e.Status == Queued || e.Status == Converting || e.Status == Paused)
}

// browserSource is Source for a browser: a video that is still as it
// arrived is refused, because the browser could not play what it would get.
func (l *Library) browserSource(virtual string) (string, error) {
	l.mu.Lock()
	e, ok := l.entries[virtual]
	waiting := ok && e.Convert
	l.mu.Unlock()
	if waiting {
		return "", ErrNeedsConvert
	}
	return l.Source(virtual)
}

// TVSource is the file a TV plays for a video: the file as it arrived when
// the library still has it, and the MP4 otherwise. mpv plays either, and
// the original has the sound and the picture nothing was done to. A video
// that is waiting for a conversion someone asked for still plays.
func (l *Library) TVSource(virtual string) (string, error) {
	l.mu.Lock()
	e, ok := l.entries[virtual]
	if !ok {
		l.mu.Unlock()
		return "", fs.ErrNotExist
	}
	full, original := e.full, e.original
	ready := e.Status == Ready || e.inLine()
	l.mu.Unlock()
	if !ready {
		return "", ErrNotReady
	}
	if original != "" && fileExists(original) {
		return original, nil
	}
	return full, nil
}

// keptName is where the file a video arrived as stays, beside the MP4 that
// was made from it. It keeps its own name, which differs from the MP4's by
// its ending. An original that was an MP4 itself would have the very same
// name, so that one is called "Name.original.mp4".
func keptName(mp4, original string) string {
	stem := strings.TrimSuffix(mp4, filepath.Ext(mp4))
	ext := filepath.Ext(original)
	if strings.EqualFold(ext, ".mp4") || keptStem(original) {
		return stem + ".original" + ext
	}
	return stem + ext
}

// keptStem reports a file named "Name.original.ext".
func keptStem(path string) bool {
	stem := strings.TrimSuffix(filepath.Base(path), filepath.Ext(path))
	return strings.HasSuffix(strings.ToLower(stem), ".original")
}

// shelfPairs is the videos on the shelf that are there in two forms.
type shelfPairs struct {
	// kept holds the files that are the original of an MP4 beside them.
	kept map[string]bool
	// of maps an MP4 to its original.
	of map[string]string
}

// findPairs finds the videos that are on the shelf twice: "Name.mp4" and
// beside it "Name.mkv", or any other kind, or "Name.original.mp4". The two
// are one video. A browser plays the MP4 and a TV the other. With InPlace
// the download folders are shelves too, so an original kept there is found
// before the scan looks at the files one by one, and is not taken for a
// video of its own.
func (l *Library) findPairs() shelfPairs {
	pairs := shelfPairs{kept: map[string]bool{}, of: map[string]string{}}
	if l.Shelf == "" || samePath(l.Shelf, l.Root) {
		return pairs
	}
	key := func(path string) string {
		stem := strings.TrimSuffix(filepath.Base(path), filepath.Ext(path))
		if keptStem(path) {
			stem = stem[:len(stem)-len(".original")]
		}
		return filepath.Dir(path) + "\x00" + strings.ToLower(stem)
	}
	mp4s := map[string]string{}
	var others []string
	for _, shelf := range l.shelves() {
		_ = filepath.WalkDir(shelf, func(path string, d fs.DirEntry, err error) error {
			if err != nil || d.IsDir() || !isVideo(d.Name()) {
				return nil
			}
			if strings.EqualFold(filepath.Ext(path), ".mp4") && !keptStem(path) {
				mp4s[key(path)] = path
			} else {
				others = append(others, path)
			}
			return nil
		})
	}
	sort.Strings(others)
	for _, path := range others {
		mp4, ok := mp4s[key(path)]
		if !ok || pairs.of[mp4] != "" {
			continue
		}
		pairs.of[mp4] = path
		pairs.kept[path] = true
	}
	return pairs
}

// applyPairs brings the list of videos in line with the pairs: each MP4
// knows its original, and the original is not listed by itself.
func (l *Library) applyPairs(pairs shelfPairs) {
	l.mu.Lock()
	defer l.mu.Unlock()
	for virtual, e := range l.entries {
		if e.full == "" || !l.onShelf(e.full) {
			continue
		}
		if pairs.kept[e.full] && asOriginal(e) {
			delete(l.entries, virtual)
			continue
		}
		if e.Status != Ready || e.asked {
			continue
		}
		if want := pairs.of[e.full]; want != e.original {
			e.setOriginal(want)
		}
	}
}

// asOriginal reports whether a file kept beside its MP4 goes as that
// video's other form, and not on its own: e is its entry, or nil when it
// has none. One that is being converted, or was asked to be, keeps its
// place until that is done.
func asOriginal(e *entry) bool {
	return e == nil || !e.asked && (e.Status == Ready || e.Status == Copying)
}

// note is one line of the list of unconverted videos.
type note struct {
	// Stamp is the file's size and modified time. A file that was replaced
	// is looked at afresh.
	Stamp   string   `json:"stamp"`
	Changes []string `json:"changes,omitempty"`
}

// The library is read from the shelf's file names when the server starts,
// without opening each file. A name does not say whether a browser plays
// the file, so the videos that are waiting to be converted are written
// down here, in the shelf itself. Each shelf has its own list, so a USB
// drive's goes where the drive goes.
func (l *Library) notesFile(shelf string) string {
	if shelf == "" || samePath(shelf, l.Root) {
		return ""
	}
	return filepath.Join(shelf, ".unconverted.json")
}

// loadNotes reads the lists on every shelf there is.
func (l *Library) loadNotes() map[string]note {
	out := map[string]note{}
	if l.Shelf == "" || samePath(l.Shelf, l.Root) {
		return out
	}
	for _, shelf := range l.shelves() {
		file := l.notesFile(shelf)
		data, err := os.ReadFile(file)
		if err != nil {
			continue
		}
		var one map[string]note
		if err := json.Unmarshal(data, &one); err != nil {
			slog.Warn("🎬 could not read the list of unconverted videos", "file", file, "err", err)
			continue
		}
		for virtual, n := range one {
			if _, ok := out[virtual]; !ok {
				out[virtual] = n
			}
		}
	}
	return out
}

// noted says whether a video on the shelf is still as it arrived, and what
// converting it would change. A file the list does not know is judged by
// its kind: a browser plays nothing but MP4, and an MP4 that was put on the
// shelf by hand is taken to play until a browser finds that it does not.
func noted(notes map[string]note, virtual, full, stamp string) (bool, []string) {
	if n, ok := notes[virtual]; ok && n.Stamp == stamp {
		return true, n.Changes
	}
	return !isMP4(full), nil
}

// saveNotes writes the list when it has changed.
func (l *Library) saveNotes() {
	if !l.OnDemand || l.Shelf == "" || samePath(l.Shelf, l.Root) {
		return
	}
	shelves := l.shelves()
	l.mu.Lock()
	notes := map[string]map[string]note{}
	for _, shelf := range shelves {
		notes[shelf] = map[string]note{}
	}
	for virtual, e := range l.entries {
		if !e.Convert || e.full == "" {
			continue
		}
		if shelf := l.shelfOf(e.full); shelf != "" {
			notes[shelf][virtual] = note{Stamp: e.stamp, Changes: e.Changes}
		}
	}
	if l.notes == nil {
		l.notes = map[string]string{}
	}
	l.mu.Unlock()
	for _, shelf := range shelves {
		l.saveShelfNotes(shelf, notes[shelf])
	}
}

// saveShelfNotes writes one shelf's list when it has changed.
func (l *Library) saveShelfNotes(shelf string, notes map[string]note) {
	file := l.notesFile(shelf)
	data, err := json.Marshal(notes)
	if file == "" || err != nil {
		return
	}
	l.mu.Lock()
	same := string(data) == l.notes[shelf]
	l.mu.Unlock()
	if same {
		return
	}
	if _, err := os.Stat(shelf); err != nil {
		return
	}
	tmp := file + ".new"
	err = os.WriteFile(tmp, data, 0o644)
	if err == nil {
		err = os.Rename(tmp, file)
	}
	if err != nil {
		slog.Warn("🎬 could not save the list of unconverted videos", "file", file, "err", err)
		return
	}
	l.mu.Lock()
	l.notes[shelf] = string(data)
	l.mu.Unlock()
}
