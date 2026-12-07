package tv

import (
	"context"
	"encoding/json"
	"io/fs"
	"log/slog"
	"math/rand"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

// Slideshow is the pictures the TV shows while nothing plays, when they
// come from a folder on the device and not from the one wallpaper.
type Slideshow struct {
	// Folder is the folder, as the dashboard names it. Empty means none.
	Folder string `json:"folder"`
	// Shuffle moves on to another picture every Every seconds. Without it
	// the first picture stays.
	Shuffle bool `json:"shuffle"`
	Every   int  `json:"every"`
	// Random picks the next picture by chance. Without it they are shown in
	// the order of their names.
	Random bool `json:"random"`
}

const (
	// The shortest and the usual time a picture stays, in seconds.
	minSlideSeconds     = 5
	defaultSlideSeconds = 60
	// How often the folder is read again for new pictures.
	slidesEvery = time.Minute
	// More pictures than this are not looked at.
	maxSlides = 5000
	// Pictures in folders inside folders are found this deep.
	slideDepth = 3
)

// pictureFit makes mpv scale a picture down to a 1080p screen before it is
// drawn. A photo from a phone is larger than the largest picture the small
// Pi's graphics chip can hold, and would show as nothing.
const pictureFit = "scale=w=1920:h=1080:force_original_aspect_ratio=decrease"

var pictureTypes = map[string]bool{".jpg": true, ".jpeg": true, ".png": true, ".webp": true}

func (s Slideshow) clean() Slideshow {
	s.Folder = strings.TrimSpace(s.Folder)
	if s.Every < minSlideSeconds {
		if s.Every <= 0 {
			s.Every = defaultSlideSeconds
		} else {
			s.Every = minSlideSeconds
		}
	}
	return s
}

// slideState is what the player knows of the slideshow. p.mu guards it.
type slideState struct {
	loaded  bool
	set     Slideshow
	list    []string
	listed  time.Time
	current string
	shown   time.Time
}

// slideshow is the setting, read from its file the first time.
func (p *Player) slideshow() Slideshow {
	p.mu.Lock()
	defer p.mu.Unlock()
	if !p.slides.loaded {
		p.slides.loaded = true
		p.slides.set = Slideshow{}.clean()
		if p.SlidesFile != "" {
			if data, err := os.ReadFile(p.SlidesFile); err == nil {
				var saved Slideshow
				if json.Unmarshal(data, &saved) == nil {
					p.slides.set = saved.clean()
				}
			}
		}
	}
	return p.slides.set
}

// SetSlideshow chooses the folder and how its pictures follow each other.
// An empty folder goes back to the one wallpaper, or the logo.
func (p *Player) SetSlideshow(ctx context.Context, next Slideshow) error {
	next = next.clean()
	// The pictures are found once: to see that there are some, and to be
	// the list that is shown from.
	var found []string
	var foundAt time.Time
	if next.Folder != "" {
		dir, err := p.slideFolder(next.Folder)
		if err != nil {
			return Problem("That folder cannot be opened")
		}
		if found, foundAt = listPictures(dir), time.Now(); len(found) == 0 {
			return Problem("There are no pictures in that folder")
		}
	}
	p.slideshow()
	if p.SlidesFile != "" {
		data, _ := json.Marshal(next)
		if err := os.MkdirAll(filepath.Dir(p.SlidesFile), 0o755); err != nil {
			return Problem("The setting could not be saved")
		}
		if err := os.WriteFile(p.SlidesFile, data, 0o644); err != nil {
			slog.Warn("📺 could not save the TV's pictures setting", "err", err)
			return Problem("The setting could not be saved")
		}
	}
	p.mu.Lock()
	p.slides.set = next
	p.slides.list, p.slides.listed, p.slides.current = found, foundAt, ""
	p.mu.Unlock()
	slog.Info("📺 TV pictures", "folder", next.Folder, "shuffle", next.Shuffle, "every", next.Every, "random", next.Random)
	p.ShowPicture(ctx)
	return nil
}

func (p *Player) slideFolder(folder string) (string, error) {
	if p.Folder == nil {
		return "", fs.ErrNotExist
	}
	dir, err := p.Folder(folder)
	if err != nil {
		return "", err
	}
	st, err := os.Stat(dir)
	if err != nil {
		return "", err
	}
	if !st.IsDir() {
		return "", fs.ErrNotExist
	}
	return dir, nil
}

// listPictures is the pictures in dir and the folders inside it, in the
// order of their names. Hidden files and folders are left out.
func listPictures(dir string) []string {
	var out []string
	base := strings.Count(filepath.Clean(dir), string(os.PathSeparator))
	_ = filepath.WalkDir(dir, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		if path != dir && strings.HasPrefix(d.Name(), ".") {
			if d.IsDir() {
				return filepath.SkipDir
			}
			return nil
		}
		if d.IsDir() {
			if strings.Count(filepath.Clean(path), string(os.PathSeparator))-base >= slideDepth {
				return filepath.SkipDir
			}
			return nil
		}
		if pictureTypes[strings.ToLower(filepath.Ext(path))] {
			out = append(out, path)
			if len(out) >= maxSlides {
				return fs.SkipAll
			}
		}
		return nil
	})
	// Sorted without regard to case, on names made lower-case once and not
	// again for every two that are compared.
	lower := make([]string, len(out))
	for i, path := range out {
		lower[i] = strings.ToLower(path)
	}
	sort.Sort(&byLower{paths: out, lower: lower})
	return out
}

type byLower struct{ paths, lower []string }

func (b *byLower) Len() int           { return len(b.paths) }
func (b *byLower) Less(i, j int) bool { return b.lower[i] < b.lower[j] }
func (b *byLower) Swap(i, j int) {
	b.paths[i], b.paths[j] = b.paths[j], b.paths[i]
	b.lower[i], b.lower[j] = b.lower[j], b.lower[i]
}

// slidePictures is the folder's pictures, read again now and then.
func (p *Player) slidePictures() []string {
	set := p.slideshow()
	if set.Folder == "" {
		return nil
	}
	p.mu.Lock()
	fresh := p.slides.list != nil && time.Since(p.slides.listed) < slidesEvery
	list := p.slides.list
	p.mu.Unlock()
	if fresh {
		return list
	}
	list = []string{}
	if dir, err := p.slideFolder(set.Folder); err == nil {
		list = listPictures(dir)
	}
	p.mu.Lock()
	// Another folder may have been chosen while this one was read. Its
	// list is not replaced by this one.
	if p.slides.set.Folder == set.Folder {
		p.slides.list, p.slides.listed = list, time.Now()
	}
	p.mu.Unlock()
	return list
}

// slide is the folder's picture to show now, or empty when no folder is
// chosen or it holds none. advance moves on to the next one first.
func (p *Player) slide(advance bool) string {
	list := p.slidePictures()
	if len(list) == 0 {
		return ""
	}
	set := p.slideshow()
	p.mu.Lock()
	defer p.mu.Unlock()
	at := -1
	for i, path := range list {
		if path == p.slides.current {
			at = i
			break
		}
	}
	switch {
	case at < 0 && set.Random && set.Shuffle:
		at = rand.Intn(len(list))
	case at < 0:
		at = 0
	case advance && set.Random && len(list) > 1:
		// Any picture but the one that is up.
		next := rand.Intn(len(list) - 1)
		if next >= at {
			next++
		}
		at = next
	case advance:
		at = (at + 1) % len(list)
	}
	if list[at] != p.slides.current || p.slides.shown.IsZero() {
		p.slides.current, p.slides.shown = list[at], time.Now()
	}
	return p.slides.current
}

// turnSlide is called every few seconds. On an idle TV whose pictures
// shuffle, it puts the next one up when the last has had its time.
func (p *Player) turnSlide(ctx context.Context, c *conn) {
	set := p.slideshow()
	if set.Folder == "" || !set.Shuffle {
		return
	}
	p.mu.Lock()
	idle := p.media == nil
	due := !p.slides.shown.IsZero() && time.Since(p.slides.shown) >= time.Duration(set.Every)*time.Second
	p.mu.Unlock()
	if !idle || !due || len(p.slidePictures()) < 2 {
		return
	}
	p.queueMu.Lock()
	defer p.queueMu.Unlock()
	p.mu.Lock()
	idle = p.media == nil
	p.mu.Unlock()
	if !idle {
		return
	}
	p.slide(true)
	_ = p.showSplash(ctx, c)
}
