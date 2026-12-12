package videos

import (
	"context"
	"io/fs"
	"log/slog"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

// The owner's own folders: places on a drive, such as "/media/My Passport/Movies",
// that held videos before the library knew them. Their videos are listed where
// they are, under the names they have.
//
//   - A video there is known by its real path, so two drives laid out alike
//     are two sets of videos, and one keeps what was watched of it when its
//     drive is plugged into another port.
//   - Nothing is moved, tidied or written there on the library's own
//     account. Posters are kept on the device (posterFor), the list of
//     videos waiting to be converted is not written, and no folder is ever
//     made or deleted. What somebody asks for still happens there: renaming
//     a video renames its file, deleting one deletes it, and converting one
//     puts the MP4 beside it.
//   - A big drive takes a while to go through, and a disk that is looked at
//     all the time never rests. So the folders are looked through when one
//     is added or comes back, soon after something changes in Files, and
//     otherwise once an hour.

const (
	// folderLookEvery is how often the folders are looked through when
	// nothing asks for it.
	folderLookEvery = time.Hour
	// folderLookAgain is the least time between two looks that were asked
	// for.
	folderLookAgain = time.Minute
)

// notVideoFolders are folders that hold no videos to list: a system's own,
// a disc's insides, and a film's extras.
var notVideoFolders = map[string]bool{
	"$recycle.bin": true, "system volume information": true, "lost+found": true,
	"@eadir": true, "#recycle": true, "#snapshot": true,
	"bdmv": true, "video_ts": true, "audio_ts": true, "certificate": true,
	"extras": true, "featurettes": true, "behind the scenes": true, "deleted scenes": true,
	"interviews": true, "trailers": true, "sample": true, "samples": true,
}

// extraSuffixes mark a film's extras beside it, as "Heat-trailer.mkv".
var extraSuffixes = []string{"-trailer", "-featurette", "-behindthescenes", "-deleted", "-interview", "-sample"}

var (
	// extraTag marks one in brackets, as "Film[EXTRA-Gag Reel].mkv".
	extraTag = regexp.MustCompile(`(?i)\[(extra|extras|featurette|trailer|deleted|interview|behind)\b`)
	// adClip is the clip a download site puts in its folders, named for
	// the site alone, as "RARBG.COM.mp4".
	adClip = regexp.MustCompile(`(?i)^(www\.)?[a-z0-9-]+\.(com|org|net|to|mx|ag|am|lt|me)$`)
)

// extra reports whether a file is a film's extra and not a video to list.
func extra(name string) bool {
	stem := strings.ToLower(strings.TrimSuffix(name, filepath.Ext(name)))
	for _, suffix := range extraSuffixes {
		if strings.HasSuffix(stem, suffix) {
			return true
		}
	}
	return isSample(name) || extraTag.MatchString(name) || adClip.MatchString(strings.TrimSuffix(name, filepath.Ext(name)))
}

// outermost leaves out each folder that is inside another of them, as its
// videos are listed with that one's.
func outermost(dirs []string) []string {
	var out []string
	for i, dir := range dirs {
		inner := false
		for j, other := range dirs {
			inner = inner || i != j && inside(other, dir) && !samePath(other, dir)
		}
		if !inner {
			out = append(out, dir)
		}
	}
	return out
}

// inFolders reports whether full is in one of the owner's own folders.
func (l *Library) inFolders(full string) bool {
	return l.folderOf(full) != ""
}

// folderOf is the owner's folder that holds full, or "". The library's own
// folders on a drive stay its own when the whole drive is one of the
// owner's.
func (l *Library) folderOf(full string) string {
	places := l.currentPlaces()
	for _, folder := range places.Folders {
		if !inside(folder, full) {
			continue
		}
		for _, dirs := range [][]string{{l.Root, l.Shelf}, places.Roots, places.Shelves} {
			for _, dir := range dirs {
				if inside(dir, full) {
					return ""
				}
			}
		}
		return folder
	}
	return ""
}

// artDir is where the posters of videos in the owner's folders are kept.
func (l *Library) artDir() string {
	if l.Art != "" {
		return l.Art
	}
	if l.Shelf != "" {
		return filepath.Join(l.Shelf, ".folder-art")
	}
	return ""
}

// posterFor is where the library keeps the poster it saves for a video:
// beside it, as "Film.jpg" for "Film.mkv", and for a video in one of the
// owner's folders, on the device, under the same path.
func (l *Library) posterFor(video string) string {
	beside := posterBeside(video)
	if art := l.artDir(); art != "" && l.inFolders(video) {
		return filepath.Join(art, beside)
	}
	return beside
}

// FolderCount is what the library has of one of the owner's folders.
type FolderCount struct {
	// Videos is how many it lists from there.
	Videos int
	// Looked says the folder has been looked through since it was added
	// or came back, so that no videos means there are none.
	Looked bool
}

// FolderCounts answers for each folder given.
func (l *Library) FolderCounts(folders []string) []FolderCount {
	out := make([]FolderCount, len(folders))
	l.mu.Lock()
	defer l.mu.Unlock()
	for i, folder := range folders {
		out[i].Looked = l.folderSeen[filepath.Clean(folder)]
	}
	for _, e := range l.entries {
		if folder := l.folderOf(e.full); folder != "" {
			for i := range folders {
				if samePath(folders[i], folder) {
					out[i].Videos++
				}
			}
		}
	}
	return out
}

// lookInFolders looks through the owner's folders when that is due.
func (l *Library) lookInFolders(ctx context.Context, held map[string]struct{}, holdErr error) {
	folders := l.currentPlaces().Folders
	l.mu.Lock()
	for folder := range l.folderSeen {
		if !inFolderList(folders, folder) {
			delete(l.folderSeen, folder)
		}
	}
	l.mu.Unlock()
	if len(folders) == 0 {
		return
	}
	since := time.Since(l.folderLooked)
	now := l.folderNow.Swap(false)
	due := l.folderDue.Load() && since >= folderLookAgain
	if !now && !due && since < folderLookEvery {
		return
	}
	l.folderDue.Store(false)
	l.folderLooked = time.Now()
	l.reader.forget()
	for _, folder := range folders {
		if ctx.Err() != nil {
			return
		}
		l.lookInFolder(ctx, folder, held, holdErr)
	}
}

func inFolderList(folders []string, folder string) bool {
	for _, f := range folders {
		if samePath(f, folder) {
			return true
		}
	}
	return false
}

// lookInFolder lists the videos in one of the owner's folders, and takes
// those that are gone out of the list. A video that a download is still
// filling, or that is still being copied there, is left for a later look.
// When the folder cannot be read all the way through, what is listed stays.
func (l *Library) lookInFolder(ctx context.Context, folder string, held map[string]struct{}, holdErr error) {
	type found struct {
		full string
		info fs.FileInfo
	}
	var files []found
	// The library's own folders on the drive are listed already.
	ours := append(l.roots(), l.shelves()...)
	err := filepath.WalkDir(folder, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			if path == folder {
				return err
			}
			return nil
		}
		if ctx.Err() != nil {
			return ctx.Err()
		}
		name := d.Name()
		if d.IsDir() {
			if path != folder && (strings.HasPrefix(name, ".") || isPartialDir(name) || notVideoFolders[strings.ToLower(name)] || inFolderList(ours, path)) {
				return fs.SkipDir
			}
			return nil
		}
		if !isVideo(name) || extra(name) || !d.Type().IsRegular() {
			return nil
		}
		if holdErr == nil && pathHeld(path, held) {
			l.folderDue.Store(true)
			return nil
		}
		info, err := d.Info()
		if err != nil {
			return nil
		}
		if age := time.Since(info.ModTime()); age >= 0 && age < l.Settle {
			l.folderDue.Store(true)
			return nil
		}
		files = append(files, found{path, info})
		return nil
	})
	if err != nil {
		slog.Warn("📂 could not look through one of your folders", "folder", folder, "err", err)
		return
	}

	// A video that is there twice, as the MP4 a browser plays and the file
	// it arrived as, is one video.
	key := func(path string) string {
		stem := strings.TrimSuffix(filepath.Base(path), filepath.Ext(path))
		if keptStem(path) {
			stem = stem[:len(stem)-len(".original")]
		}
		return filepath.Dir(path) + "\x00" + strings.ToLower(stem)
	}
	mp4s := map[string]string{}
	for _, f := range files {
		if strings.EqualFold(filepath.Ext(f.full), ".mp4") && !keptStem(f.full) {
			mp4s[key(f.full)] = f.full
		}
	}
	originals := map[string]string{}
	kept := map[string]bool{}
	for _, f := range files {
		if mp4, ok := mp4s[key(f.full)]; ok && mp4 != f.full && originals[mp4] == "" {
			originals[mp4] = f.full
			kept[f.full] = true
		}
	}

	// What is new is read with the lock let go: its poster is looked for.
	l.mu.Lock()
	var fresh []found
	present := map[string]bool{}
	for _, f := range files {
		if kept[f.full] {
			continue
		}
		virtual := l.virtualOf(f.full)
		present[virtual] = true
		if e, ok := l.entries[virtual]; ok {
			if e.stamp == stampOf(f.info) || e.Status != Ready || e.asked || e.proc != nil {
				if e.Status == Ready && !e.asked {
					e.setOriginal(originals[f.full])
				}
				continue
			}
		}
		fresh = append(fresh, f)
	}
	gone := 0
	for virtual, e := range l.entries {
		if l.folderOf(e.full) == folder && !present[virtual] && !e.asked && e.proc == nil {
			delete(l.entries, virtual)
			gone++
		}
	}
	l.mu.Unlock()

	listed := make([]*entry, 0, len(fresh))
	for _, f := range fresh {
		virtual := l.virtualOf(f.full)
		e := &entry{
			Item: Item{
				Path: virtual, Name: filepath.Base(f.full), Status: Ready, Size: f.info.Size(),
				Poster: l.posterVirtual(f.full),
			},
			full: f.full, stamp: stampOf(f.info), since: f.info.ModTime(),
		}
		e.applyRelease(l.releaseOf(f.full))
		// Whether a browser plays it is known once one tries. Until then a
		// file is judged by its kind, as on a shelf.
		if l.OnDemand {
			e.Convert = !isMP4(f.full)
		}
		e.setOriginal(originals[f.full])
		listed = append(listed, e)
	}

	l.mu.Lock()
	for _, e := range listed {
		if current, ok := l.entries[e.Path]; ok && (current.Status != Ready || current.asked || current.proc != nil) {
			continue
		}
		l.entries[e.Path] = e
	}
	if l.folderSeen == nil {
		l.folderSeen = map[string]bool{}
	}
	l.folderSeen[filepath.Clean(folder)] = true
	l.mu.Unlock()
	if len(listed) > 0 || gone > 0 {
		slog.Info("📂 looked through one of your folders", "folder", folder, "videos", len(present), "new", len(listed), "gone", gone)
	}
}
