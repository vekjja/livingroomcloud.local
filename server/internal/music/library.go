// Package music keeps the catalog of the songs in the music folder: what
// their tags say and what their covers look like. It also keeps what the
// household made of them: the songs it likes, its playlists, and what was
// played last.
package music

import (
	"context"
	"crypto/sha1"
	"encoding/hex"
	"encoding/json"
	"io/fs"
	"log/slog"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
)

// Problem is a refusal worded for the person at the dashboard, which shows
// it as it is.
type Problem string

func (p Problem) Error() string { return string(p) }

// A look at the folder costs one question per song, so it is not taken more
// often than this.
const lookEvery = 10 * time.Second

// While songs are being read, what has been read so far is shown this often.
const showEvery = 2 * time.Second

// Library is the catalog of one music folder.
type Library struct {
	root string
	// data is the folder the catalog, the covers and the playlists are kept in.
	data string

	mu sync.Mutex
	// songs is every song by its path, and list the same sorted by path.
	// list is replaced and never changed, so it can be handed out.
	songs   map[string]Song
	list    []Song
	looking bool
	looked  time.Time
	found   int
	read    int
	kept    Kept

	// Downloading lists the files that a download has not finished. They
	// are not songs yet: one has no tags to read until its start is
	// there, and stops in the middle when it is played. Nil is no downloads.
	Downloading func(context.Context) ([]string, error)

	// Lookup has the store asked for what the songs leave out: the album
	// of a loose song, and the cover of an album that has none.
	Lookup bool
	// answers is what the store said, by the question. asking says
	// questions are being asked, and leaveUntil when the next may be.
	answers    map[string]Found
	asking     bool
	leaveUntil time.Time

	// drawing lets one cover be made at a time: a big picture takes a lot
	// of memory while it is made smaller.
	drawing sync.Mutex
}

// Status is the catalog as the dashboard asks for it. What is kept about
// the songs is asked for apart, as it changes far more often and is small.
type Status struct {
	Root  string `json:"root"`
	Songs []Song `json:"songs"`
	// Looked says the folder has been looked at, so that no songs means
	// there are none. Reading says songs are still being read, and Read
	// how many of the Found have been.
	Looked  bool `json:"looked"`
	Reading bool `json:"reading"`
	Found   int  `json:"found"`
	Read    int  `json:"read"`
}

// Open reads what is known of the music folder root from data, where it is
// kept. The folder itself is looked at when the catalog is first asked for.
func Open(root, data string) *Library {
	l := &Library{root: root, data: data, songs: map[string]Song{}, answers: map[string]Found{}}
	_ = readJSON(filepath.Join(data, "store.json"), &l.answers)
	var songs []Song
	if readJSON(filepath.Join(data, "catalog.json"), &songs) == nil {
		for _, song := range songs {
			l.songs[song.Path] = song
		}
	}
	l.list = l.shown(l.songs)
	_ = readJSON(filepath.Join(data, "kept.json"), &l.kept)
	l.kept.tidy()
	return l
}

// Status answers with the catalog as it is, and has the folder looked at
// again when that was a while ago.
func (l *Library) Status() Status {
	l.mu.Lock()
	defer l.mu.Unlock()
	if !l.looking && time.Since(l.looked) >= lookEvery {
		l.looking = true
		go l.look()
	}
	return Status{
		Root:    l.root,
		Songs:   l.list,
		Looked:  !l.looked.IsZero() || len(l.list) > 0,
		Reading: l.looking && l.read < l.found,
		Found:   l.found,
		Read:    l.read,
	}
}

// Wait returns once the folder is not being looked at and the store is not
// being asked. Tests use it.
func (l *Library) Wait() {
	for {
		l.mu.Lock()
		looking := l.looking || l.asking
		l.mu.Unlock()
		if !looking {
			return
		}
		time.Sleep(5 * time.Millisecond)
	}
}

type file struct {
	path, rel string
	info      os.FileInfo
}

// look goes through the folder. A song that is as it was is not opened
// again, so a look at a folder that has not changed reads no file.
func (l *Library) look() {
	var files []file
	// The picture that lies in each folder, for the songs with none inside.
	lying := map[string]string{}
	l.mu.Lock()
	before := l.songs
	l.mu.Unlock()
	// A file that is still downloading is left out. When that cannot be
	// asked, the songs there were stay, and nothing new is taken.
	var partial []string
	asked := true
	if l.Downloading != nil {
		var err error
		if partial, err = l.Downloading(context.Background()); err != nil {
			asked = false
		}
	}
	held := func(path string) bool {
		for _, part := range partial {
			if path == part || strings.HasPrefix(path, part+string(filepath.Separator)) {
				return true
			}
		}
		return false
	}
	_ = filepath.WalkDir(l.root, func(path string, d fs.DirEntry, err error) error {
		if err != nil || path == l.root {
			return nil
		}
		name := d.Name()
		if strings.HasPrefix(name, ".") {
			if d.IsDir() {
				return fs.SkipDir
			}
			return nil
		}
		if d.IsDir() || !d.Type().IsRegular() {
			return nil
		}
		if held(path) {
			return nil
		}
		if folderPicture(name) {
			dir := filepath.Dir(path)
			if lying[dir] == "" {
				lying[dir] = path
			}
			return nil
		}
		if !Types[strings.ToLower(filepath.Ext(name))] {
			return nil
		}
		if _, known := before[path]; !asked && !known {
			return nil
		}
		info, err := d.Info()
		if err != nil {
			return nil
		}
		rel, _ := filepath.Rel(l.root, path)
		files = append(files, file{path, rel, info})
		return nil
	})

	l.mu.Lock()
	l.found, l.read = len(files), 0
	l.mu.Unlock()

	now := make(map[string]Song, len(files))
	changed := len(files) != len(before)
	shown := time.Now()
	for i, f := range files {
		song, known := before[f.path]
		if !known || song.Size != f.info.Size() || song.Modified != f.info.ModTime().UnixMilli() {
			var picture []byte
			song, picture = read(f.path, f.rel, f.info)
			if picture != nil {
				l.keepCover(song.Cover, func() ([]byte, error) { return picture, nil })
			}
			changed = true
		}
		if !song.Own {
			cover := lyingCover(lying[filepath.Dir(f.path)])
			changed = changed || cover != song.Cover
			song.Cover = cover
		}
		now[f.path] = song
		// A first reading of a big folder takes a while. What has been
		// read shows meanwhile, among the songs as they were.
		l.mu.Lock()
		l.read = i + 1
		if changed && time.Since(shown) >= showEvery {
			shown = time.Now()
			both := make(map[string]Song, len(before)+len(now))
			for path, song := range before {
				both[path] = song
			}
			for path, song := range now {
				both[path] = song
			}
			l.list = l.shown(both)
		}
		l.mu.Unlock()
	}

	l.mu.Lock()
	l.songs = now
	if changed {
		l.list = l.shown(now)
	}
	l.looking, l.looked = false, time.Now()
	ask := l.Lookup && !l.asking && time.Now().After(l.leaveUntil)
	if ask {
		l.asking = true
	}
	l.mu.Unlock()
	if changed {
		// The songs are kept as they are, without what the store added.
		if err := writeJSON(filepath.Join(l.data, "catalog.json"), sorted(now)); err != nil {
			slog.Warn("🎵 could not keep the music catalog", "err", err)
		}
		slog.Info("🎵 music library", "songs", len(now))
	}
	if ask {
		go l.ask()
	}
}

// shown is the songs as they are listed: sorted, each with what the store
// knew of what it leaves out. l.mu is held.
func (l *Library) shown(songs map[string]Song) []Song {
	list := sorted(songs)
	for i, song := range list {
		if key := wanted(song); key != "" {
			list[i] = l.answers[key].with(song)
		}
	}
	return list
}

// ask puts the questions the songs have to the store, one at a time. Each
// answer shows as soon as it is there. It ends when nothing is left to
// ask, or when the store cannot be reached, and starts again after a
// later look at the folder.
func (l *Library) ask() {
	asked := 0
	defer func() {
		l.mu.Lock()
		l.asking = false
		l.mu.Unlock()
		if asked > 0 {
			slog.Info("🎵 asked the store about music", "questions", asked)
		}
	}()
	for {
		l.mu.Lock()
		var key string
		var about Song
		for _, song := range l.songs {
			want := wanted(song)
			if want == "" {
				continue
			}
			// The smallest of them, so that the order is always the same.
			known, ok := l.answers[want]
			due := !ok || (!known.hit() && time.Since(time.UnixMilli(known.Asked)) > askAgainAfter)
			if due && (key == "" || want < key) {
				key, about = want, song
			}
		}
		l.mu.Unlock()
		if key == "" {
			return
		}
		found, err := askStore(context.Background(), about)
		if err != nil {
			slog.Warn("🎵 the store could not be asked about music", "err", err)
			l.mu.Lock()
			l.leaveUntil = time.Now().Add(leaveAloneFor)
			l.mu.Unlock()
			return
		}
		asked++
		if found.Art != "" {
			if picture, err := fetchArt(context.Background(), found.Art); err == nil {
				sum := sha1.Sum(picture)
				found.Cover = hex.EncodeToString(sum[:10])
				if l.keepCover(found.Cover, func() ([]byte, error) { return picture, nil }) != nil {
					found.Cover = ""
				}
			}
		}
		l.mu.Lock()
		l.answers[key] = found
		l.list = l.shown(l.songs)
		answers := make(map[string]Found, len(l.answers))
		for question, answer := range l.answers {
			answers[question] = answer
		}
		l.mu.Unlock()
		if err := writeJSON(filepath.Join(l.data, "store.json"), answers); err != nil {
			slog.Warn("🎵 could not keep what the store said", "err", err)
		}
		time.Sleep(storePace)
	}
}

// song answers with the song at path, when the catalog has it.
func (l *Library) song(path string) (Song, bool) {
	l.mu.Lock()
	defer l.mu.Unlock()
	song, ok := l.songs[path]
	return song, ok
}

func sorted(songs map[string]Song) []Song {
	list := make([]Song, 0, len(songs))
	for _, song := range songs {
		list = append(list, song)
	}
	sort.Slice(list, func(i, j int) bool { return list[i].Path < list[j].Path })
	return list
}

func readJSON(path string, into any) error {
	b, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	return json.Unmarshal(b, into)
}

// writeJSON replaces the file in one step, so that a power cut leaves the
// old one or the new one.
func writeJSON(path string, from any) error {
	b, err := json.Marshal(from)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, b, 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}
