package videos

import (
	"context"
	"crypto/sha1"
	"encoding/hex"
	"image"
	"log/slog"
	"os"
	"path/filepath"

	"livingroom.cloud/server/internal/media"
)

// Small copies of the library's pictures, for its lists. A poster is 780
// pixels wide and a still of an episode up to 1920, and a list shows either
// in a card a few fingers wide. A phone that is sent a few hundred of them
// at their full size has to hold them all open, and stutters as it scrolls.
// The small copy has about a seventh of the pixels and of the bytes.
//
// A copy is made the first time it is asked for, or a little ahead of that
// by the library's own pass, and kept on the device, never beside the video.

// thumbSide is how many pixels the longer side of a small copy has: 400 by
// 600 for a poster, which is sharp in a card on a phone's screen.
const thumbSide = 600

// thumbsInAPass is how many small copies a pass makes ahead of being asked,
// and picturesInAPass how many pictures it looks at for that: most stills of
// episodes are small as they are, and need only a look.
const (
	thumbsInAPass   = 24
	picturesInAPass = 240
)

// thumbDir is where the small copies are kept.
func (l *Library) thumbDir() string {
	if l.Thumbs != "" {
		return l.Thumbs
	}
	if l.Shelf != "" {
		return filepath.Join(l.Shelf, ".thumbs")
	}
	return ""
}

// Thumb answers with the file that holds the small copy of the picture the
// dashboard asks for as virtual. A picture that is small already, or that
// cannot be made smaller, is answered with as it is.
func (l *Library) Thumb(virtual string) (string, error) {
	file, _, err := l.thumb(virtual)
	return file, err
}

// thumb is Thumb, and says whether the small copy was made just now.
func (l *Library) thumb(virtual string) (file string, fresh bool, err error) {
	full, info, err := l.posterFile(virtual)
	if err != nil {
		return "", false, err
	}
	dir := l.thumbDir()
	if dir == "" {
		return full, false, nil
	}
	sum := sha1.Sum([]byte(full))
	thumb := filepath.Join(dir, hex.EncodeToString(sum[:10])+".jpg")
	// It is as it was made while it is no older than the picture.
	made := func() bool {
		copy, err := os.Stat(thumb)
		return err == nil && copy.Size() > 0 && !copy.ModTime().Before(info.ModTime())
	}
	if made() {
		return thumb, false, nil
	}
	// Only the head of the file is read to see how big the picture is.
	if !biggerThan(full, thumbSide) {
		return full, false, nil
	}
	// One at a time: a picture takes a lot of memory while it is open.
	l.shrinking.Lock()
	defer l.shrinking.Unlock()
	if made() {
		return thumb, false, nil
	}
	whole, err := os.ReadFile(full)
	if err != nil {
		return "", false, err
	}
	small, err := media.Shrink(whole, thumbSide)
	if err != nil {
		slog.Warn("🎨 could not make a small copy of a picture", "path", full, "err", err)
		return full, false, nil
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return full, false, nil
	}
	tmp := thumb + ".new"
	if err := os.WriteFile(tmp, small, 0o644); err != nil {
		return full, false, nil
	}
	if err := os.Rename(tmp, thumb); err != nil {
		_ = os.Remove(tmp)
		return full, false, nil
	}
	return thumb, true, nil
}

// biggerThan says whether the picture in a file has a side longer than side.
// One that cannot be read as a picture has not.
func biggerThan(file string, side int) bool {
	f, err := os.Open(file)
	if err != nil {
		return false
	}
	defer f.Close()
	facts, _, err := image.DecodeConfig(f)
	return err == nil && (facts.Width > side || facts.Height > side)
}

// makeThumbs makes some of the small copies that the lists will ask for, so
// that the first look at a shelf does not wait for them. It says whether
// there are more pictures to see to, which the next pass does.
func (l *Library) makeThumbs(ctx context.Context) (more bool) {
	if l.thumbDir() == "" {
		return false
	}
	l.mu.Lock()
	if l.thumbed == nil {
		l.thumbed = map[string]bool{}
	}
	var wanted []string
	want := func(virtual string) {
		if virtual != "" && !l.thumbed[virtual] && len(wanted) < picturesInAPass {
			l.thumbed[virtual] = true
			wanted = append(wanted, virtual)
		}
	}
	for _, e := range l.entries {
		if len(wanted) >= picturesInAPass {
			break
		}
		if e.Status != Ready {
			continue
		}
		want(e.Poster)
		if e.Season > 0 && e.Title != "" {
			if cover := l.showCoverPath(e.Title); cover != "" {
				want(l.virtualOf(cover))
			}
			if cover := l.seasonCoverPath(e.Title, e.Season); cover != "" {
				want(l.virtualOf(cover))
			}
		}
	}
	l.mu.Unlock()
	made := 0
	for at, virtual := range wanted {
		if ctx.Err() != nil || made >= thumbsInAPass {
			// The rest are for a later pass.
			l.mu.Lock()
			for _, left := range wanted[at:] {
				delete(l.thumbed, left)
			}
			l.mu.Unlock()
			return ctx.Err() == nil
		}
		if _, fresh, _ := l.thumb(virtual); fresh {
			made++
		}
	}
	return len(wanted) >= picturesInAPass
}
