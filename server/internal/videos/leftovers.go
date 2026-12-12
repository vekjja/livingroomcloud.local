package videos

import (
	"io/fs"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
)

// What is left in a folder once its videos are gone.
//
// A folder of the library goes with its last video only when nothing is left
// in it that anybody would miss: what came with the videos, such as their
// subtitles and posters, and what a download brings along, such as an .nfo
// or a tracker's note. Anything else keeps the folder as it is, such as the
// photos kept beside a home video, or a download that is not finished.

var (
	subtitleKinds = map[string]bool{
		".srt": true, ".sub": true, ".idx": true, ".ass": true, ".ssa": true,
		".vtt": true, ".sup": true, ".smi": true,
	}
	// downloadKinds are the notes, checksums and links a download comes with.
	downloadKinds = map[string]bool{
		".nfo": true, ".txt": true, ".url": true, ".sfv": true, ".md5": true,
		".exe": true, ".torrent": true,
	}
	pictureKinds = map[string]bool{
		".jpg": true, ".jpeg": true, ".png": true, ".webp": true, ".tbn": true,
	}
	// folderArt is what media players call the pictures they keep beside
	// videos, as "poster.jpg", or "season01-poster.jpg" and
	// "Film-fanart.jpg" with something in front.
	folderArt = map[string]bool{
		"poster": true, "folder": true, "cover": true, "fanart": true, "banner": true,
		"landscape": true, "thumb": true, "clearart": true, "clearlogo": true, "logo": true,
		"disc": true, "discart": true, "keyart": true, "backdrop": true, "background": true,
	}
	// litter is what a computer leaves in every folder it opens.
	litter = map[string]bool{"thumbs.db": true, "desktop.ini": true}
)

// leftover reports whether a file is of no use once the videos beside it are
// gone. A picture is one only when its name says it is a poster, or the ad
// of a download site, such as "www.YTS.MX.jpg". Any other picture may be a
// photo.
func leftover(path string, d fs.DirEntry) bool {
	name := d.Name()
	if !d.Type().IsRegular() {
		return false
	}
	lower := strings.ToLower(name)
	if strings.HasPrefix(name, ".") || litter[lower] {
		return true
	}
	if isVideo(name) {
		return isSample(name) || strings.EqualFold(filepath.Base(filepath.Dir(path)), "sample")
	}
	ext := filepath.Ext(lower)
	stem := strings.TrimSuffix(lower, ext)
	switch {
	case subtitleKinds[ext], downloadKinds[ext]:
		return true
	case pictureKinds[ext]:
		if strings.HasPrefix(stem, "www.") {
			return true
		}
		cut := strings.LastIndexAny(stem, "-.")
		return folderArt[stem] || cut >= 0 && folderArt[stem[cut+1:]]
	}
	return false
}

// onlyLeftovers reports whether dir holds nothing but leftovers, in it or in
// the folders in it. A folder that cannot be read all the way through is
// taken to hold something more.
func onlyLeftovers(dir string) bool {
	only := true
	err := filepath.WalkDir(dir, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if path != dir && !d.IsDir() && !leftover(path, d) {
			only = false
			return fs.SkipAll
		}
		return nil
	})
	return err == nil && only
}

// removeBeside deletes what belonged to a video that was just deleted, and
// to no other: the files beside it under its name, such as its poster
// "Film.jpg" and its subtitles "Film.en.srt". A file that another video in
// the folder could go by, as "Film.Two.jpg" next to "Film.Two.mkv", stays.
func removeBeside(full string) {
	dir := filepath.Dir(full)
	beside, err := os.ReadDir(dir)
	if err != nil {
		return
	}
	stemOf := func(name string) string {
		return strings.ToLower(strings.TrimSuffix(name, filepath.Ext(name))) + "."
	}
	mine := stemOf(filepath.Base(full))
	var others []string
	for _, d := range beside {
		if isVideo(d.Name()) && filepath.Join(dir, d.Name()) != full {
			others = append(others, stemOf(d.Name()))
		}
	}
	for _, d := range beside {
		name := strings.ToLower(d.Name())
		ext := filepath.Ext(name)
		if !d.Type().IsRegular() || isVideo(name) || !strings.HasPrefix(name, mine) {
			continue
		}
		if !pictureKinds[ext] && !subtitleKinds[ext] && ext != ".nfo" {
			continue
		}
		theirs := false
		for _, other := range others {
			theirs = theirs || len(other) >= len(mine) && strings.HasPrefix(name, other)
		}
		if theirs {
			continue
		}
		path := filepath.Join(dir, d.Name())
		if err := os.Remove(path); err != nil && !os.IsNotExist(err) {
			slog.Warn("🗑️ could not delete what came with the video", "path", path, "err", err)
		}
	}
}

// removeBelongings deletes what came with a video that was just deleted:
// what lies beside it, and the poster kept for it on the device when it was
// in one of the owner's folders.
func (l *Library) removeBelongings(full string) {
	removeBeside(full)
	if kept := l.posterFor(full); kept != posterBeside(full) {
		if err := os.Remove(kept); err != nil && !os.IsNotExist(err) {
			slog.Warn("🗑️ could not delete the poster of the video", "path", kept, "err", err)
		}
	}
}
