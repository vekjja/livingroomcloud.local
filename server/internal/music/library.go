// Package music keeps the catalog of the songs in the music folders: the
// device's own, one on each USB drive that has one, and the owner's own
// folders, whose songs are listed where they are. It knows what their
// tags say and what their covers look like. It also keeps what the household
// made of them: the songs it likes, its playlists, the names it put right,
// and what was played last.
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

	"livingroom.cloud/server/internal/carry"
)

// Problem is a refusal worded for the person at the dashboard, which shows
// it as it is.
type Problem string

func (p Problem) Error() string { return string(p) }

// A look at the folder costs one question per song, so it is not taken more
// often than this, nor more often than every lookFactor times as long as the
// last one took: a big drive is not gone through over and over.
const (
	lookEvery  = 10 * time.Second
	lookFactor = 10
)

// notMusicFolders are a system's own folders on a drive.
var notMusicFolders = map[string]bool{
	"$recycle.bin": true, "system volume information": true, "lost+found": true,
	"@eadir": true, "#recycle": true, "#snapshot": true,
}

// While songs are being read, what has been read so far is shown this often.
const showEvery = 2 * time.Second

// Library is the catalog of the music folders.
type Library struct {
	// root is the device's own music folder.
	root string
	// data is the folder the catalog, the covers and the playlists are kept in.
	data string

	mu sync.Mutex
	// songs is every song by its path, and list the same sorted by path.
	// list is replaced and never changed, so it can be handed out.
	songs map[string]Song
	list  []Song
	// away is the songs of drives that are not plugged in. They are not in
	// the library, but do not have to be read again when the drive is back.
	away map[string]Song
	// edits is the names that were put right by hand, by the song's path.
	edits   map[string]Edit
	looking bool
	looked  time.Time
	// took is how long the last look took, and soon asks for the next one
	// the next time the catalog is asked for, whenever the last one was.
	took  time.Duration
	soon  bool
	found int
	read  int
	kept  Kept
	// deleted counts how often songs were deleted or moved, for a look that
	// was under way meanwhile.
	deleted int

	// Drives lists the music folders on the USB drives that are plugged in.
	// Nil is no drives.
	Drives func() []string

	// Folders lists the owner's own folders for music that are there now.
	// Their songs are listed where they are, and deleting one never takes
	// a folder with it. Nil is none.
	Folders func() []string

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
// The songs of a drive show once that look has found the drive.
func Open(root, data string) *Library {
	l := &Library{root: root, data: data, songs: map[string]Song{}, away: map[string]Song{}, edits: map[string]Edit{}, answers: map[string]Found{}}
	_ = readJSON(filepath.Join(data, "store.json"), &l.answers)
	_ = readJSON(filepath.Join(data, "edits.json"), &l.edits)
	var songs []Song
	if readJSON(filepath.Join(data, "catalog.json"), &songs) == nil {
		for _, song := range songs {
			if inside(root, song.Path) {
				l.songs[song.Path] = song
			} else {
				l.away[song.Path] = song
			}
		}
	}
	l.list = l.shown(l.songs)
	_ = readJSON(filepath.Join(data, "kept.json"), &l.kept)
	l.kept.tidy()
	return l
}

// Root is the device's own music folder.
func (l *Library) Root() string { return l.root }

// Status answers with the catalog as it is, and has the folder looked at
// again when that was a while ago.
func (l *Library) Status() Status {
	l.mu.Lock()
	defer l.mu.Unlock()
	if !l.looking && (l.soon || time.Since(l.looked) >= max(lookEvery, lookFactor*l.took)) {
		l.looking, l.soon = true, false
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

// Changed says the folder changed outside the library, as when files are
// deleted, renamed or moved in the dashboard's Files. The next time the
// catalog is asked for, the folder is looked at again.
func (l *Library) Changed() {
	l.mu.Lock()
	defer l.mu.Unlock()
	if !l.looked.IsZero() {
		l.soon = true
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

// inside reports whether path is below the folder root.
func inside(root, path string) bool {
	return strings.HasPrefix(path, strings.TrimSuffix(root, string(filepath.Separator))+string(filepath.Separator))
}

// roots is the music folders there are now, the device's own first, then
// those on drives, then the owner's own.
func (l *Library) roots() []string {
	roots := l.tidied()
	if l.Folders != nil {
		roots = append(roots, l.Folders()...)
	}
	return roots
}

// tidied is the music folders that are the library's own: a folder that is
// left with nothing but what came with songs that were deleted goes there.
func (l *Library) tidied() []string {
	roots := []string{l.root}
	if l.Drives != nil {
		roots = append(roots, l.Drives()...)
	}
	return roots
}

// look goes through the folders. A song that is as it was is not opened
// again, so a look at folders that have not changed reads no file.
func (l *Library) look() {
	began := time.Now()
	var files []file
	// The picture that lies in each folder, for the songs with none inside.
	lying := map[string]string{}
	roots := l.roots()
	l.mu.Lock()
	listed, deleted := l.songs, l.deleted
	// What is known of every song, also of those on a drive that was away.
	before := make(map[string]Song, len(l.songs)+len(l.away))
	for path, song := range l.away {
		before[path] = song
	}
	for path, song := range l.songs {
		before[path] = song
	}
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
	// A folder that is one of the others, inside this one, is gone through
	// as that one, so each song is in one only.
	isRoot := map[string]bool{}
	for _, root := range roots {
		isRoot[filepath.Clean(root)] = true
	}
	root := ""
	visit := func(path string, d fs.DirEntry, err error) error {
		if err != nil || path == root {
			return nil
		}
		name := d.Name()
		if d.IsDir() && (notMusicFolders[strings.ToLower(name)] || isRoot[path]) {
			return fs.SkipDir
		}
		if strings.HasPrefix(name, ".") {
			if d.IsDir() {
				return fs.SkipDir
			}
			if carry.Leftover(path) {
				_ = os.Remove(path)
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
		rel, _ := filepath.Rel(root, path)
		files = append(files, file{path, rel, info})
		return nil
	}
	for _, root = range roots {
		_ = filepath.WalkDir(root, visit)
	}

	l.mu.Lock()
	l.found, l.read = len(files), 0
	l.mu.Unlock()

	now := make(map[string]Song, len(files))
	changed := len(files) != len(listed)
	shown := time.Now()
	for i, f := range files {
		song, known := before[f.path]
		if _, there := listed[f.path]; !there {
			changed = true
		}
		if !known || song.Size != f.info.Size() || song.Modified != f.info.ModTime().UnixMilli() {
			var picture []byte
			song, picture = read(f.path, f.rel, f.info)
			if picture != nil {
				l.keepCover(song.Cover, func() ([]byte, error) { return picture, nil })
			}
			changed = true
		}
		now[f.path] = song
		// A first reading of a big folder takes a while. What has been
		// read shows meanwhile, among the songs as they were.
		l.mu.Lock()
		l.read = i + 1
		if changed && l.deleted == deleted && time.Since(shown) >= showEvery {
			shown = time.Now()
			both := make(map[string]Song, len(listed)+len(now))
			for path, song := range listed {
				both[path] = song
			}
			for path, song := range now {
				both[path] = song
			}
			l.list = l.shown(both)
		}
		l.mu.Unlock()
	}

	// The picture that lies in a folder is the cover of the songs there that
	// have none inside, where the folder is theirs (see folderCovers). It
	// takes all of a folder's songs to say, so it is said last.
	read := make([]Song, len(files))
	for i, f := range files {
		read[i] = now[f.path]
	}
	pictures := map[string]string{}
	pictureIn := func(dir string) string {
		cover, known := pictures[dir]
		if !known {
			cover = lyingCover(lying[dir])
			pictures[dir] = cover
		}
		return cover
	}
	for i, theirs := range folderCovers(read) {
		song := read[i]
		if song.Own {
			continue
		}
		cover := ""
		if theirs {
			// One disc of several may have a picture of its own, and has
			// the album's when it has not.
			if cover = pictureIn(filepath.Dir(song.Path)); cover == "" {
				cover = pictureIn(albumFolder(song.Path))
			}
		}
		if cover != song.Cover {
			song.Cover, changed = cover, true
			now[song.Path] = song
		}
	}

	// A song that was not found is deleted, or on a drive that is away.
	away := map[string]Song{}
	for path, song := range before {
		here := false
		for _, root := range roots {
			here = here || inside(root, path)
		}
		if !here {
			away[path] = song
		}
	}

	l.mu.Lock()
	// Songs were deleted or moved while this look was under way. It may have seen
	// them, so what it found is put aside and the next look decides.
	if l.deleted != deleted {
		l.looking, l.soon = false, true
		l.mu.Unlock()
		return
	}
	l.songs, l.away = now, away
	if changed {
		l.list = l.shown(now)
	}
	l.looked, l.took = time.Now(), time.Since(began)
	l.mu.Unlock()
	// The look is over once what it found is written down, and not before:
	// whoever waits for it may read the catalog, or take its folder away.
	if changed {
		l.keepCatalog()
		slog.Info("🎵 music library", "songs", len(now), "on drives that are away", len(away))
	}
	l.mu.Lock()
	l.looking = false
	ask := l.Lookup && !l.asking && time.Now().After(l.leaveUntil)
	if ask {
		l.asking = true
	}
	l.mu.Unlock()
	if ask {
		go l.ask()
	}
}

// keepCatalog writes the catalog down: the songs as they are, without what
// the store added or anybody put right.
func (l *Library) keepCatalog() {
	l.mu.Lock()
	all := make(map[string]Song, len(l.songs)+len(l.away))
	for path, song := range l.away {
		all[path] = song
	}
	for path, song := range l.songs {
		all[path] = song
	}
	l.mu.Unlock()
	if err := writeJSON(filepath.Join(l.data, "catalog.json"), sorted(all)); err != nil {
		slog.Warn("🎵 could not keep the music catalog", "err", err)
	}
}

// named is a song under the names it goes by: the album without the disc,
// and what was put right by hand, which holds whatever it is. l.mu is held.
func (l *Library) named(song Song) Song {
	return l.edits[song.Path].with(onDisc(song))
}

// shown is the songs as they are listed: sorted, each with the names it goes
// by and what the store knew of what it leaves out. l.mu is held.
func (l *Library) shown(songs map[string]Song) []Song {
	list := l.underAlbums(sorted(songs))
	for i, song := range list {
		if key := wanted(song); key != "" {
			list[i] = l.answers[key].with(song)
		}
	}
	return list
}

// underAlbums is the songs under the names they go by, and under the albums
// their folders say they are of (see albums.go). The album somebody named by
// hand stays as it was named. The list is changed in place. l.mu is held.
func (l *Library) underAlbums(list []Song) []Song {
	for i, song := range list {
		list[i] = l.named(song)
	}
	tidyAlbums(list, func(path string) bool { return l.edits[path].Album != "" })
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
		for _, song := range l.underAlbums(sorted(l.songs)) {
			want := wanted(song)
			if want == "" {
				continue
			}
			// The smallest of them, so that the order is always the same.
			known, ok := l.answers[want]
			if (!ok || known.due(want)) && (key == "" || want < key) {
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

// FolderCounts is how many songs the library lists from each folder given.
func (l *Library) FolderCounts(folders []string) []int {
	out := make([]int, len(folders))
	l.mu.Lock()
	defer l.mu.Unlock()
	for path := range l.songs {
		for i, folder := range folders {
			if inside(folder, path) {
				out[i]++
			}
		}
	}
	return out
}
