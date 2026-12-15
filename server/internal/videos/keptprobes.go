package videos

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io/fs"
	"log/slog"
	"os"
	"path/filepath"
	"sync"
)

// What ffprobe said about each video in the download folders is kept
// between runs. Asking takes a tenth of a second or more for each file on a
// Raspberry Pi, and the download folders can hold hundreds of videos: a
// start that asked about every one of them again kept the library from
// filling for a minute. A file with the size and the modified time it had
// is the file it was, so what was said about it is read back instead.
//
// The answer is kept as ffprobe gave it, and read again at each start. A
// version that reads more out of it needs nothing asked again, and one that
// asks another question (probeEntries) asks about each file anew.

// keptAnswers is the kept answers, read from the file the first time one is
// looked for.
type keptAnswers struct {
	mu   sync.Mutex
	read bool
	// files is the answer for each file, by its path.
	files   map[string]keptProbe
	changed bool
}

type keptProbe struct {
	Stamp  string          `json:"stamp"`
	Answer json.RawMessage `json:"answer"`
}

type keptProbes struct {
	// Asked is the question the answers are to.
	Asked string               `json:"asked"`
	Files map[string]keptProbe `json:"files"`
}

// probeKept is what probeFile says about a file, from what was kept when
// the file has not changed since it was asked about.
func (l *Library) probeKept(ctx context.Context, full, stamp string) (probe, error) {
	if answer, ok := l.keptAnswer(full, stamp); ok {
		if p, err := parseProbe(answer, full); err == nil {
			return p, nil
		}
	}
	out, err := askFFprobe(ctx, full)
	if err != nil {
		return probe{}, err
	}
	p, err := parseProbe(out, full)
	if err != nil {
		return probe{}, err
	}
	var small bytes.Buffer
	if json.Compact(&small, out) == nil {
		l.answers.mu.Lock()
		l.loadProbes()
		l.answers.files[full] = keptProbe{Stamp: stamp, Answer: small.Bytes()}
		l.answers.changed = true
		l.answers.mu.Unlock()
	}
	return p, nil
}

func (l *Library) keptAnswer(full, stamp string) (json.RawMessage, bool) {
	l.answers.mu.Lock()
	defer l.answers.mu.Unlock()
	l.loadProbes()
	kept, ok := l.answers.files[full]
	return kept.Answer, ok && kept.Stamp == stamp
}

// loadProbes is called with probes.mu held.
func (l *Library) loadProbes() {
	if l.answers.read {
		return
	}
	l.answers.read = true
	l.answers.files = map[string]keptProbe{}
	if l.Probes == "" {
		return
	}
	body, err := os.ReadFile(l.Probes)
	if errors.Is(err, fs.ErrNotExist) {
		return
	}
	var kept keptProbes
	if err == nil {
		err = json.Unmarshal(body, &kept)
	}
	switch {
	case err != nil:
		slog.Warn("🎬 could not read what is known about the videos; each is looked at again", "err", err)
	case kept.Asked != probeEntries:
		// The answers are to another question. The file is written anew.
		l.answers.changed = true
	case kept.Files != nil:
		l.answers.files = kept.Files
	}
}

// keepProbes forgets the answers about files that are no longer in the
// download folders, and saves what is kept when it changed. found is the
// files a scan found there.
func (l *Library) keepProbes(found map[string]bool) {
	l.answers.mu.Lock()
	defer l.answers.mu.Unlock()
	if !l.answers.read {
		return
	}
	for full := range l.answers.files {
		if !found[full] {
			delete(l.answers.files, full)
			l.answers.changed = true
		}
	}
	if !l.answers.changed || l.Probes == "" {
		return
	}
	if err := writeProbes(l.Probes, keptProbes{Asked: probeEntries, Files: l.answers.files}); err != nil {
		slog.Warn("🎬 could not save what is known about the videos", "err", err)
		return
	}
	l.answers.changed = false
}

func writeProbes(file string, kept keptProbes) error {
	body, err := json.Marshal(kept)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
		return err
	}
	tmp := file + ".tmp"
	if err := os.WriteFile(tmp, body, 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, file)
}
