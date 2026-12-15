package videos

import (
	"encoding/json"
	"errors"
	"io/fs"
	"log/slog"
	"maps"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

// Picks are the copies the owner chose to watch, of videos the library has
// more than once. Without a pick the library lists the copy that plays best
// (see markOne). A pick holds until another copy of the same video is
// picked, or the picked one is deleted. It follows its file when the file is
// renamed, converted or moved to a drive.

// ErrNoCopies means a video was picked that the library has only once.
var ErrNoCopies = errors.New("the library has this video only once")

// picks is kept in a file of its own, as the path of each pick and when it
// was picked. The map is never changed once it is held: each change makes a
// new one, so Items can read it without copying it.
type picks struct {
	mu   sync.Mutex
	read bool
	when map[string]int64
}

// pickedNow is every pick, read from the file the first time it is asked
// for.
func (l *Library) pickedNow() map[string]int64 {
	l.picks.mu.Lock()
	defer l.picks.mu.Unlock()
	return l.loadPicks()
}

// loadPicks is called with picks.mu held.
func (l *Library) loadPicks() map[string]int64 {
	if l.picks.read {
		return l.picks.when
	}
	l.picks.read = true
	if l.Picks == "" {
		return nil
	}
	body, err := os.ReadFile(l.Picks)
	if err != nil {
		if !errors.Is(err, fs.ErrNotExist) {
			slog.Warn("🎬 could not read which copies were picked", "err", err)
		}
		return nil
	}
	if err := json.Unmarshal(body, &l.picks.when); err != nil {
		slog.Warn("🎬 could not read which copies were picked", "err", err)
	}
	return l.picks.when
}

// changePicks hands change a copy of the picks to change, and keeps and
// saves what it made of them.
func (l *Library) changePicks(change func(map[string]int64)) error {
	l.picks.mu.Lock()
	defer l.picks.mu.Unlock()
	next := maps.Clone(l.loadPicks())
	if next == nil {
		next = map[string]int64{}
	}
	change(next)
	l.picks.when = next
	if l.Picks == "" {
		return nil
	}
	body, err := json.MarshalIndent(next, "", "  ")
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(l.Picks), 0o755); err != nil {
		return err
	}
	tmp := l.Picks + ".tmp"
	if err := os.WriteFile(tmp, append(body, '\n'), 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, l.Picks)
}

// Pick makes this copy of a video the one the library lists and plays. The
// other copies stay where they are, as spares.
func (l *Library) Pick(virtual string) error {
	virtual = strings.TrimSpace(virtual)
	items := l.Items()
	listed := ""
	for _, item := range items {
		if item.Path == virtual {
			listed = item.CopyOf
			if listed == "" && len(item.Copies) > 0 {
				listed = item.Path
			}
			break
		}
	}
	if listed == "" {
		return ErrNoCopies
	}
	// The video's other copies are no longer picked, so that one pick
	// stands for each video.
	others := []string{listed}
	for _, item := range items {
		if item.Path == listed {
			for _, copy := range item.Copies {
				others = append(others, copy.Path)
			}
			break
		}
	}
	err := l.changePicks(func(when map[string]int64) {
		for _, path := range others {
			delete(when, path)
		}
		when[virtual] = time.Now().UnixMilli()
	})
	if err != nil {
		return err
	}
	slog.Info("🎬 copy picked to watch", "path", virtual)
	return nil
}

// unpick forgets a pick whose file is gone.
func (l *Library) unpick(virtual string) {
	if _, ok := l.pickedNow()[virtual]; !ok {
		return
	}
	if err := l.changePicks(func(when map[string]int64) { delete(when, virtual) }); err != nil {
		slog.Warn("🎬 could not save which copies were picked", "err", err)
	}
}

// movePick has a pick follow its file to another path.
func (l *Library) movePick(from, to string) {
	at, ok := l.pickedNow()[from]
	if !ok {
		return
	}
	err := l.changePicks(func(when map[string]int64) {
		delete(when, from)
		when[to] = at
	})
	if err != nil {
		slog.Warn("🎬 could not save which copies were picked", "err", err)
	}
}
