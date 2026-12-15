// Package videos keeps the video library. Downloads land in Root. Once a
// file has finished copying it is saved under Shelf with the same folders and
// a readable name, which is what the title, the poster, and the rest are
// looked up by. When a download folder has no videos left its leftover
// torrent files go with it.
//
// Drives adds download folders and shelves on other disks, such as a USB
// drive. They are listed with the rest while the drive is plugged in, and a
// new video can be saved to one of them instead of Shelf.
//
// A browser's <video> element plays only some files. One it cannot play is
// converted, and the original deleted. With OnDemand that waits until a
// browser asks for the video: until then it stays as it arrived, which a TV
// plugged into the device plays as it is. Without OnDemand every such file
// is converted as it arrives.
package videos

import (
	"bufio"
	"bytes"
	"context"
	"crypto/sha1"
	"encoding/hex"
	"errors"
	"fmt"
	"hash/fnv"
	"io"
	"io/fs"
	"log/slog"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"sort"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"

	"livingroom.cloud/server/internal/carry"
	"livingroom.cloud/server/internal/tmdb"
)

const (
	Copying    = "copying"
	Ready      = "ready"
	Queued     = "queued"
	Converting = "converting"
	Paused     = "paused"
	Failed     = "failed"
)

// Download folders that hold a file until it is complete, like Safari's
// name.mkv.download/. A single file that is still downloading keeps a suffix
// such as .part, .crdownload, or .!qB, so the walk skips it. A .!qB file whose
// torrent is gone and whose bytes are a real video is renamed back.
var partialDirs = []string{".download", ".crdownload", ".part"}

var extensions = map[string]bool{
	".mp4": true, ".m4v": true, ".mov": true, ".mkv": true, ".webm": true,
	".avi": true, ".wmv": true, ".flv": true, ".ts": true, ".m2ts": true,
	".mpg": true, ".mpeg": true, ".3gp": true,
}

// videoStem reports the real filename under qBittorrent's incomplete suffix.
func videoStem(name string) (string, bool) {
	const suffix = ".!qB"
	if !strings.HasSuffix(name, suffix) {
		return "", false
	}
	stem := strings.TrimSuffix(name, suffix)
	if !extensions[strings.ToLower(filepath.Ext(stem))] || isSample(stem) {
		return "", false
	}
	return stem, true
}

// looksLikeVideo recognizes a finished Matroska or MP4 file. qBittorrent
// preallocates the full size and writes the header first, so a file that is
// still zeros after the header stays out of the converter.
func looksLikeVideo(path string) bool {
	f, err := os.Open(path)
	if err != nil {
		return false
	}
	defer f.Close()
	buf := make([]byte, 12)
	n, _ := f.Read(buf)
	header := n >= 4 && bytes.Equal(buf[:4], []byte{0x1a, 0x45, 0xdf, 0xa3})
	if !header {
		header = n >= 8 && bytes.Equal(buf[4:8], []byte("ftyp"))
	}
	if !header {
		return false
	}
	info, err := f.Stat()
	if err != nil || info.Size() <= 64*1024 {
		return err == nil
	}
	tail := make([]byte, 64*1024)
	if _, err := f.ReadAt(tail, info.Size()-int64(len(tail))); err != nil {
		return false
	}
	return bytes.IndexFunc(tail, func(r rune) bool { return r != 0 }) >= 0
}

// ErrNotReady is returned for a video that is still waiting to be converted.
var ErrNotReady = errors.New("video is not ready to stream")

// ErrNeedsConvert is returned to a browser for a video that is in the
// library as it arrived, in a form the browser cannot play.
var ErrNeedsConvert = errors.New("video has to be converted for a browser")

// Item is one video as the dashboard sees it.
type Item struct {
	Path              string  `json:"path"`
	Name              string  `json:"name"`
	Title             string  `json:"title,omitempty"`
	Year              int     `json:"year,omitempty"`
	Season            int     `json:"season,omitempty"`
	Episode           int     `json:"episode,omitempty"`
	EpisodeTo         int     `json:"episodeTo,omitempty"`
	EpisodeTitle      string  `json:"episodeTitle,omitempty"`
	IMDbID            string  `json:"imdbId,omitempty"`
	Rating            string  `json:"rating,omitempty"`
	Plot              string  `json:"plot,omitempty"`
	Genre             string  `json:"genre,omitempty"`
	Runtime           string  `json:"runtime,omitempty"`
	Status            string  `json:"status"`
	Size              int64   `json:"size"`
	Poster            string  `json:"poster,omitempty"`
	PosterStamp       int64   `json:"posterStamp,omitempty"`
	ShowPoster        string  `json:"showPoster,omitempty"`
	ShowPosterStamp   int64   `json:"showPosterStamp,omitempty"`
	SeasonPoster      string  `json:"seasonPoster,omitempty"`
	SeasonPosterStamp int64   `json:"seasonPosterStamp,omitempty"`
	Progress          float64 `json:"progress"`
	// Order is the conversion queue position. Lower runs sooner. Ready videos
	// leave it at zero.
	Order    int      `json:"order,omitempty"`
	Duration float64  `json:"duration"`
	Changes  []string `json:"changes,omitempty"`
	Error    string   `json:"error,omitempty"`
	// Convert marks a ready video that is still as it arrived, in a form a
	// browser cannot play. A TV plays it. Changes says what converting it
	// would do.
	Convert bool `json:"convert,omitempty"`
	// Filing marks a video that is not a conversion: one that is only being
	// put on the shelf under its name, or that could not be put there.
	Filing bool `json:"filing,omitempty"`
	// Original marks a video that is in the library twice: the MP4 a
	// browser plays, and beside it the file as it arrived, which a TV plays.
	Original bool `json:"original,omitempty"`
	// Resume is the saved watch position in seconds. Nil means this response
	// did not look it up, so the player asks on its own.
	Resume *int `json:"resume,omitempty"`
	// WatchedAt is when it was last watched, in Unix milliseconds: when the
	// resume point was saved, or the end was reached. Zero or absent means it
	// has not been.
	WatchedAt int64 `json:"watchedAt,omitempty"`
	// Watched says the video was watched to its end at some time. It has no
	// resume point then, unless it was started again since.
	Watched bool `json:"watched,omitempty"`
	// OnDrive says the video is on a USB drive and not on the device.
	OnDrive bool `json:"onDrive,omitempty"`
	// Folder says the video is in one of the owner's own folders, where it
	// stays.
	Folder bool `json:"folder,omitempty"`
	// Copies is the other copies of this video that the library has, and
	// CopyOf, on one of those, the path of the copy that is listed in its
	// place (see copies.go).
	Copies []Copy `json:"copies,omitempty"`
	CopyOf string `json:"copyOf,omitempty"`
	// Show is what is known about the show. It is on the first episode of
	// each show only, to keep the list short.
	Show *ShowInfo `json:"show,omitempty"`
}

type entry struct {
	Item
	full  string
	stamp string
	since time.Time
	// downloading marks a file a download still had when it was last looked
	// at.
	downloading bool
	target      string
	legacy      string
	moveOnly    bool
	info        MovieInfo
	// show is what is known about the show an episode is of, and lookedUp
	// when all that is known was asked for.
	show     ShowInfo
	lookedUp time.Time
	probe    probe
	started  time.Time
	proc     *os.Process
	limit    *cpuLimit
	part     string
	held     bool
	waiting  bool
	// hardware: the running encode uses the encoder chip.
	// software: the chip failed on this video, so it is not tried again.
	hardware  bool
	software  bool
	removed   bool
	done      chan error
	yield     chan struct{}
	audioPick int
	// asked: a browser asked for this library video to be converted. It
	// keeps its name and its place, and only its form changes.
	asked bool
	// keep: the conversion that was asked for leaves the file as it arrived
	// in place, beside the MP4.
	keep bool
	// original is that file, for a video that is in the library twice.
	original string
	// naming is what the file's name says of its place among copies.
	naming naming
}

// setOriginal records, or forgets, the file a video arrived as.
func (e *entry) setOriginal(path string) {
	e.original = path
	e.Original = path != ""
}

// errSuspended means the encode was stopped so another video can go first.
// The ffmpeg process and the partial file stay in place.
var errSuspended = errors.New("conversion suspended")

// Library scans Root and converts what the browser cannot play in place.
type Library struct {
	Root    string
	Virtual string
	// Shelf is the organized library. Empty means a conversion replaces the
	// original in Root, which the tests use. The server sets this to its data
	// directory so downloads and the library stay apart.
	Shelf string
	// Cache is where earlier versions kept conversions under hashed names.
	// Those files are moved into the library instead of converting again.
	Cache   string
	Catalog Catalog
	// Find asks for the title, the plot and the poster, FindNumber for a film
	// whose number at IMDb is known, and Seasons for the posters of a show's
	// seasons. Nil skips the lookup.
	Find       Lookup
	FindNumber func(ctx context.Context, number string) (MovieInfo, bool)
	Seasons    SeasonArt
	// Settle is how long a file's size and modified time must stay the same
	// before it counts as fully copied or downloaded.
	Settle time.Duration
	// Rescan is how often the library looks for new files while an encode is
	// running or paused. Zero means 30 seconds, or 10 while a file is copying.
	Rescan time.Duration
	// Unfinished lists absolute paths that still belong to a download.
	// A paused or partial download stays out of the converter until it is gone
	// from this list. Nil means the library has no download client to ask.
	Unfinished func(context.Context) ([]string, error)
	// Moved is told when a video goes by another path: it was renamed,
	// converted, or moved to a drive. Nil means nobody is told.
	Moved func(from, to string)
	// OnDemand leaves a video a browser cannot play as it arrived, and
	// converts it when Convert is called for it.
	OnDemand bool
	// InPlace leaves a video in the folder it was downloaded or copied
	// into, under the name it came with, and converts it there. The
	// download folders are then shelves too. Without it a new video is
	// moved to the shelf under a readable name.
	InPlace bool
	// Drives says which folders on other disks the library uses as well.
	// A drive can be unplugged at any time, so it is asked before each scan.
	// Nil means there are none.
	Drives func() Places

	// places is the last answer from Drives. It has a lock of its own
	// because it is read while mu is held.
	placesMu sync.Mutex
	places   Places

	// Art is where the posters of videos in the owner's own folders are
	// kept, so that nothing is written there. Empty is a hidden folder on
	// the shelf.
	Art string
	// folderLooked is when the own folders were last looked through, by
	// the scan, which alone uses it. folderNow asks for a look at the next
	// scan, and folderDue for one soon. folderSeen is the folders that
	// have been looked through since they were listed, under mu.
	folderLooked time.Time
	folderNow    atomic.Bool
	folderDue    atomic.Bool
	folderSeen   map[string]bool

	// Picks is the file that holds which copy of a video the owner picked
	// to watch, of the videos the library has more than once (see
	// picks.go). Empty keeps the picks only until the server stops.
	Picks string
	picks picks

	// Probes is the file that keeps what ffprobe said about the videos in
	// the download folders, so that a start does not ask again about each
	// (see keptprobes.go). Empty keeps it only until the server stops.
	Probes  string
	answers keptAnswers

	// Thumbs is where the small copies of pictures are kept, for the
	// lists (see thumbs.go). Empty is a hidden folder on the shelf.
	// shrinking lets one be made at a time, and thumbed is the pictures
	// a pass has seen to, under mu.
	Thumbs    string
	shrinking sync.Mutex
	thumbed   map[string]bool

	// reader reads what each video is, by its name and its surroundings
	// (see shows.go). rootFiles is the videos the last scan found in the
	// download folders, as one number, for the scan to see a change by.
	reader    reader
	rootFiles uint64

	// scanning is held by a scan, and by whoever puts a file in another
	// place than a scan would look for it.
	scanning sync.Mutex

	mu      sync.Mutex
	entries map[string]*entry
	wake    chan struct{}
	// tried is what was asked for or made without a result, and when.
	tried map[string]time.Time
	// life is Run's context. Work that outlasts one request stops with it.
	life         context.Context
	tracksPruned time.Time

	scanned  bool
	summary  string
	noFFmpeg bool
	// notes is the last list of unconverted videos written to each shelf.
	notes map[string]string
}

// UseServices connects the movie catalog and The Movie Database. Either can
// be left out.
func (l *Library) UseServices(dsn string, db *tmdb.Client) {
	if dsn != "" {
		l.Catalog = &Postgres{DSN: dsn}
	}
	if db != nil {
		l.Find, l.FindNumber, l.Seasons = lookupIn(db), numberIn(db), seasonArtIn(db)
	}
}

// Close releases the catalog connection.
func (l *Library) Close() {
	if db, ok := l.Catalog.(*Postgres); ok {
		db.Close()
	}
}

func New(root, virtual, cache string) *Library {
	l := &Library{
		Root:    root,
		Virtual: strings.TrimRight(virtual, "/"),
		Cache:   cache,
		Settle:  time.Minute,
		entries: map[string]*entry{},
		wake:    make(chan struct{}, 1),
	}
	l.reader.stops = l.libraryFolders
	return l
}

// HasFFmpeg reports whether conversion is possible on this host.
//
// The answer is looked up along PATH, and it is asked for with every list
// the dashboard polls. It is kept for a few seconds, so installing ffmpeg
// is still noticed without a restart.
func HasFFmpeg() bool {
	path := os.Getenv("PATH")
	ffmpegFound.mu.Lock()
	defer ffmpegFound.mu.Unlock()
	if ffmpegFound.path != path || time.Since(ffmpegFound.at) > ffmpegLookEvery {
		_, a := exec.LookPath("ffmpeg")
		_, b := exec.LookPath("ffprobe")
		ffmpegFound.has, ffmpegFound.path, ffmpegFound.at = a == nil && b == nil, path, time.Now()
	}
	return ffmpegFound.has
}

const ffmpegLookEvery = 3 * time.Second

var ffmpegFound struct {
	mu   sync.Mutex
	path string
	at   time.Time
	has  bool
}

// art is a picture in the library as the dashboard asks for it, with the
// time it last changed.
type art struct {
	virtual string
	stamp   int64
}

// Items lists every video, sorted by path.
//
// The dashboard asks for this every few seconds. A hundred episodes share
// one show poster and a few season posters, so each picture is looked at
// once for the whole list, not once for each video that shows it.
func (l *Library) Items() []Item {
	l.mu.Lock()
	items := make([]Item, 0, len(l.entries))
	keys, said := make([]string, 0, len(l.entries)), make([]string, 0, len(l.entries))
	about, asked := map[string]*ShowInfo{}, map[string]time.Time{}
	places := l.currentPlaces()
	for _, e := range l.entries {
		key, says := l.which(e)
		keys, said = append(keys, key), append(said, says)
		item := e.Item
		// With OnDemand nothing is converted unless it is asked for, and a
		// conversion that was asked for and failed leaves its video ready.
		// So a failed video there is one that could not be filed.
		item.Filing = e.moveOnly || (l.OnDemand && e.Status == Failed)
		item.OnDrive = places.onDrive(e.full)
		item.Folder = l.inFolders(e.full)
		items = append(items, item)
		// One that was asked about later knows better.
		if e.Season > 0 && e.show != (ShowInfo{}) && (about[e.Title] == nil || e.lookedUp.After(asked[e.Title])) {
			show := e.show
			about[e.Title], asked[e.Title] = &show, e.lookedUp
		}
	}
	l.mu.Unlock()
	markCopies(items, keys, said, l.pickedNow())

	type seasonOf struct {
		title  string
		season int
	}
	shows := map[string]art{}
	seasons := map[seasonOf]art{}
	stamps := map[string]int64{}
	posterStamp := func(virtual string) int64 {
		if virtual == "" {
			return 0
		}
		stamp, known := stamps[virtual]
		if !known {
			stamp = l.imageStamp(virtual)
			stamps[virtual] = stamp
		}
		return stamp
	}
	for i := range items {
		item := &items[i]
		if item.Season > 0 && item.Title != "" {
			show, known := shows[item.Title]
			if !known {
				show = l.coverArt(l.showCoverPath(item.Title), true)
				shows[item.Title] = show
			}
			key := seasonOf{item.Title, item.Season}
			season, known := seasons[key]
			if !known {
				season = l.coverArt(l.seasonCoverPath(item.Title, item.Season), false)
				seasons[key] = season
			}
			item.ShowPoster, item.ShowPosterStamp = show.virtual, show.stamp
			item.SeasonPoster, item.SeasonPosterStamp = season.virtual, season.stamp
		}
		item.PosterStamp = posterStamp(item.Poster)
	}
	// The same library must list in the same order every time. The dashboard
	// compares one answer with the next, and Next and Previous follow it.
	sort.Sort(&byPath{items: items, lower: lowerPaths(items)})
	for i := range items {
		if item := &items[i]; item.Season > 0 && about[item.Title] != nil {
			item.Show = about[item.Title]
			delete(about, item.Title)
		}
	}
	return items
}

// byPath sorts videos by path without regard to case, and by the path as
// written when two differ only in case. The lower-case paths are made once,
// not once for every comparison.
type byPath struct {
	items []Item
	lower []string
}

func lowerPaths(items []Item) []string {
	lower := make([]string, len(items))
	for i := range items {
		lower[i] = strings.ToLower(items[i].Path)
	}
	return lower
}

func (b *byPath) Len() int { return len(b.items) }

func (b *byPath) Less(i, j int) bool {
	if b.lower[i] != b.lower[j] {
		return b.lower[i] < b.lower[j]
	}
	return b.items[i].Path < b.items[j].Path
}

func (b *byPath) Swap(i, j int) {
	b.items[i], b.items[j] = b.items[j], b.items[i]
	b.lower[i], b.lower[j] = b.lower[j], b.lower[i]
}

// WatchAll is every saved resume position, keyed by virtual path. A video
// with no row is absent. The player uses this so choosing a video can open
// it at the resume point without a second request.
func (l *Library) WatchAll(ctx context.Context) (map[string]WatchMark, error) {
	if l == nil || l.Catalog == nil {
		return map[string]WatchMark{}, nil
	}
	return l.Catalog.Positions(ctx)
}

// Watch is the resume time in seconds for a video. Zero means start at the beginning.
func (l *Library) Watch(ctx context.Context, path string) (int, error) {
	if l == nil || l.Catalog == nil {
		return 0, nil
	}
	return l.Catalog.Position(ctx, strings.TrimSpace(path))
}

// RememberWatch stores a resume time. Zero clears it, for every copy of
// the video: the library lists one copy with the place of whichever was
// watched last (see carryWatched), so a place that was left on another copy
// would be back on the video at once.
func (l *Library) RememberWatch(ctx context.Context, path string, seconds int) error {
	path = strings.TrimSpace(path)
	if path == "" {
		return errors.New("missing path")
	}
	if l == nil || l.Catalog == nil {
		return errNoDatabase
	}
	if seconds < 1 {
		var failed error
		for _, copy := range l.copiesOf(path) {
			if err := l.Catalog.Forget(ctx, copy); err != nil && failed == nil {
				failed = err
			}
		}
		return failed
	}
	return l.Catalog.Remember(ctx, path, seconds)
}

// MarkWatched records that a video was watched to its end and clears its
// resume point, so it is no longer something to continue.
func (l *Library) MarkWatched(ctx context.Context, path string) error {
	path = strings.TrimSpace(path)
	if path == "" {
		return errors.New("missing path")
	}
	if l == nil || l.Catalog == nil {
		return errNoDatabase
	}
	return l.Catalog.MarkWatched(ctx, path)
}

// WatchedAll is every video that was watched to its end, and when.
func (l *Library) WatchedAll(ctx context.Context) (map[string]time.Time, error) {
	if l == nil || l.Catalog == nil {
		return map[string]time.Time{}, nil
	}
	return l.Catalog.Watched(ctx)
}

// Source is the file to stream for a ready video. One that is waiting for a
// conversion someone asked for is still the file it was, so it counts.
func (l *Library) Source(virtual string) (string, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	e, ok := l.entries[virtual]
	if !ok {
		return "", fs.ErrNotExist
	}
	if e.Status != Ready && !e.inLine() {
		return "", ErrNotReady
	}
	return e.full, nil
}

// Delete removes a video file, what came with it such as its poster and
// subtitles, and the catalog row. Its folder goes too when nothing else is
// left in it (see removeLibraryFolder). The file is gone for good.
func (l *Library) Delete(ctx context.Context, virtual string) error {
	virtual = strings.TrimSpace(virtual)
	l.mu.Lock()
	e, ok := l.entries[virtual]
	if !ok || e.full == "" {
		l.mu.Unlock()
		return fs.ErrNotExist
	}
	full, original := e.full, e.original
	l.mu.Unlock()

	if err := os.Remove(full); err != nil && !os.IsNotExist(err) {
		slog.Warn("🗑️ could not delete the video", "path", virtual, "err", err)
		return err
	}
	if original != "" {
		if err := os.Remove(original); err != nil && !os.IsNotExist(err) {
			slog.Warn("🗑️ could not delete the original of the video", "path", virtual, "err", err)
		}
	}
	l.mu.Lock()
	delete(l.entries, virtual)
	l.mu.Unlock()
	l.unpick(virtual)
	l.removeBelongings(full)
	l.removeLibraryFolder(filepath.Dir(full))
	if l.Catalog != nil {
		if err := l.Catalog.Delete(ctx, virtual); err != nil {
			return err
		}
	}
	slog.Info("🗑️ video deleted", "path", virtual)
	return nil
}

// DeleteGroup removes every episode of a show, or of one season when season
// is greater than zero. Video files, posters, and catalog rows all go.
func (l *Library) DeleteGroup(ctx context.Context, title string, season int) error {
	title = strings.TrimSpace(title)
	if title == "" {
		return errors.New("missing title")
	}
	doomed := l.takeGroup(title, season)
	for _, item := range doomed {
		if item.proc != nil {
			_ = item.proc.Kill()
		}
		if item.part != "" {
			_ = os.Remove(item.part)
		}
		if item.full != "" {
			if err := os.Remove(item.full); err != nil && !os.IsNotExist(err) {
				slog.Warn("🗑️ could not delete the video", "path", item.path, "err", err)
			}
			if item.original != "" {
				_ = os.Remove(item.original)
			}
			l.removeBelongings(item.full)
			l.removeLibraryFolder(filepath.Dir(item.full))
		}
	}
	removed := l.deleteGroupRecords(ctx, title, season)
	if len(doomed) == 0 && removed == 0 {
		return fs.ErrNotExist
	}
	l.removeGroupArt(title, season)
	slog.Info("🗑️ videos deleted", "title", title, "season", season, "count", len(doomed))
	return nil
}

// RenameGroup gives every ready episode in the show, or in one season, a new
// series title. Year zero keeps the year those episodes already have.
func (l *Library) RenameGroup(ctx context.Context, title, next string, year, season int) error {
	title = strings.TrimSpace(title)
	next = strings.TrimSpace(next)
	if title == "" || next == "" {
		return errors.New("missing title")
	}
	picks := l.readyGroup(title, season)
	if len(picks) == 0 {
		return fs.ErrNotExist
	}
	if year <= 0 {
		year = picks[0].Year
	}
	if season <= 0 {
		l.retitleCovers(title, next)
	} else if cover := l.seasonCoverPath(title, season); cover != "" {
		if nextCover := l.seasonCoverPath(next, season); nextCover != "" {
			if _, err := os.Stat(cover); err == nil {
				_ = os.Rename(cover, nextCover)
			}
		}
	}
	var first error
	for _, e := range picks {
		rel := release{
			Title: next, Year: year, Season: e.Season, Episode: e.Episode,
			EpisodeTo: e.EpisodeTo, EpisodeTitle: e.EpisodeTitle,
		}
		if _, err := l.saveIdentity(ctx, e.Path, rel, nil, false); err != nil && first == nil {
			first = err
		}
	}
	return first
}

// RefreshGroup looks the show up again and stores posters for the ready
// episodes in that show, or in one season.
func (l *Library) RefreshGroup(ctx context.Context, title string, year, season int) error {
	title = strings.TrimSpace(title)
	if title == "" {
		return errors.New("missing title")
	}
	if l.Find == nil {
		return errors.New("metadata lookup is not available")
	}
	picks := l.readyGroup(title, season)
	if len(picks) == 0 {
		return fs.ErrNotExist
	}
	l.clearArtTried(title)
	var first error
	updated := 0
	for _, e := range picks {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		rel := l.identify(ctx, e)
		if e.info.Title == "" && e.info.IMDbID == "" && e.info.Poster == "" && e.info.ShowPoster == "" {
			if first == nil {
				first = errors.New("could not find metadata for that name")
			}
			continue
		}
		if year > 0 && rel.Year == 0 {
			rel.Year = year
		}
		if _, err := l.saveIdentity(ctx, e.Path, rel, &e.info, true); err != nil {
			if first == nil {
				first = err
			}
			continue
		}
		l.storeSeriesArt(ctx, e.full, rel, &e.info, true)
		updated++
	}
	if updated == 0 && first != nil {
		return first
	}
	return nil
}

type doomedVideo struct {
	path, full, part string
	original         string
	proc             *os.Process
}

func (l *Library) takeGroup(title string, season int) []doomedVideo {
	l.mu.Lock()
	defer l.mu.Unlock()
	var out []doomedVideo
	for path, e := range l.entries {
		if !groupMatch(e.Title, e.Season, title, season) {
			continue
		}
		e.removed = true
		delete(l.entries, path)
		out = append(out, doomedVideo{path: path, full: e.full, part: e.part, original: e.original, proc: e.proc})
	}
	return out
}

func (l *Library) readyGroup(title string, season int) []*entry {
	l.mu.Lock()
	defer l.mu.Unlock()
	var out []*entry
	for _, e := range l.entries {
		if e.Status != Ready || e.removed || !groupMatch(e.Title, e.Season, title, season) {
			continue
		}
		out = append(out, e)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Season != out[j].Season {
			return out[i].Season < out[j].Season
		}
		return out[i].Episode < out[j].Episode
	})
	return out
}

func groupMatch(title string, have int, want string, season int) bool {
	if have <= 0 || !strings.EqualFold(strings.TrimSpace(title), want) {
		return false
	}
	return season <= 0 || have == season
}

func (l *Library) deleteGroupRecords(ctx context.Context, title string, season int) int {
	if l.Catalog == nil {
		return 0
	}
	rows, err := l.Catalog.Load(ctx)
	if err != nil {
		slog.Warn("🗄️ could not read the movie catalog", "err", err)
		return 0
	}
	n := 0
	for path, rec := range rows {
		if groupMatch(rec.Title, rec.Season, title, season) {
			_ = l.Catalog.Delete(ctx, path)
			n++
		}
	}
	return n
}

func (l *Library) removeGroupArt(title string, season int) {
	if season <= 0 {
		if cover := l.showCoverPath(title); cover != "" {
			_ = os.Remove(cover)
			matches, _ := filepath.Glob(strings.TrimSuffix(cover, filepath.Ext(cover)) + " S*.jpg")
			for _, match := range matches {
				_ = os.Remove(match)
			}
		}
		return
	}
	if cover := l.seasonCoverPath(title, season); cover != "" {
		_ = os.Remove(cover)
	}
}

func (l *Library) retitleCovers(oldTitle, newTitle string) {
	if strings.EqualFold(oldTitle, newTitle) {
		return
	}
	oldCover := l.showCoverPath(oldTitle)
	newCover := l.showCoverPath(newTitle)
	if oldCover == "" || newCover == "" {
		return
	}
	if _, err := os.Stat(oldCover); err == nil {
		_ = os.Rename(oldCover, newCover)
	}
	prefix := strings.TrimSuffix(filepath.Base(oldCover), filepath.Ext(oldCover)) + " S"
	nextPrefix := strings.TrimSuffix(filepath.Base(newCover), filepath.Ext(newCover)) + " S"
	entries, err := os.ReadDir(filepath.Dir(oldCover))
	if err != nil {
		return
	}
	for _, entry := range entries {
		name := entry.Name()
		if strings.HasPrefix(name, prefix) && strings.HasSuffix(strings.ToLower(name), ".jpg") {
			_ = os.Rename(filepath.Join(filepath.Dir(oldCover), name), filepath.Join(filepath.Dir(newCover), nextPrefix+strings.TrimPrefix(name, prefix)))
		}
	}
}

func (l *Library) clearArtTried(title string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	delete(l.tried, "show:"+strings.ToLower(title))
	seasons := "seasons:" + strings.ToLower(title) + ":"
	for key := range l.tried {
		if strings.HasPrefix(key, seasons) {
			delete(l.tried, key)
		}
	}
}

// Rename changes the title shown in the library and the file name on disk.
// Year zero keeps the year the video already has.
func (l *Library) Rename(ctx context.Context, virtual, title string, year int) (string, error) {
	rel, err := l.identity(virtual, title, year)
	if err != nil {
		return "", err
	}
	return l.saveIdentity(ctx, virtual, rel, nil, false)
}

// Refresh looks the title up again and stores the poster, plot, and the
// name that lookup returned.
func (l *Library) Refresh(ctx context.Context, virtual, title string, year int) (string, error) {
	rel, err := l.identity(virtual, title, year)
	if err != nil {
		return "", err
	}
	if l.Find == nil {
		return "", errors.New("metadata lookup is not available")
	}
	season, episode := 0, 0
	if rel.Season > 0 {
		season = rel.Season
		if rel.Episode > 0 && (rel.EpisodeTo == 0 || rel.EpisodeTo == rel.Episode) {
			episode = rel.Episode
		}
	}
	info, ok := l.Find(ctx, rel.Title, rel.Year, season, episode)
	if !ok || (info.Title == "" && info.IMDbID == "") {
		return "", errors.New("could not find metadata for that name")
	}
	if info.Title != "" {
		rel.Title = info.Title
	}
	if info.Year > 0 {
		rel.Year = info.Year
	}
	if info.EpisodeTitle != "" && rel.Season > 0 {
		rel.EpisodeTitle = info.EpisodeTitle
	}
	// Only a rename renames the file. Looking it up again is no rename.
	return l.saveIdentity(ctx, virtual, rel, &info, true)
}

func (l *Library) identity(virtual, title string, year int) (release, error) {
	raw := strings.TrimSpace(title)
	title = displayTitle(title)
	l.mu.Lock()
	defer l.mu.Unlock()
	e, ok := l.entries[virtual]
	if !ok || e.full == "" {
		return release{}, fs.ErrNotExist
	}
	if e.Status != Ready {
		return release{}, errors.New("video is not ready")
	}
	if raw != "" && title == "" {
		return release{}, errors.New("missing title")
	}
	if title == "" {
		title = e.Title
	}
	if title == "" {
		title = l.releaseOf(e.full).Title
	}
	title = displayTitle(title)
	if title == "" {
		return release{}, errors.New("missing title")
	}
	if year <= 0 {
		year = e.Year
	}
	return release{
		Title: title, Year: year, Season: e.Season, Episode: e.Episode,
		EpisodeTo: e.EpisodeTo, EpisodeTitle: e.EpisodeTitle,
	}, nil
}

// trailingYear is a year in brackets at the end of a title, as in "Film (2019)".
var trailingYear = regexp.MustCompile(`\s+\((19|20)\d{2}\)$`)

func displayTitle(title string) string {
	title = strings.Join(strings.Fields(strings.TrimSpace(title)), " ")
	if m := trailingYear.FindString(title); m != "" {
		title = strings.TrimSpace(strings.TrimSuffix(title, m))
	}
	if title == "" || strings.ContainsAny(title, `/\:`) || strings.Contains(title, "..") {
		return ""
	}
	return title
}

// saveIdentity moves the video to the file name for rel and stores the catalog
// row. info nil keeps the plot and poster the video already has. keepName
// leaves the file as it is named, and only the catalog row changes.
func (l *Library) saveIdentity(ctx context.Context, virtual string, rel release, info *MovieInfo, keepName bool) (string, error) {
	l.mu.Lock()
	e, ok := l.entries[virtual]
	if !ok || e.full == "" || e.Status != Ready {
		l.mu.Unlock()
		return "", fs.ErrNotExist
	}
	full, original := e.full, e.original
	rec := e.record(e.Path)
	rec.Title, rec.Year, rec.EpisodeTitle = rel.Title, rel.Year, rel.EpisodeTitle
	l.mu.Unlock()

	ext := filepath.Ext(full)
	if ext == "" {
		ext = ".mp4"
	}
	dest := filepath.Join(filepath.Dir(full), l.nameFor(full, rel)+ext)
	if keepName {
		dest = full
	}
	if err := l.relocateVideo(full, dest); err != nil {
		return "", err
	}
	// The file the video arrived as keeps the same name as the MP4.
	if original != "" && dest != full {
		renamed := keptName(dest, original)
		if err := moveFile(original, renamed); err != nil {
			slog.Warn("📚 could not rename the original of the video", "path", original, "err", err)
		} else {
			original = renamed
		}
	}
	next := l.virtualOf(dest)
	if info != nil {
		rec.take(*info)
		if info.EpisodeTitle != "" && rel.Season > 0 && !ownTitle(rel, info.EpisodeTitle) {
			rec.EpisodeTitle = info.EpisodeTitle
		}
		if rel.Season == 0 && info.Poster != "" {
			art := l.posterFor(dest)
			if err := downloadPoster(ctx, info.Poster, art); err != nil {
				slog.Warn("🎨 could not download the poster", "title", rel.Title, "err", err)
			} else {
				rec.Poster = l.virtualOf(art)
			}
		}
		if rel.Season > 0 {
			l.storeSeriesArt(ctx, dest, rel, info, false)
			if art := l.posterFor(dest); fileExists(art) {
				rec.Poster = l.virtualOf(art)
			}
		}
	} else if moved := l.posterFor(dest); dest != full {
		if st, err := os.Stat(moved); err == nil && !st.IsDir() {
			rec.Poster = l.virtualOf(moved)
		}
	}
	rec.Path = next
	rec.Title = rel.Title
	rec.Year = rel.Year
	// A poster that is gone, as one kept for what the video was taken for
	// before, gives way to the one there is now.
	if _, err := l.Poster(rec.Poster); err != nil {
		rec.Poster = l.posterVirtual(dest)
	}

	l.mu.Lock()
	current, still := l.entries[virtual]
	if !still {
		current = e
	}
	delete(l.entries, virtual)
	current.Path = next
	current.full = dest
	current.setOriginal(original)
	current.Name = filepath.Base(dest)
	current.applyRelease(rel)
	current.describe(rec)
	current.Poster = rec.Poster
	l.entries[next] = current
	delete(l.tried, "meta:"+virtual)
	delete(l.tried, "meta:"+next)
	l.mu.Unlock()

	l.moved(virtual, next)
	if l.Catalog != nil {
		if next != virtual {
			_ = l.Catalog.Relocate(ctx, virtual, next)
			_ = l.Catalog.Delete(ctx, virtual)
		}
		if err := l.Catalog.Save(ctx, rec); err != nil {
			return next, err
		}
	}
	slog.Info("🎬 video renamed", "path", next, "title", rel.Title, "year", rel.Year)
	return next, nil
}

// moved says that a video goes by another path now.
func (l *Library) moved(from, to string) {
	if from == to {
		return
	}
	l.movePick(from, to)
	if l.Moved != nil {
		l.Moved(from, to)
	}
}

func (l *Library) relocateVideo(src, dst string) error {
	if src == dst {
		return nil
	}
	if _, err := os.Stat(dst); err == nil {
		return fmt.Errorf("a video named %s already exists", filepath.Base(dst))
	}
	if err := moveFile(src, dst); err != nil {
		return err
	}
	oldPoster := l.posterFor(src)
	if st, err := os.Stat(oldPoster); err == nil && !st.IsDir() {
		if err := moveFile(oldPoster, l.posterFor(dst)); err != nil {
			slog.Warn("🎨 could not move the poster", "path", oldPoster, "err", err)
		}
	}
	return nil
}

// removeLibraryFolder deletes the folder a video was deleted from, and the
// folders above it, for as long as nothing is left in them but leftovers. A
// folder that holds anything else, or that a download is still filling,
// stays, and so does every folder above it. The shelf itself always stays,
// and so does every folder in the owner's own folders.
func (l *Library) removeLibraryFolder(dir string) {
	if l.inFolders(dir) {
		return
	}
	root := filepath.Clean(l.shelfOf(dir))
	if root == "." {
		root = filepath.Clean(l.Shelf)
	}
	if root == "" || root == "." {
		root = filepath.Clean(l.Root)
	}
	for {
		dir = filepath.Clean(dir)
		if dir == root || !strings.HasPrefix(dir, root+string(os.PathSeparator)) {
			return
		}
		if !onlyLeftovers(dir) || l.downloadingInto(dir) {
			return
		}
		if err := os.RemoveAll(dir); err != nil {
			slog.Warn("🗑️ could not remove the video folder", "dir", dir, "err", err)
			return
		}
		slog.Info("🗑️ removed video folder", "dir", dir)
		dir = filepath.Dir(dir)
	}
}

// QueueAudio hides a ready video from the library and puts an audio remux
// on the conversion queue. The catalog row stays. When the remux finishes,
// the same video returns to the library with the chosen track first.
func (l *Library) QueueAudio(ctx context.Context, virtual string, audio int) error {
	virtual = strings.TrimSpace(virtual)
	if audio <= 0 {
		return errors.New("that audio track is already first")
	}
	l.mu.Lock()
	e, ok := l.entries[virtual]
	if !ok || e.Status != Ready || e.full == "" {
		l.mu.Unlock()
		return errors.New("video is not in the library")
	}
	full := e.full
	l.mu.Unlock()
	p, err := probeFile(ctx, full)
	if err != nil {
		return err
	}
	if p.Video == nil || audio >= len(p.Audios) {
		return errors.New("that audio track is not in the video")
	}
	label := trackLabel("audio", audio, p.Audios[audio])
	l.mu.Lock()
	defer l.mu.Unlock()
	e, ok = l.entries[virtual]
	if !ok || e.Status != Ready {
		return errors.New("video is not in the library")
	}
	e.audioPick = audio
	e.probe = p
	e.Duration = p.Duration
	e.Status, e.Progress, e.Error = Queued, 0, ""
	e.Changes = []string{"Audio to " + label}
	if e.Order == 0 {
		e.Order = l.highestOrder() + 1
	}
	slog.Info("🎬 audio switch queued", "path", virtual, "track", label)
	l.poke()
	return nil
}

// switchQueuedAudio remuxes the chosen audio to the front of the same file.
// Posters and catalog data are left where they are.
func (l *Library) switchQueuedAudio(ctx context.Context, e *entry) {
	if l.wasRemoved(e) {
		return
	}
	var err error
	tmp := e.part
	if e.proc != nil && tmp != "" {
		err = l.encode(ctx, e, tmp, nil)
	} else {
		var p probe
		p, err = probeFile(ctx, e.full)
		if err == nil && (p.Video == nil || e.audioPick >= len(p.Audios)) {
			err = errors.New("that audio track is not in the video")
		}
		if err == nil {
			l.mu.Lock()
			e.probe = p
			e.Duration = p.Duration
			l.mu.Unlock()
			tmp = filepath.Join(filepath.Dir(e.full), "."+filepath.Base(e.full)+".audio.part")
			l.mu.Lock()
			e.part = tmp
			l.mu.Unlock()
			slog.Info("🎬 audio switch", "path", e.Path, "changes", strings.Join(e.Changes, ", "))
			err = l.encode(ctx, e, tmp, audioOrderArgs(e.full, tmp, p, e.audioPick))
			if err == nil {
				err = playableAudioCopy(ctx, tmp, p.Duration)
			}
		}
	}
	if errors.Is(err, errSuspended) {
		l.mu.Lock()
		e.Status = Paused
		e.held = false
		if tmp != "" {
			e.part = tmp
		}
		l.mu.Unlock()
		slog.Info("🎬 audio switch paused for a higher priority", "path", e.Path)
		return
	}
	var info fs.FileInfo
	if err == nil {
		info, err = replaceInPlace(tmp, e.full)
	}
	if err != nil && tmp != "" && !errors.Is(err, errSuspended) {
		_ = os.Remove(tmp)
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	if e.part == tmp {
		e.part = ""
	}
	switch {
	case err == nil:
		e.stamp = stampOf(info)
		e.Size = info.Size()
		e.Status, e.Progress, e.Changes, e.audioPick = Ready, 1, nil, 0
		e.Error = ""
		slog.Info("🎬 audio switch finished", "path", e.Path, "took", time.Since(e.started).Round(time.Second).String())
	case ctx.Err() != nil:
		e.Status, e.Progress = Queued, 0
		slog.Info("🎬 audio switch stopped", "path", e.Path, "reason", "server stopping")
	default:
		e.Status, e.Error = Failed, err.Error()
		slog.Warn("🎬 audio switch failed", "path", e.Path, "err", err)
	}
}

func playableAudioCopy(ctx context.Context, path string, want float64) error {
	p, err := probeFile(ctx, path)
	if err != nil {
		return fmt.Errorf("converted file is unreadable: %w", err)
	}
	if err := browserAudioFile(p); err != nil {
		return err
	}
	if want > 0 && math.Abs(p.Duration-want) > math.Max(2, want*0.01) {
		return fmt.Errorf("converted file is %.0fs long but the original is %.0fs", p.Duration, want)
	}
	return nil
}

func replaceInPlace(tmp, dest string) (fs.FileInfo, error) {
	bak := dest + ".bak"
	_ = os.Remove(bak)
	if err := os.Rename(dest, bak); err != nil {
		return nil, err
	}
	if err := os.Rename(tmp, dest); err != nil {
		_ = os.Rename(bak, dest)
		return nil, err
	}
	if err := os.Remove(bak); err != nil {
		slog.Warn("🎬 could not remove the previous audio file", "path", bak, "err", err)
	}
	return os.Stat(dest)
}

// Retry queues a failed video again.
func (l *Library) Retry(virtual string) bool {
	l.mu.Lock()
	e, ok := l.entries[virtual]
	if ok && e.Status == Failed {
		e.Status, e.Error, e.Progress = Queued, "", 0
		if e.Order == 0 {
			e.Order = l.highestOrder() + 1
		}
	}
	l.mu.Unlock()
	if ok {
		slog.Info("🎬 video retry queued", "path", virtual)
		l.poke()
	}
	return ok
}

// Prioritize moves a conversion earlier ("up"), later ("down"), or to the
// front of the queue ("top"). Moving another video ahead of the one being
// encoded pauses that encode. It continues from the same place when it is
// first in line again.
func (l *Library) Prioritize(virtual, direction string) bool {
	virtual = strings.TrimSpace(virtual)
	if direction != "up" && direction != "down" && direction != "top" {
		return false
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	line := l.priorityLineLocked()
	l.numberQueue(line)
	idx := -1
	for i, e := range line {
		if e.Path == virtual {
			idx = i
			break
		}
	}
	if idx < 0 {
		return false
	}
	if direction == "top" {
		if idx > 0 {
			moveToFront(line, idx)
		}
	} else {
		swap := idx - 1
		if direction == "down" {
			swap = idx + 1
		}
		if swap < 0 || swap >= len(line) {
			return true
		}
		line[idx].Order, line[swap].Order = line[swap].Order, line[idx].Order
	}
	// A file still copying can move ahead in line, but it cannot start until
	// the copy finishes, so only a ready video yields the running encode.
	l.yieldIfBehindLocked(l.lineLocked())
	slog.Info("🎬 conversion order changed", "path", virtual, "direction", direction)
	l.poke()
	return true
}

// MoveBefore puts one video in the conversion queue right ahead of another,
// or last when before is empty. It is what dragging a row to a new place
// does. It reports false when either video is not in the queue.
func (l *Library) MoveBefore(virtual, before string) bool {
	virtual, before = strings.TrimSpace(virtual), strings.TrimSpace(before)
	if virtual == "" || virtual == before {
		return false
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	line := l.priorityLineLocked()
	l.numberQueue(line)
	sort.Slice(line, func(i, j int) bool { return line[i].Order < line[j].Order })
	from, to := -1, len(line)
	for i, e := range line {
		if e.Path == virtual {
			from = i
		}
		if before != "" && e.Path == before {
			to = i
		}
	}
	if from < 0 || (before != "" && to == len(line)) {
		return false
	}
	// The same order numbers, handed out again in the new sequence.
	orders := make([]int, len(line))
	for i, e := range line {
		orders[i] = e.Order
	}
	moved := line[from]
	rest := append(append([]*entry{}, line[:from]...), line[from+1:]...)
	if to > from {
		to--
	}
	next := append(append(append([]*entry{}, rest[:to]...), moved), rest[to:]...)
	for i, e := range next {
		e.Order = orders[i]
	}
	l.yieldIfBehindLocked(l.lineLocked())
	slog.Info("🎬 conversion order changed", "path", virtual, "before", before)
	l.poke()
	return true
}

// moveToFront gives one queue entry a smaller order than everything ahead of it.
func moveToFront(line []*entry, idx int) {
	if idx <= 0 || idx >= len(line) {
		return
	}
	e := line[idx]
	front := line[0].Order
	if front < 1 {
		front = 1
	}
	previous := e.Order
	for _, other := range line {
		if other != e && other.Order <= previous {
			other.Order++
		}
	}
	e.Order = front
}

// lineLocked is the conversion queue: the encode in progress, paused encodes
// that still have their process, and videos waiting to start.
func (l *Library) lineLocked() []*entry {
	return l.collectLineLocked(false)
}

// priorityLineLocked is the same queue plus files still copying or downloading.
// Their order is kept for when they become ready to convert.
func (l *Library) priorityLineLocked() []*entry {
	return l.collectLineLocked(true)
}

func copyingItem(full, virtual string, size int64, current *entry) Item {
	order := 0
	if current != nil {
		order = current.Order
	}
	return Item{Path: virtual, Name: filepath.Base(full), Status: Copying, Size: size, Order: order}
}

func (l *Library) collectLineLocked(includeCopying bool) []*entry {
	line := make([]*entry, 0)
	for _, e := range l.entries {
		switch e.Status {
		case Queued, Converting, Paused:
			line = append(line, e)
		case Copying:
			if includeCopying {
				line = append(line, e)
			}
		}
	}
	sort.Slice(line, func(i, j int) bool {
		return before(line[i], line[j])
	})
	return line
}

// yieldIfBehindLocked pauses the running encode when a different video is now
// first. The stopped process keeps the bytes it has already written.
func (l *Library) yieldIfBehindLocked(line []*entry) {
	if len(line) == 0 {
		return
	}
	var runner *entry
	for _, e := range line {
		if e.waiting && e.proc != nil {
			runner = e
			break
		}
	}
	if runner == nil || line[0] == runner {
		return
	}
	runner.held = false
	if runner.yield == nil {
		return
	}
	select {
	case runner.yield <- struct{}{}:
	default:
	}
}

// numberQueue gives every queued video a unique order when some still share
// the default, so a later move swaps two real positions.
func (l *Library) numberQueue(queued []*entry) {
	seen := map[int]bool{}
	for _, e := range queued {
		if e.Order > 0 && !seen[e.Order] {
			seen[e.Order] = true
			continue
		}
		e.Order = 0
	}
	next := l.highestOrder()
	for _, e := range queued {
		if e.Order > 0 {
			continue
		}
		next++
		e.Order = next
	}
}

func (l *Library) highestOrder() int {
	max := 0
	for _, e := range l.entries {
		if e.Order > max {
			max = e.Order
		}
	}
	return max
}

func before(a, b *entry) bool {
	ao, bo := a.Order, b.Order
	if ao == 0 {
		ao = 1 << 30
	}
	if bo == 0 {
		bo = 1 << 30
	}
	if ao != bo {
		return ao < bo
	}
	return strings.ToLower(a.Path) < strings.ToLower(b.Path)
}

// Pause freezes the encode that is running. The partial file stays where it is.
func (l *Library) Pause(virtual string) bool {
	return l.signal(virtual, true)
}

// Resume continues an encode that was paused.
func (l *Library) Resume(virtual string) bool {
	return l.signal(virtual, false)
}

func (l *Library) signal(virtual string, pause bool) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	e, ok := l.entries[virtual]
	if !ok || e.proc == nil {
		return false
	}
	if pause {
		if e.Status != Converting {
			return false
		}
		e.limit.Hold()
		if err := e.proc.Signal(syscall.SIGSTOP); err != nil {
			e.limit.Release()
			slog.Warn("🎬 could not pause conversion", "path", virtual, "err", err)
			return false
		}
		e.Status = Paused
		e.held = true
		slog.Info("🎬 video convert paused", "path", virtual, "progress", e.Progress)
		return true
	}
	if e.Status != Paused {
		return false
	}
	e.held = false
	if e.waiting {
		if err := e.proc.Signal(syscall.SIGCONT); err != nil {
			slog.Warn("🎬 could not resume conversion", "path", virtual, "err", err)
			return false
		}
		e.limit.Release()
		e.Status = Converting
		slog.Info("🎬 video convert resumed", "path", virtual, "progress", e.Progress)
		return true
	}
	// The encode was set aside for another video. Bring it back to the front
	// and continue the same process, with the progress it already reached.
	line := l.lineLocked()
	if len(line) > 0 {
		front := line[0].Order
		if front < 1 {
			front = 1
		}
		for _, other := range line {
			if other != e && other.Order <= e.Order {
				other.Order++
			}
		}
		e.Order = front
		sort.Slice(line, func(i, j int) bool {
			return before(line[i], line[j])
		})
		l.yieldIfBehindLocked(line)
	}
	slog.Info("🎬 video convert resumed", "path", virtual, "progress", e.Progress)
	l.poke()
	return true
}

func (l *Library) poke() {
	select {
	case l.wake <- struct{}{}:
	default:
	}
}

// Run scans the library, converts what is queued, and rescans every 30 seconds
// so new files show up without a restart, or every 10 while a file is still
// copying. It returns when ctx is done.
func (l *Library) Run(ctx context.Context) {
	l.mu.Lock()
	l.life = ctx
	l.mu.Unlock()
	for {
		l.scan(ctx)
		for ctx.Err() == nil {
			e := l.next()
			if e == nil {
				break
			}
			l.convert(ctx, e)
		}
		// What was just filed or converted changes which videos are waiting.
		l.saveNotes()
		behind := true
		for range lookupsInARow {
			if !l.catalogOne(ctx) {
				behind = false
				break
			}
		}
		// What was just found may be a show's name, which is all its
		// episodes' then.
		l.nameShows()
		l.saveNextPoster(ctx)
		l.fixOnePoster(ctx)
		l.saveOneSeasonArt(ctx)
		// Small copies for the lists, a few at a pass until all are made.
		if l.makeThumbs(ctx) {
			behind = true
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(l.rescanWait(behind)):
		case <-l.wake:
		}
	}
}

// rescanWait is how long the library waits for the next pass: 30 seconds,
// 10 while a file is copying, and catchUpWait while more videos are waiting
// to be looked up than one pass looks up, as when a drive full of them was
// added.
func (l *Library) rescanWait(behind bool) time.Duration {
	wait := l.Rescan
	if wait <= 0 {
		wait = 30 * time.Second
	}
	if behind && wait > catchUpWait {
		wait = catchUpWait
	}
	if l.copying() && wait > 10*time.Second {
		wait = 10 * time.Second
	}
	return wait
}

func (l *Library) copying() bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	for _, e := range l.entries {
		if e.Status == Copying {
			return true
		}
	}
	return false
}

// sweepParts removes encode and thumbnail temps left behind when the process
// was killed. The partial file of a running or paused encode is kept, so a
// scan can look for new downloads without throwing that encode away.
func (l *Library) sweepParts(root string) {
	if root == "" {
		return
	}
	l.mu.Lock()
	keep := map[string]bool{}
	for _, e := range l.entries {
		if e.part != "" {
			keep[e.part] = true
		}
	}
	l.mu.Unlock()
	_ = filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
		if err != nil || d == nil || d.IsDir() {
			return nil
		}
		if keep[path] {
			return nil
		}
		name := d.Name()
		if strings.HasPrefix(name, ".") && (strings.HasSuffix(name, ".mp4.part") || strings.HasSuffix(name, ".part.jpg")) || carry.Leftover(path) {
			if err := os.Remove(path); err == nil {
				slog.Info("🧹 removed unfinished file", "file", path)
			}
		}
		return nil
	})
}

func (l *Library) scan(ctx context.Context) {
	type found struct {
		full, virtual, stamp string
		size                 int64
		mod                  time.Time
	}
	l.scanning.Lock()
	defer l.scanning.Unlock()
	var files []found
	var leftovers []string
	l.refreshPlaces()
	for _, root := range l.roots() {
		l.sweepParts(root)
	}
	for _, shelf := range l.shelves() {
		l.sweepParts(shelf)
	}
	// A name already found in another download folder keeps that file.
	taken := map[string]bool{}
	walk := func(root string) error {
		return filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
			if err != nil {
				if path == root {
					return err
				}
				return nil
			}
			name := d.Name()
			if path != root && (strings.HasPrefix(name, ".") || d.IsDir() && isPartialDir(name)) {
				if d.IsDir() {
					return filepath.SkipDir
				}
				return nil
			}
			if d.IsDir() || isSample(name) {
				return nil
			}
			if !extensions[strings.ToLower(filepath.Ext(path))] {
				if _, ok := videoStem(name); ok {
					leftovers = append(leftovers, path)
				}
				return nil
			}
			info, err := d.Info()
			if err != nil {
				return nil
			}
			virtual := l.virtualOf(path)
			if taken[virtual] {
				return nil
			}
			taken[virtual] = true
			files = append(files, found{
				full:    path,
				virtual: virtual,
				stamp:   stampOf(info),
				size:    info.Size(),
				mod:     info.ModTime(),
			})
			return nil
		})
	}
	if err := walk(l.Root); err != nil {
		slog.Warn("🎬 video scan failed", "root", l.Root, "err", err)
		return
	}
	for _, root := range l.currentPlaces().Roots {
		if err := walk(root); err != nil {
			slog.Warn("🎬 could not read a download folder on a drive", "root", root, "err", err)
		}
	}
	// A video that came or went can change what the ones beside it are: a
	// second episode makes a folder its show's.
	there := fnv.New64a()
	for _, f := range files {
		there.Write([]byte(f.full))
		there.Write([]byte{0})
	}
	if sum := there.Sum64(); sum != l.rootFiles {
		l.rootFiles = sum
		l.reader.forget()
	}
	if missing := !HasFFmpeg(); missing != l.noFFmpeg {
		l.noFFmpeg = missing
		if missing {
			slog.Warn("🎬 ffmpeg is not installed; only MP4 videos that already play in a browser are listed")
		} else {
			slog.Info("🎬 ffmpeg found; videos will be converted")
		}
	}

	held, holdErr := l.downloadHold(ctx)
	if holdErr != nil {
		slog.Warn("🎬 could not check unfinished downloads", "err", oneLine(holdErr))
	}
	for _, full := range leftovers {
		dest := strings.TrimSuffix(full, ".!qB")
		if l.blocked(held, holdErr, full) || l.blocked(held, holdErr, dest) || !looksLikeVideo(full) {
			continue
		}
		if _, err := os.Stat(dest); err == nil {
			continue
		}
		if err := os.Rename(full, dest); err != nil {
			slog.Warn("📥 could not finish the download name", "path", full, "err", err)
			continue
		}
		info, err := os.Stat(dest)
		if err != nil {
			continue
		}
		slog.Info("📥 download finished", "path", l.virtualOf(dest), "size", info.Size())
		files = append(files, found{
			full: dest, virtual: l.virtualOf(dest), stamp: stampOf(info),
			size: info.Size(), mod: info.ModTime(),
		})
	}

	// Your own folders are listed first. Nothing in them is asked about, so
	// thousands of videos there are in the list at once, and do not wait
	// for the new ones in the download folders to be looked at.
	l.lookInFolders(ctx, held, holdErr)
	originals := l.findPairs()

	seen := make(map[string]bool, len(files))
	for _, f := range files {
		if ctx.Err() != nil {
			return
		}
		seen[f.virtual] = true
		l.mu.Lock()
		old, ok := l.entries[f.virtual]
		// An encode in progress, including one that is paused, keeps its
		// process and partial file. An audio switch stays queued too, so a
		// scan does not put that video back in the library early.
		live := ok && (old.proc != nil || old.Status == Converting || old.Status == Paused || old.audioPick > 0)
		l.mu.Unlock()
		if live {
			continue
		}
		// The file a video arrived as, kept beside its MP4, is that video's
		// other form. Taken for a new video, it waited to settle, was
		// listed, and was taken out again by applyPairs, over and over.
		if originals.kept[f.full] && asOriginal(old) {
			continue
		}
		// A paused download stops changing size, so the settle timer alone
		// would treat a partial file as ready. Hold it until the download
		// client says it is finished.
		// A video already in the library is not taken out of it because
		// the download client could not be asked.
		known := holdErr != nil && ok && old.Status == Ready && old.stamp == f.stamp
		if (!l.onShelf(f.full) || l.stays(f.full)) && !known && l.blocked(held, holdErr, f.full) {
			if !ok || old.Status != Copying {
				slog.Info("📥 video still downloading", "path", f.virtual, "size", f.size)
			}
			l.mu.Lock()
			l.entries[f.virtual] = &entry{
				Item:  copyingItem(f.full, f.virtual, f.size, l.entries[f.virtual]),
				full:  f.full,
				stamp: f.stamp,
				since: time.Now(),

				downloading: true,
			}
			l.mu.Unlock()
			continue
		}
		if ok && old.stamp == f.stamp && old.Status != Copying {
			continue
		}
		// A file a download held until now is finished on the download
		// client's word, which is better than watching it for a while.
		released := ok && old.downloading

		// A file still being copied or downloaded keeps changing size or
		// modified time. Wait until it has been still for Settle. Files that
		// are already here when the server starts only need an old mtime.
		since := time.Now()
		switch {
		case ok && old.stamp == f.stamp:
			since = old.since
		case !l.scanned:
			since = time.Time{}
		}
		if !released && (time.Since(f.mod) < l.Settle || time.Since(since) < l.Settle) {
			if !ok || old.Status != Copying {
				slog.Info("📥 video still copying; waiting for it to finish", "path", f.virtual, "size", f.size)
			}
			l.mu.Lock()
			l.entries[f.virtual] = &entry{
				Item:  copyingItem(f.full, f.virtual, f.size, l.entries[f.virtual]),
				full:  f.full,
				stamp: f.stamp,
				since: since,
			}
			l.mu.Unlock()
			continue
		}
		switch {
		case released:
			slog.Info("📥 video download finished", "path", f.virtual, "size", f.size)
		case ok && old.Status == Copying:
			slog.Info("📥 video copy finished", "path", f.virtual, "size", f.size)
		}

		e := l.check(ctx, f.full, f.virtual, f.stamp)
		e.Size, e.since = f.size, since
		switch {
		case e.Status == Queued && e.moveOnly && e.Convert:
			slog.Info("📚 video goes into the library as it is", "path", e.Path, "a browser needs", strings.Join(e.Changes, ", "))
		case e.Status == Queued && !e.moveOnly:
			slog.Info("🎬 video needs converting", "path", e.Path, "changes", strings.Join(e.Changes, ", "))
		case e.Status == Failed:
			slog.Warn("🎬 video check failed", "path", e.Path, "err", e.Error)
		}
		l.mu.Lock()
		current := l.entries[f.virtual]
		if e.Status == Queued && e.Order == 0 {
			if current != nil && current.Order > 0 {
				e.Order = current.Order
			} else {
				e.Order = l.highestOrder() + 1
			}
		}
		wasCopying := current != nil && current.Status == Copying
		l.entries[f.virtual] = e
		if wasCopying && e.Status == Queued {
			l.yieldIfBehindLocked(l.lineLocked())
		}
		l.mu.Unlock()
	}

	l.mu.Lock()
	keep := map[string]bool{}
	counts := map[string]int{}
	for virtual, e := range l.entries {
		// seen only walked the download folder. A video already moved into the
		// library still has to stay listed, and so does one in the owner's
		// own folders, which lookInFolders keeps.
		if !seen[virtual] && !l.libraryFile(e.full) && !l.inFolders(e.full) {
			slog.Info("🎬 video removed", "path", virtual)
			delete(l.entries, virtual)
			continue
		}
		counts[e.Status]++
		if e.legacy != "" {
			keep[filepath.Base(e.legacy)] = true
		}
	}
	l.mu.Unlock()
	if summary := fmt.Sprint(len(seen), counts); summary != l.summary {
		l.summary = summary
		slog.Info("🎬 video library", "root", l.Root, "videos", len(seen),
			"ready", counts[Ready], "copying", counts[Copying], "queued", counts[Queued],
			"converting", counts[Converting], "failed", counts[Failed])
	}
	l.scanned = true
	walked := make(map[string]bool, len(files))
	for _, f := range files {
		walked[f.full] = true
	}
	l.keepProbes(walked)
	l.scanShelf(originals)
	l.saveNotes()
	l.applyCatalog(ctx)
	l.nameShows()
	// An unmounted or empty library would otherwise throw away old conversions.
	if len(files) > 0 {
		l.prune(keep)
	}
	l.pruneTracks()
}

// applyCatalog fills season and episode data that the file name no longer shows.
func (l *Library) applyCatalog(ctx context.Context) {
	if l.Catalog == nil {
		return
	}
	rows, err := l.Catalog.Load(ctx)
	if err != nil {
		slog.Warn("🗄️ could not read the movie catalog", "err", err)
		return
	}
	if len(rows) == 0 {
		return
	}
	// What each video is read as, with the lock let go: a folder may have
	// to be looked through for it.
	l.mu.Lock()
	fulls := make(map[string]string, len(rows))
	for path := range rows {
		if e, ok := l.entries[path]; ok && e.full != "" {
			fulls[path] = e.full
		}
	}
	l.mu.Unlock()
	read := make(map[string]release, len(fulls))
	for path, full := range fulls {
		read[path] = l.releaseOf(full)
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	for path, rec := range rows {
		e, ok := l.entries[path]
		if !ok {
			continue
		}
		// A row that is out of date says nothing of its video, which goes
		// by what it is read as until repairParsedRelease has put the row
		// right.
		if now, ok := read[path]; ok && e.full == fulls[path] && staleRow(rec, now) {
			e.applyRelease(now)
			continue
		}
		// A special goes by the name its file gives it, and has no plot or
		// rating of its own: The Movie Database counts specials otherwise.
		// So does an episode whose file says it is another one than the row
		// has under its number.
		now, known := read[path]
		special := rec.Season == Specials || e.Season == Specials
		if special || known && now.Season > 0 && ownTitle(now, rec.EpisodeTitle) {
			if special && e.EpisodeTitle == "" {
				e.EpisodeTitle = rec.EpisodeTitle
			}
			if !special {
				e.EpisodeTitle = now.EpisodeTitle
			}
			rec.EpisodeTitle, rec.IMDbID, rec.Rating, rec.Plot, rec.Runtime = "", "", "", "", ""
			e.IMDbID, e.Rating, e.Plot, e.Runtime = "", "", "", ""
		}
		if rec.Title != "" {
			e.Title = rec.Title
		}
		if rec.Year > 0 {
			e.Year = rec.Year
		}
		if rec.Season > 0 {
			e.Season, e.Episode, e.EpisodeTo = rec.Season, rec.Episode, rec.EpisodeTo
		}
		if rec.EpisodeTitle != "" {
			e.EpisodeTitle = rec.EpisodeTitle
		}
		if rec.IMDbID != "" {
			e.IMDbID = rec.IMDbID
		}
		if rec.Rating != "" {
			e.Rating = rec.Rating
		}
		if rec.Plot != "" {
			e.Plot = rec.Plot
		}
		if rec.Genre != "" {
			e.Genre = rec.Genre
		}
		if rec.Runtime != "" {
			e.Runtime = rec.Runtime
		}
		e.show, e.lookedUp = rec.Show, rec.LookedUp
		if rec.Poster != "" && (e.Poster == "" || sharedPoster(e.Poster) && !sharedPoster(rec.Poster)) {
			e.Poster = rec.Poster
		}
	}
}

// staleRow reports a row that is out of date for a video that is read as an
// episode or a special now: one saved for a film, or for an episode without
// a number, as "S03E00" was before it was read as a special, or one for
// another show or another kind of season that nothing but an earlier reading
// stands behind.
func staleRow(rec Record, now release) bool {
	if now.Season <= 0 || now.Episode <= 0 && now.Season != Specials {
		// Read as a film, or not at all: the row is all there is to go by.
		return false
	}
	if rec.Season == 0 || rec.Episode == 0 && rec.Season != Specials {
		return true
	}
	// An episode with a number is no special, and the other way round, as
	// a creditless ending that was numbered like the episode it is from.
	if (rec.Season == Specials) != (now.Season == Specials) {
		return true
	}
	// A row that The Movie Database knew stands. One that only says what an
	// earlier version read, as "ATHF" for Aqua Teen Hunger Force, gives way
	// to what is read now.
	if rec.IMDbID != "" || rec.Show.IMDbID != "" {
		return false
	}
	return tmdb.Plain(rec.Title) != tmdb.Plain(now.Title)
}

// nameShows gives the episodes of one show one name. They are read from
// files that spell it in their own ways, as "Key.and.Peele", "Key.And.Peele"
// and "Key & Peele", in folders that may be far apart, and found at The Movie
// Database one after another, which may call the show something else again:
// "Euphoria" for what the files call "Euphoria US". The episodes that the
// files call the same, and those that are called the same, are one show. It
// goes by the name that was found there, or else by the one most of its
// episodes have, and one written with capitals and small letters before one
// in only either.
func (l *Library) nameShows() {
	type spellings struct{ found, all map[string]int }
	l.mu.Lock()
	defer l.mu.Unlock()
	// Once by what the files call the show, and then by what it is called.
	for _, byFile := range []bool{true, false} {
		keys := map[*entry]string{}
		shows := map[string]*spellings{}
		for _, e := range l.entries {
			if e.Season <= 0 || e.Title == "" {
				continue
			}
			key := tmdb.Plain(e.Title)
			if byFile && e.full != "" {
				if now := l.releaseOf(e.full); now.Season > 0 && now.Title != "" {
					key = tmdb.Plain(now.Title)
				}
			}
			if shows[key] == nil {
				shows[key] = &spellings{found: map[string]int{}, all: map[string]int{}}
			}
			keys[e] = key
			shows[key].all[e.Title]++
			if e.show.IMDbID != "" || e.IMDbID != "" {
				shows[key].found[e.Title]++
			}
		}
		for e, key := range keys {
			show := shows[key]
			if len(show.all) < 2 {
				continue
			}
			name := commonest(show.found)
			if name == "" {
				name = commonest(show.all)
			}
			e.Title = name
		}
	}
}

// commonest is the spelling most often used, and one written with capitals
// and small letters before one in only either.
func commonest(spelled map[string]int) string {
	name := ""
	for one, n := range spelled {
		best, cased := spelled[name], mixedCase(one)
		switch {
		case name == "", cased && !mixedCase(name):
			name = one
		case cased != mixedCase(name):
		case n > best, n == best && one < name:
			name = one
		}
	}
	return name
}

// catchUpWait is the wait between passes while videos are waiting to be
// looked up. The Movie Database asks for no more than about 50 questions a
// second, and a pass asks a few dozen at most.
const catchUpWait = 5 * time.Second

// catalogOne looks up one ready video that is not in Postgres yet and saves
// the result. One video at a time keeps a slow lookup from holding up
// conversion. It answers whether there may be more to do.
func (l *Library) catalogOne(ctx context.Context) bool {
	if l.Catalog == nil || ctx.Err() != nil {
		return false
	}
	rows, err := l.Catalog.Load(ctx)
	if err != nil {
		slog.Warn("🗄️ could not read the movie catalog", "err", err)
		return false
	}
	if l.repairParsedRelease(ctx, rows) {
		return true
	}
	if l.Find == nil {
		return false
	}
	l.mu.Lock()
	var pick *entry
	for _, e := range l.entries {
		if e.Status != Ready || l.wasTried("look:"+e.Path) {
			continue
		}
		if _, ok := rows[e.Path]; ok {
			continue
		}
		if e.Title == "" && l.releaseOf(e.full).Title == "" {
			continue
		}
		pick = e
		break
	}
	l.mu.Unlock()
	if pick == nil {
		return l.fillOneRating(ctx, rows)
	}
	l.markTried("look:" + pick.Path)
	rel := l.identify(ctx, pick)
	if pick.info.Title == "" && pick.IMDbID == "" {
		return true
	}
	l.joinShow(pick, pick.show.IMDbID, &rel)
	l.remember(ctx, pick)
	return true
}

// repairParsedRelease renames one ready video whose file is an episode but
// whose catalog row was saved as a movie. One file per pass, same as catalogOne.
// One in the owner's own folders keeps its name, as it was read as the
// episode it is by that name. Only the row changes, and the poster of the
// film it was taken for goes.
func (l *Library) repairParsedRelease(ctx context.Context, rows map[string]Record) bool {
	l.mu.Lock()
	var pick *entry
	film := false
	for _, e := range l.entries {
		if e.Status != Ready || e.full == "" || l.wasTried("name:"+e.Path) {
			continue
		}
		row, ok := rows[e.Path]
		if !ok || !staleRow(row, l.releaseOf(e.full)) {
			continue
		}
		pick, film = e, row.Season == 0
		break
	}
	l.mu.Unlock()
	if pick == nil {
		return false
	}
	l.markTried("name:" + pick.Path)
	// What was found for the film it was taken for is no part of it.
	l.mu.Lock()
	pick.applyRelease(l.releaseOf(pick.full))
	pick.IMDbID, pick.Rating, pick.Plot, pick.Genre, pick.Runtime = "", "", "", "", ""
	pick.info, pick.show = MovieInfo{}, ShowInfo{}
	l.mu.Unlock()
	rel := l.identify(ctx, pick)
	var info *MovieInfo
	if pick.info.Title != "" || pick.info.IMDbID != "" {
		info = &pick.info
	}
	// The poster of the film it was taken for goes. The file keeps its
	// name: it is read as what it is by that name, and a download may still
	// be shared under it.
	if film {
		_ = os.Remove(l.posterFor(pick.full))
	}
	if _, err := l.saveIdentity(ctx, pick.Path, rel, info, true); err != nil {
		slog.Warn("🎬 could not correct the episode name", "path", pick.Path, "err", err)
	}
	return true
}

// fillOneRating looks up one ready video the catalog already has: one whose
// plot, rating or IMDb page is missing, a film without a poster, or one that
// was last asked about long ago. It answers whether there was one.
func (l *Library) fillOneRating(ctx context.Context, rows map[string]Record) bool {
	if l.Find == nil || len(rows) == 0 {
		return false
	}
	// Whether a video is due is known from its row. Whether a film has a
	// poster means looking at a file, which waits until the lock is let go.
	type film struct {
		e   *entry
		row Record
		art string
	}
	var films []film
	now := time.Now()
	l.mu.Lock()
	var pick *entry
	var rec Record
	for _, e := range l.entries {
		row, ok := rows[e.Path]
		if !ok || e.Status != Ready || e.Title == "" || l.wasTried("meta:"+e.Path) {
			continue
		}
		if row.due(now) {
			pick, rec = e, row
			break
		}
		if e.Season == 0 {
			films = append(films, film{e, row, l.posterFor(e.full)})
		}
	}
	l.mu.Unlock()
	if pick == nil {
		for _, f := range films {
			if st, err := os.Stat(f.art); err != nil || st.Size() == 0 || wideImage(f.art) {
				pick, rec = f.e, f.row
				break
			}
		}
	}
	if pick == nil {
		return false
	}
	l.markTried("meta:" + pick.Path)
	title, year := cleanTitle(pick.Title)
	if title == "" {
		title = pick.Title
	}
	if pick.Year > 0 {
		year = pick.Year
	}
	season, episode := 0, 0
	if pick.Season > 0 {
		season = pick.Season
		if pick.Episode > 0 && (pick.EpisodeTo == 0 || pick.EpisodeTo == pick.Episode) {
			episode = pick.Episode
		}
	}
	var info MovieInfo
	ok := false
	if season == 0 && rec.IMDbID != "" && l.FindNumber != nil {
		info, ok = l.FindNumber(ctx, rec.IMDbID)
	}
	if !ok {
		info, ok = l.Find(ctx, title, year, season, episode)
	}
	if !ok {
		return true
	}
	// A video that only was due again keeps its name: somebody may have
	// given it that name here.
	if rec.missing() {
		if info.Title != "" {
			rel := release{Title: info.Title, Season: pick.Season}
			l.joinShow(pick, info.Show.IMDbID, &rel)
			rec.Title = rel.Title
		}
		if info.Year > 0 {
			rec.Year = info.Year
		}
		if info.EpisodeTitle != "" && pick.Season > 0 {
			rec.EpisodeTitle = info.EpisodeTitle
		}
	}
	rec.take(info)
	poster := ""
	if art := l.posterFor(pick.full); pick.Season == 0 && info.Poster != "" && (!fileExists(art) || wideImage(art)) {
		if err := downloadPoster(ctx, info.Poster, art); err != nil {
			slog.Warn("🎨 could not download the poster", "title", title, "err", err)
		} else {
			poster = l.virtualOf(art)
			rec.Poster = poster
			slog.Info("🎨 poster saved", "path", poster)
		}
	}
	if err := l.Catalog.Save(ctx, rec); err != nil {
		return true
	}
	l.mu.Lock()
	if current, ok := l.entries[pick.Path]; ok {
		current.Title, current.Year, current.EpisodeTitle = rec.Title, rec.Year, rec.EpisodeTitle
		current.describe(rec)
		if poster != "" {
			current.Poster = poster
		}
	}
	l.mu.Unlock()
	return true
}

// fixOnePoster gives each episode its own frame when several videos are showing
// the same picture, and saves one series poster for the show. Frame grabs are
// local. The series art is one lookup per pass.
func (l *Library) fixOnePoster(ctx context.Context) {
	if ctx.Err() != nil {
		return
	}
	l.mu.Lock()
	type snap struct {
		path, full, title string
		year, season      int
		// which is the same for the copies of one video, whose pictures
		// are the same and are meant to be.
		which string
	}
	var videos []snap
	for _, e := range l.entries {
		if e.Status != Ready || e.full == "" {
			continue
		}
		which, _ := l.which(e)
		if which == "" {
			which = e.Path
		}
		videos = append(videos, snap{e.Path, e.full, e.Title, e.Year, e.Season, which})
	}
	l.mu.Unlock()
	// shared is how many videos have a picture, the copies of one video
	// counted once.
	shared := map[string]int{}
	seen := map[string]bool{}
	folderArt := map[string]bool{}
	for _, shelf := range l.shelves() {
		for sum := range posterHashes(shelf) {
			folderArt[sum] = true
		}
	}
	sums := map[string]string{}
	for _, video := range videos {
		sum := hashFile(l.posterFor(video.full))
		sums[video.path] = sum
		if sum != "" && !seen[sum+"\x00"+video.which] {
			seen[sum+"\x00"+video.which] = true
			shared[sum]++
		}
	}
	for _, video := range videos {
		if video.season <= 0 {
			continue
		}
		sum := sums[video.path]
		dest := l.posterFor(video.full)
		cover := ""
		if video.season > 0 {
			cover = l.showCoverPath(video.title)
		}
		// A unique file can still be the series poster: that art is often served
		// from a different address, so the bytes do not match the cover.
		if sum != "" && shared[sum] < 2 && !folderArt[sum] && !samePicture(dest, cover) {
			continue
		}
		l.mu.Lock()
		tried := l.wasTried(video.path)
		l.mu.Unlock()
		if tried {
			continue
		}
		// Once is enough for a while, whatever came of it: two episodes
		// that start with the same black frame would be captured again at
		// every pass, and keep the library from everything else.
		l.markTried(video.path)
		if err := captureFrame(ctx, video.full, dest, cover); err != nil {
			slog.Warn("🎨 could not capture a thumbnail", "path", video.path, "err", err)
			continue
		}
		virtual := l.virtualOf(dest)
		l.mu.Lock()
		if current, exists := l.entries[video.path]; exists {
			current.Poster = virtual
		}
		l.mu.Unlock()
		slog.Info("🎨 poster saved", "path", virtual)
	}
	if l.Find == nil {
		return
	}
	// The cover is the same for every episode of a show, so a show whose
	// cover is its own is settled by the first of them.
	settled := map[string]bool{}
	for _, video := range videos {
		if video.season <= 0 || video.title == "" || settled[video.title] {
			continue
		}
		cover := l.showCoverPath(video.title)
		if cover == "" {
			settled[video.title] = true
			continue
		}
		sum := hashFile(cover)
		// A cover that matches an episode image is that episode's picture, not the series art.
		if sum != "" && shared[sum] == 0 && !folderArt[sum] {
			settled[video.title] = true
			continue
		}
		key := "show:" + strings.ToLower(video.title)
		l.mu.Lock()
		tried := l.wasTried(key)
		l.mu.Unlock()
		if tried {
			continue
		}
		info, ok := l.Find(ctx, video.title, video.year, video.season, 0)
		poster := info.ShowPoster
		if poster == "" {
			poster = info.Poster
		}
		if !ok || poster == "" {
			l.markTried(key)
			continue
		}
		if err := downloadPoster(ctx, poster, cover); err != nil {
			slog.Warn("🎨 could not download the show poster", "title", video.title, "err", err)
			continue
		}
		l.markTried(key)
		slog.Info("🎨 poster saved", "path", l.showPosterVirtual(video.title))
	}
}

// scanShelf lists videos already saved in the organized library.
func (l *Library) scanShelf(originals shelfPairs) {
	if l.Shelf == "" || l.Shelf == l.Root {
		return
	}
	var notes map[string]note
	if l.OnDemand {
		notes = l.loadNotes()
	}
	l.applyPairs(originals)
	for _, shelf := range l.shelves() {
		l.scanOneShelf(shelf, notes, originals)
	}
}

// scanOneShelf lists the videos on one shelf. A name already listed from
// another shelf keeps that video.
func (l *Library) scanOneShelf(shelf string, notes map[string]note, originals shelfPairs) {
	_ = filepath.WalkDir(shelf, func(path string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() || !isVideo(d.Name()) {
			return nil
		}
		// The file a video arrived as, kept beside its MP4, is that video's
		// other form and not a video of its own.
		if originals.kept[path] {
			return nil
		}
		info, err := d.Info()
		if err != nil {
			return nil
		}
		virtual := l.virtualOf(path)
		rel := l.releaseOf(path)
		l.mu.Lock()
		if _, ok := l.entries[virtual]; !ok {
			e := &entry{
				Item: Item{
					Path: virtual, Name: d.Name(), Status: Ready, Size: info.Size(),
					Poster: l.posterVirtual(path),
				},
				full: path, stamp: stampOf(info), since: info.ModTime(),
			}
			e.applyRelease(rel)
			if l.OnDemand {
				e.Convert, e.Changes = noted(notes, virtual, path, e.stamp)
			}
			e.setOriginal(originals.of[path])
			l.entries[virtual] = e
		}
		l.mu.Unlock()
		return nil
	})
}

// check probes one file and decides whether it is ready or needs converting.
func (l *Library) check(ctx context.Context, full, virtual, stamp string) *entry {
	e := &entry{
		Item:  Item{Path: virtual, Name: filepath.Base(full)},
		full:  full,
		stamp: stamp,
	}
	if !HasFFmpeg() {
		if isMP4(full) {
			e.Status = Ready
		} else {
			e.Status, e.Error = Failed, "ffmpeg is not installed on the server"
		}
		return e
	}
	p, err := l.probeKept(ctx, full, stamp)
	if err != nil {
		e.Status, e.Error = Failed, err.Error()
		return e
	}
	e.probe = p
	e.Duration = p.Duration
	if p.Video == nil {
		e.Status, e.Error = Failed, "no video stream"
		return e
	}
	pl := planFor(p)
	rel := l.releaseOf(full)
	e.applyRelease(rel)
	if pl.ready && l.onShelf(full) {
		e.Status = Ready
		e.Poster = l.posterVirtual(full)
		return e
	}
	// With OnDemand a video a browser cannot play is kept as it arrived. It
	// still goes into the library under its readable name.
	asIs := l.OnDemand && !pl.ready
	if asIs {
		e.Convert, e.Changes = true, pl.changes
	}
	if (pl.ready || asIs) && !l.onShelf(full) && l.Shelf != "" && l.Shelf != l.Root {
		e.moveOnly = true
		e.Status = Queued
		e.target = l.destinationAs(full, rel, e.libraryExt())
		if occupied(e.target, full) {
			e.moveOnly = false
			e.Status = Failed
			e.Error = filepath.Base(e.target) + " already exists in this folder; remove one of them to add this file"
		}
		return e
	}
	if pl.ready {
		e.Status = Ready
		return e
	}
	if asIs {
		e.Status = Ready
		e.Poster = l.posterVirtual(full)
		return e
	}
	e.Changes = pl.changes
	e.target = l.destination(full, rel)
	if occupied(e.target, full) {
		e.Status = Failed
		e.Error = filepath.Base(e.target) + " already exists in this folder; remove one of them to convert this file"
		return e
	}
	// Old conversions kept only the first audio track, so they are reused only
	// when the original has nothing else worth keeping.
	if l.Cache != "" && len(p.Audios) <= 1 && len(keptSubs(p)) == 0 && len(keptPics(p)) == 0 {
		legacy := filepath.Join(l.Cache, cacheName(virtual, stamp))
		if _, err := os.Stat(legacy); err == nil {
			e.legacy = legacy
		}
	}
	e.Status = Queued
	return e
}

func (l *Library) next() *entry {
	l.mu.Lock()
	defer l.mu.Unlock()
	line := l.lineLocked()
	l.numberQueue(line)
	if len(line) == 0 || line[0].held {
		return nil
	}
	pick := line[0]
	switch pick.Status {
	case Converting:
		return nil
	case Paused:
		if pick.proc == nil {
			return nil
		}
		// Same ffmpeg process, same partial file, same progress.
		pick.Status = Converting
		return pick
	case Queued:
		pick.started = time.Now()
		return pick
	default:
		return nil
	}
}

func (l *Library) convert(ctx context.Context, e *entry) {
	if e.audioPick > 0 {
		l.switchQueuedAudio(ctx, e)
		return
	}
	if l.wasRemoved(e) {
		return
	}
	if (!l.onShelf(e.full) || l.stays(e.full)) && l.stillDownloading(ctx, e.full) {
		l.mu.Lock()
		e.Status, e.Progress = Copying, 0
		e.since = time.Now()
		l.mu.Unlock()
		slog.Info("📥 video is still downloading; conversion is waiting", "path", e.Path)
		return
	}
	if l.sourceChanged(e, "before converting") {
		return
	}
	var err error
	tmp := e.legacy
	reused := false
	if tmp != "" {
		if err := verify(ctx, tmp, e.Duration); err != nil {
			slog.Warn("♻️ earlier conversion is unusable; converting again", "path", e.Path, "err", err)
			_ = os.Remove(tmp)
			tmp = ""
		} else {
			reused = true
			slog.Info("♻️ reusing earlier conversion", "path", e.Path, "file", tmp)
		}
		e.legacy = ""
	}
	if e.proc == nil && !e.asked {
		rel := l.identify(ctx, e)
		l.joinShow(e, e.show.IMDbID, &rel)
		if l.wasRemoved(e) {
			return
		}
		e.target = l.destinationAs(e.full, rel, e.libraryExt())
	}
	if e.moveOnly {
		slog.Info("📚 moving video into the library", "path", e.Path, "to", e.target)
		if mkErr := os.MkdirAll(filepath.Dir(e.target), 0o755); mkErr != nil {
			err = mkErr
		} else if err = moveFile(e.full, e.target); err == nil {
			l.removeDownload(e.full)
		}
	} else if e.proc != nil && e.part != "" {
		tmp = e.part
		slog.Info("🎬 video convert resumed", "path", e.Path, "progress", e.Progress)
		err = l.transcodeChecked(ctx, e, tmp)
	} else if tmp == "" {
		if mkErr := os.MkdirAll(filepath.Dir(e.target), 0o755); mkErr != nil {
			err = mkErr
		} else {
			tmp = filepath.Join(filepath.Dir(e.target), "."+filepath.Base(e.target)+".part")
			l.mu.Lock()
			e.part = tmp
			l.mu.Unlock()
			slog.Info("🎬 video convert", "path", e.Path, "to", e.target, "changes", strings.Join(e.Changes, ", "))
			err = l.transcodeChecked(ctx, e, tmp)
		}
	}
	if errors.Is(err, errSuspended) {
		l.mu.Lock()
		e.Status = Paused
		e.held = false
		if tmp != "" {
			e.part = tmp
		}
		progress := e.Progress
		l.mu.Unlock()
		slog.Info("🎬 video convert paused for a higher priority", "path", e.Path, "progress", progress)
		return
	}
	// A paused download can resume while ffmpeg reads it. That copy is incomplete.
	// A plain move has already taken the file, so there is nothing to recheck.
	if err == nil && !e.moveOnly && l.sourceChanged(e, "while converting") {
		_ = os.Remove(tmp)
		return
	}
	var info fs.FileInfo
	keptOriginal := ""
	if err == nil && !e.moveOnly {
		info, keptOriginal, err = l.publish(e, tmp)
	} else if err == nil {
		info, err = os.Stat(e.target)
	}
	if err != nil && tmp != "" && !reused && !errors.Is(err, errSuspended) {
		_ = os.Remove(tmp)
		l.mu.Lock()
		if e.part == tmp {
			e.part = ""
		}
		l.mu.Unlock()
	}
	if l.wasRemoved(e) {
		if tmp != "" {
			_ = os.Remove(tmp)
		}
		return
	}
	// A library video that was converted where it stands has a new name:
	// the place it was watched to and its catalog row follow it there.
	moved := err == nil && e.asked && l.virtualOf(e.target) != e.Path
	if moved {
		l.moved(e.Path, l.virtualOf(e.target))
	}
	if moved && l.Catalog != nil {
		if err := l.Catalog.Relocate(ctx, e.Path, l.virtualOf(e.target)); err != nil {
			slog.Warn("🗄️ could not move the watch position", "path", e.Path, "err", err)
		}
	}
	if err == nil {
		l.remember(ctx, e)
	}
	if moved && l.Catalog != nil {
		if err := l.Catalog.Delete(ctx, e.Path); err != nil {
			slog.Warn("🗄️ could not remove the old catalog row", "path", e.Path, "err", err)
		}
	}

	l.mu.Lock()
	defer l.mu.Unlock()
	switch {
	case err == nil:
		from := e.Path
		kept := e.moveOnly && e.Convert
		delete(l.entries, e.Path)
		e.full, e.stamp, e.target = e.target, stampOf(info), ""
		e.Path, e.Name, e.Size = l.virtualOf(e.full), info.Name(), info.Size()
		e.Status, e.Progress, e.Error = Ready, 1, ""
		e.moveOnly, e.asked = false, false
		if e.keep {
			e.setOriginal(keptOriginal)
			e.keep = false
		}
		if kept {
			// Still as it arrived. A browser has to ask for the rest.
			e.Progress = 0
			slog.Info("📚 video is in the library as it arrived", "from", from, "to", e.Path)
		} else {
			e.Convert, e.Changes = false, nil
			slog.Info("🎬 video converted", "from", from, "to", e.Path, "took", time.Since(e.started).Round(time.Second).String())
		}
		l.entries[e.Path] = e
	case ctx.Err() != nil:
		e.Status, e.Progress = Queued, 0
		slog.Info("🎬 video convert stopped", "path", e.Path, "reason", "server stopping")
	case e.asked:
		// The video is still in the library as it was, and still plays on
		// a TV. Only the conversion that was asked for did not work.
		e.Status, e.Progress, e.Error = Ready, 0, err.Error()
		e.asked, e.target = false, ""
		slog.Warn("🎬 video convert failed; it stays as it arrived", "path", e.Path, "err", err)
	default:
		e.Status, e.Error = Failed, err.Error()
		slog.Warn("🎬 video convert failed", "path", e.Path, "err", err)
	}
}

// publish moves a checked conversion into the library. The file it was made
// from is deleted, or, when the conversion was asked to keep it, stays
// beside the MP4. That kept file is the second value returned.
func (l *Library) publish(e *entry, tmp string) (fs.FileInfo, string, error) {
	original := e.full
	if err := os.MkdirAll(filepath.Dir(e.target), 0o755); err != nil {
		return nil, "", fmt.Errorf("could not create the library folder: %w", err)
	}
	kept := ""
	if e.keep {
		kept = original
		// An MP4 converted under its own name makes room for the new one.
		if samePath(original, e.target) {
			kept = keptName(e.target, original)
			if err := os.Rename(original, kept); err != nil {
				return nil, "", fmt.Errorf("could not keep the original: %w", err)
			}
		}
	}
	if err := moveFile(tmp, e.target); err != nil {
		return nil, "", fmt.Errorf("could not move the converted file into place: %w", err)
	}
	info, err := os.Stat(e.target)
	if err != nil {
		return nil, "", err
	}
	if kept != "" {
		return info, kept, nil
	}
	// A video converted under its own name has already been replaced by the
	// move. Removing "the original" then would remove the conversion.
	if old, err := os.Stat(original); err != nil || !os.SameFile(old, info) {
		l.removeDownload(original)
	}
	return info, "", nil
}

// destination is the library path for a converted video. Folders are kept
// and cleaned; the file gets a readable name.
func (l *Library) destination(full string, rel release) string {
	return l.destinationAs(full, rel, ".mp4")
}

// libraryExt is the kind of file this video is in the library: MP4 once it
// is converted, and its own kind while it is kept as it arrived.
func (e *entry) libraryExt() string {
	if ext := strings.ToLower(filepath.Ext(e.full)); e.Convert && ext != "" {
		return ext
	}
	return ".mp4"
}

// destinationAs is destination for a file of another kind, such as ".mkv".
func (l *Library) destinationAs(full string, rel release, ext string) string {
	// A video that stays where it arrived keeps its folder and its name.
	if l.stays(full) {
		return filepath.Join(filepath.Dir(full), strings.TrimSuffix(filepath.Base(full), filepath.Ext(full))+ext)
	}
	// A new video goes to the chosen shelf. One already on a shelf, being
	// converted or renamed, stays on the shelf it is on.
	base := l.Root
	parentRoot := l.rootOf(full)
	if l.Shelf != "" {
		base = l.target()
	}
	if shelf := l.shelfOf(full); shelf != "" {
		base, parentRoot = shelf, shelf
	}
	parent, err := filepath.Rel(parentRoot, filepath.Dir(full))
	relDir := ""
	if err == nil && parent != "." {
		var parts []string
		for _, component := range strings.Split(filepath.ToSlash(parent), "/") {
			if component == "" || component == "." {
				continue
			}
			parts = append(parts, folderName(component))
		}
		relDir = filepath.Join(parts...)
	}
	return filepath.Join(base, relDir, libraryName(rel)+ext)
}

// releaseOf is what the video at full is: a film, or an episode or a special
// of a show. It is read from the video's name and folders and from the show
// whose folder it is in, inside the folders the library has.
func (l *Library) releaseOf(full string) release {
	return l.reader.release(full)
}

// libraryFolders is every folder the library has videos in: its own, those
// on drives, and the owner's.
func (l *Library) libraryFolders() []string {
	places := l.currentPlaces()
	out := []string{l.Root, l.Shelf}
	out = append(out, places.Roots...)
	out = append(out, places.Shelves...)
	return append(out, places.Folders...)
}

// identify asks about a video and copies the result onto it. The returned
// release is what the saved file is named from. A series lookup keeps the
// show title; a single episode also gets its episode title.
func (l *Library) identify(ctx context.Context, e *entry) release {
	rel := l.releaseOf(e.full)
	if e.Season > 0 {
		rel.Season, rel.Episode, rel.EpisodeTo = e.Season, e.Episode, e.EpisodeTo
	}
	if rel.EpisodeTitle == "" {
		rel.EpisodeTitle = e.EpisodeTitle
	}
	if rel.Title == "" {
		rel.Title = e.Title
	}
	// A special is looked up as its show: The Movie Database numbers specials
	// its own way, so its special of the same number is often another one.
	season, episode := rel.Season, 0
	if rel.Season > 0 && rel.Season != Specials && rel.Episode > 0 && (rel.EpisodeTo == 0 || rel.EpisodeTo == rel.Episode) {
		episode = rel.Episode
	}
	if l.Find != nil && rel.Title != "" {
		if info, ok := l.Find(ctx, rel.Title, rel.Year, season, episode); ok {
			e.info = info
			if info.Title != "" {
				rel.Title = info.Title
			}
			if info.Year > 0 {
				rel.Year = info.Year
			}
			// A special keeps the name its file gives it, as The Movie
			// Database may count specials otherwise.
			if ownTitle(rel, info.EpisodeTitle) {
				// What was found for its number is about another episode.
				info.EpisodeTitle, info.IMDbID, info.Rating, info.Plot, info.Runtime = "", "", "", "", ""
				if info.Poster != info.ShowPoster {
					info.Poster = ""
				}
				e.info = info
			}
			if info.EpisodeTitle != "" && season > 0 {
				rel.EpisodeTitle = info.EpisodeTitle
			}
			e.IMDbID, e.Rating, e.Plot, e.Genre, e.Runtime = info.IMDbID, info.Rating, info.Plot, info.Genre, info.Runtime
			e.show, e.lookedUp = info.Show, time.Now()
			slog.Info("🎨 found the movie", "title", info.Title, "year", info.Year, "imdb", info.IMDbID)
		}
	}
	e.applyRelease(rel)
	return rel
}

func (item *Item) applyRelease(rel release) {
	item.Title = rel.Title
	item.Year = rel.Year
	item.Season = rel.Season
	item.Episode = rel.Episode
	item.EpisodeTo = rel.EpisodeTo
	item.EpisodeTitle = rel.EpisodeTitle
}

func (l *Library) remember(ctx context.Context, e *entry) {
	file := e.target
	if file == "" {
		file = e.full
	}
	if e.Season > 0 {
		l.ensureSeasonArt(ctx, e.Title, e.Year, []int{e.Season})
	}
	if e.Season > 0 && e.info.ShowPoster != "" {
		if cover := l.showCoverPath(e.Title); cover != "" && l.coverMissing(cover) {
			if err := downloadPoster(ctx, e.info.ShowPoster, cover); err != nil {
				slog.Warn("🎨 could not download the show poster", "title", e.Title, "err", err)
			} else {
				e.ShowPoster = l.virtualOf(cover)
				slog.Info("🎨 poster saved", "path", e.ShowPoster)
			}
		}
	}
	poster := l.posterFor(file)
	avoid := ""
	if e.Season > 0 {
		avoid = l.showCoverPath(e.Title)
	}
	saved := false
	if e.Season > 0 && captureFrame(ctx, file, poster, avoid) == nil {
		e.Poster = l.virtualOf(poster)
		saved = true
		slog.Info("🎨 poster saved", "path", e.Poster)
	}
	if !saved && e.info.Poster != "" && (e.Season == 0 || e.info.Poster != e.info.ShowPoster) {
		if err := downloadPoster(ctx, e.info.Poster, poster); err != nil {
			slog.Warn("🎨 could not download the poster", "title", e.Title, "err", err)
		} else if samePicture(poster, avoid) {
			_ = os.Remove(poster)
		} else {
			e.Poster = l.virtualOf(poster)
			saved = true
			slog.Info("🎨 poster saved", "path", e.Poster)
		}
	}
	if !saved {
		e.Poster = l.posterVirtual(file)
	}
	if l.Catalog == nil {
		return
	}
	if err := l.Catalog.Save(ctx, e.record(l.virtualOf(file))); err != nil {
		slog.Warn("🗄️ movie was saved on disk but not in the catalog", "path", file, "err", err)
	}
}

// removeDownload deletes the source file, then any download folder that is
// left with nothing but leftovers. The library root is never removed, and
// neither is a folder a download is still filling: one episode of a season
// can be in the library while the next has not started.
func (l *Library) removeDownload(original string) {
	if _, err := os.Stat(original); err == nil {
		if err := os.Remove(original); err != nil {
			slog.Warn("🗑️ could not remove the original", "path", original, "err", err)
			return
		}
		slog.Info("🗑️ removed original", "path", original)
	}
	if l.Shelf == "" || samePath(l.Shelf, l.Root) {
		return
	}
	dir := filepath.Dir(original)
	root := filepath.Clean(l.rootOf(original))
	for {
		dir = filepath.Clean(dir)
		if dir == root || !strings.HasPrefix(dir, root+string(os.PathSeparator)) {
			return
		}
		if !onlyLeftovers(dir) || l.downloadingInto(dir) {
			return
		}
		if err := os.RemoveAll(dir); err != nil {
			slog.Warn("🗑️ could not remove the download folder", "dir", dir, "err", err)
			return
		}
		slog.Info("🗑️ removed download folder", "dir", dir)
		dir = filepath.Dir(dir)
	}
}

// isVideo reports whether a file with this name is a video. A hidden one is
// not: on a drive that was in a Mac, every "Film.mp4" has a "._Film.mp4" beside
// it that only holds what the Mac noted about it.
func isVideo(name string) bool {
	return extensions[strings.ToLower(filepath.Ext(name))] && !strings.HasPrefix(name, ".")
}

func samePath(a, b string) bool {
	return filepath.Clean(a) == filepath.Clean(b)
}

func occupied(target, self string) bool {
	other, err := os.Stat(target)
	if err != nil {
		return false
	}
	mine, err := os.Stat(self)
	return err != nil || !os.SameFile(mine, other)
}

// Poster is the cover image saved beside a library video.
func (l *Library) Poster(virtual string) (string, error) {
	full, _, err := l.posterFile(virtual)
	return full, err
}

// posterFile finds a picture on the shelves by the path the dashboard
// asks for it with.
func (l *Library) posterFile(virtual string) (string, fs.FileInfo, error) {
	if l.Shelf == "" || !strings.HasSuffix(strings.ToLower(virtual), ".jpg") {
		return "", nil, fs.ErrNotExist
	}
	// One for a video in the owner's folders goes by its real path.
	if real := filepath.Clean(filepath.FromSlash(virtual)); l.inFolders(real) || inside(l.artDir(), real) {
		if info, err := os.Stat(real); err == nil && !info.IsDir() {
			return real, info, nil
		}
		return "", nil, fs.ErrNotExist
	}
	rel := strings.TrimPrefix(virtual, strings.TrimRight(l.Virtual, "/")+"/")
	for _, shelf := range l.shelves() {
		full := filepath.Join(shelf, filepath.FromSlash(rel))
		if !inside(shelf, full) {
			continue
		}
		if info, err := os.Stat(full); err == nil {
			return full, info, nil
		}
	}
	return "", nil, fs.ErrNotExist
}

// coverArt is a show or season cover for the list, or nothing when the
// file is not there. A cover is always on the first shelf, so the file
// looked at here is the one the dashboard is then served. empty says
// whether a file with nothing in it still counts.
func (l *Library) coverArt(path string, empty bool) art {
	if path == "" {
		return art{}
	}
	info, err := os.Stat(path)
	if err != nil || info.IsDir() || (!empty && info.Size() == 0) {
		return art{}
	}
	return art{virtual: l.virtualOf(path), stamp: info.ModTime().UnixMilli()}
}

// posterVirtual is the picture shown for a video: the one beside it under its
// name, or for a video in one of the owner's folders the one kept for it on
// the device, or the folder's poster when the video has the folder to itself.
func (l *Library) posterVirtual(video string) string {
	beside := posterBeside(video)
	if st, err := os.Stat(beside); err == nil && !st.IsDir() {
		return l.virtualOf(beside)
	}
	if kept := l.posterFor(video); kept != beside && fileExists(kept) {
		return l.virtualOf(kept)
	}
	if l.sharesFolder(video) {
		return ""
	}
	for _, name := range []string{"poster.jpg", "folder.jpg", "cover.jpg"} {
		poster := filepath.Join(filepath.Dir(video), name)
		if st, err := os.Stat(poster); err == nil && !st.IsDir() {
			return l.virtualOf(poster)
		}
	}
	return ""
}

func posterBeside(video string) string {
	return strings.TrimSuffix(video, filepath.Ext(video)) + ".jpg"
}

func (l *Library) showCoverPath(title string) string {
	if l.Shelf == "" {
		return ""
	}
	name := coverFileName(title)
	if name == "" {
		return ""
	}
	return filepath.Join(l.Shelf, ".covers", name)
}

func (l *Library) seasonCoverPath(title string, season int) string {
	show := l.showCoverPath(title)
	if show == "" || season <= 0 {
		return ""
	}
	ext := filepath.Ext(show)
	if season == Specials {
		return strings.TrimSuffix(show, ext) + " Specials" + ext
	}
	return strings.TrimSuffix(show, ext) + fmt.Sprintf(" S%02d%s", season, ext)
}

// serviceReady fills in names and pictures for videos that are already
// playable. An encode holds the main loop, so this also runs on that timer.
func (l *Library) serviceReady(ctx context.Context) {
	if ctx.Err() != nil {
		return
	}
	l.catalogOne(ctx)
	l.saveNextPoster(ctx)
}

// saveNextPoster stores one missing series, season, or episode picture.
// Frame grabs wait until nothing is encoding; a download does not.
func (l *Library) saveNextPoster(ctx context.Context) {
	if ctx.Err() != nil || l.Find == nil || l.Shelf == "" {
		return
	}
	if l.saveOneShowPoster(ctx) {
		return
	}
	l.saveOneSeasonArt(ctx)
	l.saveOneEpisodePoster(ctx)
}

func (l *Library) saveOneShowPoster(ctx context.Context) bool {
	l.mu.Lock()
	var pick *entry
	// Every episode of a show has the same cover, so each show is looked
	// at once.
	looked := map[string]bool{}
	for _, e := range l.entries {
		if e.Status != Ready || e.Season <= 0 || e.Title == "" || looked[e.Title] {
			continue
		}
		looked[e.Title] = true
		key := "show:" + strings.ToLower(e.Title)
		if l.wasTried(key) || !l.coverMissing(l.showCoverPath(e.Title)) {
			continue
		}
		pick = e
		break
	}
	l.mu.Unlock()
	if pick == nil {
		return false
	}
	key := "show:" + strings.ToLower(pick.Title)
	info, ok := l.Find(ctx, pick.Title, pick.Year, pick.Season, 0)
	poster := info.ShowPoster
	if poster == "" {
		poster = info.Poster
	}
	cover := l.showCoverPath(pick.Title)
	if !ok || poster == "" || cover == "" {
		l.markTried(key)
		return true
	}
	if err := downloadPoster(ctx, poster, cover); err != nil {
		slog.Warn("🎨 could not download the show poster", "title", pick.Title, "err", err)
		return true
	}
	l.markTried(key)
	slog.Info("🎨 poster saved", "path", l.showPosterVirtual(pick.Title))
	return true
}

func (l *Library) saveOneEpisodePoster(ctx context.Context) {
	type episode struct {
		e   *entry
		art string
	}
	var episodes []episode
	l.mu.Lock()
	for _, e := range l.entries {
		if e.Status != Ready || e.Season <= 0 || e.Episode <= 0 || e.Title == "" || e.full == "" {
			continue
		}
		if !l.wasTried("eposter:" + e.Path) {
			episodes = append(episodes, episode{e, l.posterFor(e.full)})
		}
	}
	l.mu.Unlock()
	// The files are looked at with the lock let go, so the list the
	// dashboard asks for does not wait on the disk.
	var pick *entry
	for _, ep := range episodes {
		if l.coverMissing(ep.art) {
			pick = ep.e
			break
		}
	}
	if pick == nil {
		return
	}
	key := "eposter:" + pick.Path
	info, ok := l.Find(ctx, pick.Title, pick.Year, pick.Season, pick.Episode)
	if !ok || info.Poster == "" {
		l.markTried(key)
		return
	}
	art := l.posterFor(pick.full)
	if err := downloadPoster(ctx, info.Poster, art); err != nil {
		slog.Warn("🎨 could not download the poster", "title", pick.Title, "err", err)
		return
	}
	virtual := l.virtualOf(art)
	l.mu.Lock()
	if current, exists := l.entries[pick.Path]; exists {
		current.Poster = virtual
	}
	l.mu.Unlock()
	l.markTried(key)
	slog.Info("🎨 poster saved", "path", virtual)
}

// storeSeriesArt saves the show, season, and episode pictures for one video.
// force replaces pictures that are already there.
func (l *Library) storeSeriesArt(ctx context.Context, video string, rel release, info *MovieInfo, force bool) {
	if rel.Season <= 0 || info == nil || l.Shelf == "" {
		return
	}
	if info.ShowPoster != "" {
		if cover := l.showCoverPath(rel.Title); cover != "" && (force || l.coverMissing(cover)) {
			if err := downloadPoster(ctx, info.ShowPoster, cover); err != nil {
				slog.Warn("🎨 could not download the show poster", "title", rel.Title, "err", err)
			} else {
				slog.Info("🎨 poster saved", "path", l.showPosterVirtual(rel.Title))
			}
		}
	}
	if force {
		l.clearArtTried(rel.Title)
	}
	l.ensureSeasonArt(ctx, rel.Title, rel.Year, []int{rel.Season})
	if info.Poster == "" {
		return
	}
	art := l.posterFor(video)
	if !force && !l.coverMissing(art) {
		return
	}
	if err := downloadPoster(ctx, info.Poster, art); err != nil {
		slog.Warn("🎨 could not download the poster", "title", rel.Title, "err", err)
	} else {
		slog.Info("🎨 poster saved", "path", l.virtualOf(art))
	}
}

func (l *Library) coverMissing(path string) bool {
	if path == "" {
		return false
	}
	info, err := os.Stat(path)
	return err != nil || info.Size() == 0
}

func (l *Library) wasRemoved(e *entry) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	return e.removed
}

func fileExists(path string) bool {
	info, err := os.Stat(path)
	return err == nil && info.Size() > 0
}

// saveOneSeasonArt downloads one show's season posters. A season with no
// picture of its own is left empty so the library can use the show poster.
func (l *Library) saveOneSeasonArt(ctx context.Context) {
	if ctx.Err() != nil || l.Shelf == "" {
		return
	}
	l.mu.Lock()
	seasons, years := map[string][]int{}, map[string]int{}
	var title string
	for _, e := range l.entries {
		if e.Status != Ready || e.Season <= 0 || e.Title == "" {
			continue
		}
		years[e.Title] = max(years[e.Title], e.Year)
		// One entry for each season, not one for each episode in it.
		if !slices.Contains(seasons[e.Title], e.Season) {
			seasons[e.Title] = append(seasons[e.Title], e.Season)
		}
	}
	for name, list := range seasons {
		if need := l.seasonsWithoutArt(name, list); len(need) > 0 && !l.wasTried(seasonsKey(name, need)) {
			title = name
			break
		}
	}
	l.mu.Unlock()
	if title == "" {
		return
	}
	l.ensureSeasonArt(ctx, title, years[title], seasons[title])
}

// ensureSeasonArt saves the posters of a show's seasons that have none: those
// given, and every other season of it the library has, as they all come with
// one question. A show is asked about again for the same seasons after
// tryAgainAfter, and at once when another season of it turns up.
func (l *Library) ensureSeasonArt(ctx context.Context, title string, year int, seasons []int) {
	title = strings.TrimSpace(title)
	if title == "" || l.Shelf == "" || l.Seasons == nil {
		return
	}
	l.mu.Lock()
	for _, e := range l.entries {
		if e.Status == Ready && e.Season > 0 && e.Title == title {
			seasons = append(seasons, e.Season)
		}
	}
	l.mu.Unlock()
	need := l.seasonsWithoutArt(title, seasons)
	if len(need) == 0 {
		return
	}
	key := seasonsKey(title, need)
	l.mu.Lock()
	tried := l.wasTried(key)
	l.mu.Unlock()
	if tried {
		return
	}
	images, ok := l.Seasons(ctx, title, year)
	if !ok {
		return
	}
	l.markTried(key)
	for _, season := range need {
		picture := images[season]
		if picture == "" {
			continue
		}
		path := l.seasonCoverPath(title, season)
		if err := downloadPoster(ctx, picture, path); err != nil {
			slog.Warn("🎨 could not download the season poster", "title", title, "season", season, "err", err)
			continue
		}
		slog.Info("🎨 season poster saved", "title", title, "season", season)
	}
}

// seasonsWithoutArt is those of the seasons given that have no poster yet,
// each once, in order.
func (l *Library) seasonsWithoutArt(title string, seasons []int) []int {
	var need []int
	for _, season := range seasons {
		if season <= 0 || slices.Contains(need, season) {
			continue
		}
		if info, err := os.Stat(l.seasonCoverPath(title, season)); err == nil && info.Size() > 0 {
			continue
		}
		need = append(need, season)
	}
	slices.Sort(need)
	return need
}

// seasonsKey is how a question about a show's season posters is remembered:
// by the show and the seasons that had none.
func seasonsKey(title string, need []int) string {
	numbers := make([]string, len(need))
	for i, season := range need {
		numbers[i] = strconv.Itoa(season)
	}
	return "seasons:" + strings.ToLower(title) + ":" + strings.Join(numbers, ",")
}

func (l *Library) showPosterVirtual(title string) string {
	path := l.showCoverPath(title)
	if path == "" {
		return ""
	}
	info, err := os.Stat(path)
	if err != nil || info.IsDir() {
		return ""
	}
	return l.virtualOf(path)
}

func (l *Library) imageStamp(virtual string) int64 {
	_, info, err := l.posterFile(virtual)
	if err != nil {
		return 0
	}
	// The browser keeps a picture for as long as this number stays the same.
	// Milliseconds, so a picture replaced right after it was saved still
	// gets a new one.
	return info.ModTime().UnixMilli()
}

func coverFileName(title string) string {
	title = strings.TrimSpace(title)
	if title == "" {
		return ""
	}
	var b strings.Builder
	for _, r := range title {
		if r < 32 || r == '/' || r == '\\' || r == ':' {
			b.WriteByte('-')
			continue
		}
		b.WriteRune(r)
	}
	name := strings.Trim(b.String(), " .-")
	if name == "" {
		return ""
	}
	return name + ".jpg"
}

func posterHashes(root string) map[string]bool {
	found := map[string]bool{}
	if root == "" {
		return found
	}
	_ = filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() || !strings.EqualFold(d.Name(), "poster.jpg") {
			return nil
		}
		if sum := hashFile(path); sum != "" {
			found[sum] = true
		}
		return nil
	})
	return found
}

func captureFrame(ctx context.Context, video, dest, avoid string) error {
	if _, err := exec.LookPath("ffmpeg"); err != nil {
		return err
	}
	var last error
	// Later times come first. The opening of an episode is often the series
	// poster, and a grab at a few seconds was saving that as the thumbnail.
	for _, at := range []string{"180", "300", "120", "90", "45", "12", "2"} {
		// The temp name has to end in .jpg. ffmpeg will not write a picture to
		// a .part file, and that failure was leaving episode art as a copy of
		// the show poster.
		if err := os.MkdirAll(filepath.Dir(dest), 0o755); err != nil {
			return err
		}
		tmp := strings.TrimSuffix(dest, filepath.Ext(dest)) + ".part.jpg"
		cmd := exec.CommandContext(ctx, "ffmpeg", "-y", "-ss", at, "-i", video, "-frames:v", "1", "-vf", "scale=320:-2", "-q:v", "3", "-update", "1", tmp)
		if err := cmd.Run(); err != nil {
			_ = os.Remove(tmp)
			last = err
			continue
		}
		pictures.forget(tmp)
		info, err := os.Stat(tmp)
		if err != nil || info.Size() == 0 {
			_ = os.Remove(tmp)
			last = fmt.Errorf("empty thumbnail")
			continue
		}
		if samePicture(tmp, avoid) {
			_ = os.Remove(tmp)
			last = fmt.Errorf("thumbnail matches the show poster")
			continue
		}
		if err := os.Rename(tmp, dest); err != nil {
			_ = os.Remove(tmp)
			return err
		}
		pictures.forget(tmp)
		pictures.forget(dest)
		return nil
	}
	if last == nil {
		last = fmt.Errorf("could not capture a thumbnail")
	}
	return last
}

func sharedPoster(path string) bool {
	return strings.EqualFold(filepath.Base(path), "poster.jpg")
}

func (l *Library) libraryFile(full string) bool {
	if full == "" || !l.onShelf(full) {
		return false
	}
	info, err := os.Stat(full)
	return err == nil && !info.IsDir()
}

func (l *Library) sharesFolder(video string) bool {
	dir := filepath.Dir(video)
	entries, err := os.ReadDir(dir)
	if err != nil {
		return false
	}
	count := 0
	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		if isVideo(entry.Name()) && !extra(entry.Name()) {
			count++
			if count > 1 {
				return true
			}
		}
	}
	return false
}

func (l *Library) onShelf(full string) bool {
	return l.shelfOf(full) != ""
}

// Places is the folders on other disks, such as a USB drive, that the
// library uses as well as Root and Shelf.
type Places struct {
	// Roots are download folders, watched like Root.
	Roots []string
	// Shelves hold saved videos, listed like Shelf.
	Shelves []string
	// Target is the shelf a new video is saved to. Empty means Shelf.
	Target string
	// Folders are the owner's own folders. Their videos are listed where
	// they are, and nothing is moved, tidied or written there unless
	// somebody asks for it (see folders.go).
	Folders []string
}

// refreshPlaces asks Drives again. A target that is not one of the shelves
// becomes one, so what is saved there is listed.
func (l *Library) refreshPlaces() {
	if l.Drives == nil {
		return
	}
	p := l.Drives()
	seen := map[string]bool{filepath.Clean(l.Root): true}
	if l.Shelf != "" {
		seen[filepath.Clean(l.Shelf)] = true
	}
	tidy := func(dirs []string) []string {
		var out []string
		for _, dir := range dirs {
			if dir == "" {
				continue
			}
			dir = filepath.Clean(dir)
			if !seen[dir] {
				seen[dir] = true
				out = append(out, dir)
			}
		}
		return out
	}
	next := Places{Roots: tidy(p.Roots)}
	target := ""
	if p.Target != "" {
		target = filepath.Clean(p.Target)
	}
	shelves := p.Shelves
	if target != "" {
		shelves = append([]string{target}, shelves...)
	}
	next.Shelves = tidy(shelves)
	if target != "" && l.Shelf != "" && !samePath(target, l.Shelf) {
		next.Target = target
	}
	next.Folders = outermost(tidy(p.Folders))
	l.placesMu.Lock()
	changed := fmt.Sprint(next) != fmt.Sprint(l.places)
	foldersChanged := fmt.Sprint(next.Folders) != fmt.Sprint(l.places.Folders)
	l.places = next
	l.placesMu.Unlock()
	if changed {
		slog.Info("💽 video folders on drives", "downloads", next.Roots, "shelves", next.Shelves, "new videos to", next.Target, "your folders", next.Folders)
	}
	if foldersChanged {
		// One was added or came back: it is looked through now.
		l.folderNow.Store(true)
	}
}

func (l *Library) currentPlaces() Places {
	l.placesMu.Lock()
	defer l.placesMu.Unlock()
	return l.places
}

// roots is Root and the download folders on other disks.
func (l *Library) roots() []string {
	return append([]string{l.Root}, l.currentPlaces().Roots...)
}

// shelves is Shelf and the shelves on other disks. Without a Shelf there
// are none.
func (l *Library) shelves() []string {
	if l.Shelf == "" {
		return nil
	}
	shelves := append([]string{l.Shelf}, l.currentPlaces().Shelves...)
	if l.InPlace {
		shelves = append(shelves, l.roots()...)
	}
	return shelves
}

// stays reports whether full is a video that is kept where it arrived: one
// in a download folder, with InPlace.
func (l *Library) stays(full string) bool {
	if !l.InPlace || l.Shelf == "" {
		return false
	}
	for _, shelf := range append([]string{l.Shelf}, l.currentPlaces().Shelves...) {
		if inside(shelf, full) {
			return false
		}
	}
	for _, root := range l.roots() {
		if inside(root, full) {
			return true
		}
	}
	return false
}

// shelfOf is the shelf that holds full, or "" when none does.
func (l *Library) shelfOf(full string) string {
	for _, shelf := range l.shelves() {
		if inside(shelf, full) {
			return shelf
		}
	}
	return ""
}

// rootOf is the download folder that holds full: one on a drive, or Root.
func (l *Library) rootOf(full string) string {
	for _, root := range l.currentPlaces().Roots {
		if inside(root, full) {
			return root
		}
	}
	return l.Root
}

// target is the shelf a new video is saved to.
func (l *Library) target() string {
	if t := l.currentPlaces().Target; t != "" {
		return t
	}
	return l.Shelf
}

// Wake asks for a scan now, after the folders the library uses changed. The
// owner's own folders are looked through again too, though not more often
// than folderLookAgain.
func (l *Library) Wake() {
	l.reader.forget()
	l.folderDue.Store(true)
	l.poke()
}

// inside reports whether full is dir or below it.
func inside(dir, full string) bool {
	if dir == "" {
		return false
	}
	rel, err := filepath.Rel(dir, full)
	return err == nil && rel != ".." && !strings.HasPrefix(rel, ".."+string(os.PathSeparator))
}

// transcode starts the encode, or continues the one that was paused. The
// encoder is chosen when the process starts and stays with it.
func (l *Library) transcode(ctx context.Context, e *entry, out string) error {
	if e.proc != nil {
		return l.encode(ctx, e, out, nil)
	}
	pl := planFor(e.probe)
	enc := encoderFor(ctx)
	l.mu.Lock()
	if e.software {
		enc.hardware = false
	}
	e.hardware = usesHardware(e.probe, pl, enc)
	chip := e.hardware
	l.mu.Unlock()
	if chip {
		slog.Info("🎬 video convert uses the encoder chip", "path", e.Path)
	}
	return l.encode(ctx, e, out, ffmpegArgsFor(e.full, out, e.probe, pl, enc))
}

// transcodeChecked converts a video and checks the result. A hardware encode
// that fails, or that writes a file which does not check out, is done again
// with libx264. The chip is the fast path and never the only one.
func (l *Library) transcodeChecked(ctx context.Context, e *entry, out string) error {
	err := l.transcode(ctx, e, out)
	if err == nil {
		err = verify(ctx, out, e.Duration)
	}
	l.mu.Lock()
	chip := e.hardware
	l.mu.Unlock()
	// A video deleted while it converts ends its encode with an error too.
	// That is not the chip failing, and there is nothing left to convert.
	if !chip || errors.Is(err, errSuspended) || ctx.Err() != nil || l.wasRemoved(e) {
		return err
	}
	noteHardware(err == nil)
	if err == nil {
		return nil
	}
	slog.Warn("🎬 the encoder chip could not convert this video; converting it in software", "path", e.Path, "err", oneLine(err))
	_ = os.Remove(out)
	l.mu.Lock()
	e.hardware, e.software, e.Progress = false, true, 0
	l.mu.Unlock()
	err = l.transcode(ctx, e, out)
	if err == nil {
		err = verify(ctx, out, e.Duration)
	}
	return err
}

func (l *Library) encode(ctx context.Context, e *entry, out string, args []string) error {
	if e.proc != nil {
		return l.waitEncode(ctx, e, true)
	}
	cmd := exec.CommandContext(ctx, "ffmpeg", args...)
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return err
	}
	var stderr tailBuffer
	cmd.Stderr = &stderr
	limit := beginCPULimit()
	if err := cmd.Start(); err != nil {
		limit.Close()
		return err
	}
	limit.Attach(cmd.Process.Pid)
	done := make(chan error, 1)
	yield := make(chan struct{}, 1)
	l.mu.Lock()
	e.proc = cmd.Process
	e.limit = limit
	e.part = out
	e.done = done
	e.yield = yield
	e.Status = Converting
	l.mu.Unlock()
	go func() {
		lines := bufio.NewScanner(stdout)
		for lines.Scan() {
			key, value, ok := strings.Cut(lines.Text(), "=")
			if !ok || e.Duration <= 0 {
				continue
			}
			seconds := 0.0
			switch key {
			case "out_time_us", "out_time_ms":
				// Both are microseconds. out_time_ms keeps the old name.
				us, err := strconv.ParseFloat(value, 64)
				if err != nil {
					continue
				}
				seconds = us / 1e6
			case "out_time":
				seconds = clockSeconds(value)
			default:
				continue
			}
			if seconds <= 0 {
				continue
			}
			progress := min(max(seconds/e.Duration, 0), 0.99)
			l.mu.Lock()
			if progress > e.Progress {
				e.Progress = progress
			}
			l.mu.Unlock()
		}
		err := cmd.Wait()
		if err != nil {
			if msg := stderr.lastLine(); msg != "" {
				err = errors.New(msg)
			}
		}
		done <- err
	}()
	// Stay behind the dashboard, and never take more than 80% of the machine.
	// The disk is yielded too, so a video being watched is read first.
	_ = syscall.Setpriority(syscall.PRIO_PROCESS, cmd.Process.Pid, 10)
	yieldDisk(cmd.Process.Pid)
	return l.waitEncode(ctx, e, false)
}

// waitEncode blocks until ffmpeg finishes, the server stops, or another video
// is moved ahead of this one. A pause keeps the process, so continuing it
// writes the rest of the same partial file.
func (l *Library) waitEncode(ctx context.Context, e *entry, resume bool) error {
	l.mu.Lock()
	proc, done, yield, limit := e.proc, e.done, e.yield, e.limit
	e.waiting = true
	l.mu.Unlock()
	if resume && proc != nil {
		limit.Release()
		_ = proc.Signal(syscall.SIGCONT)
	}
	defer func() {
		l.mu.Lock()
		e.waiting = false
		l.mu.Unlock()
	}()
	if done == nil {
		return errors.New("conversion is not running")
	}
	// The encode blocks this loop, including while it is paused. Keep looking
	// for finished downloads so they join the queue without a restart.
	timer := time.NewTimer(l.rescanWait(false))
	defer timer.Stop()
	for {
		select {
		case err := <-done:
			l.mu.Lock()
			e.proc = nil
			e.limit = nil
			e.done = nil
			e.yield = nil
			e.part = ""
			l.mu.Unlock()
			limit.Close()
			return err
		case <-yield:
			limit.Hold()
			if proc != nil {
				_ = proc.Signal(syscall.SIGSTOP)
			}
			return errSuspended
		case <-ctx.Done():
			if proc != nil {
				_ = proc.Kill()
			}
			<-done
			l.mu.Lock()
			e.proc = nil
			e.limit = nil
			e.done = nil
			e.yield = nil
			l.mu.Unlock()
			limit.Close()
			return ctx.Err()
		case <-timer.C:
			l.scan(ctx)
			l.serviceReady(ctx)
			timer.Reset(l.rescanWait(false))
		}
	}
}

func clockSeconds(value string) float64 {
	parts := strings.Split(value, ":")
	if len(parts) != 3 {
		return 0
	}
	hours, errH := strconv.ParseFloat(parts[0], 64)
	mins, errM := strconv.ParseFloat(parts[1], 64)
	secs, errS := strconv.ParseFloat(parts[2], 64)
	if errH != nil || errM != nil || errS != nil {
		return 0
	}
	return hours*3600 + mins*60 + secs
}

// sourceChanged puts a video back to copying when its file is not the one
// that was checked, so the next scan waits for it to settle again.
func (l *Library) sourceChanged(e *entry, when string) bool {
	info, err := os.Stat(e.full)
	if err == nil && stampOf(info) == e.stamp {
		return false
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	if err != nil {
		e.Status, e.Error = Failed, "file is gone"
		slog.Warn("🎬 video disappeared "+when, "path", e.Path, "err", err)
		return true
	}
	e.Status, e.Progress, e.Size = Copying, 0, info.Size()
	e.stamp, e.since = stampOf(info), time.Now()
	slog.Info("📥 video changed "+when+"; waiting for the copy to finish", "path", e.Path, "size", info.Size())
	return true
}

// prune clears out the old hashed cache: files whose source is gone, then the
// folder itself once it is empty.
func (l *Library) prune(keep map[string]bool) {
	if l.Cache == "" {
		return
	}
	names, err := os.ReadDir(l.Cache)
	if err != nil {
		return
	}
	for _, d := range names {
		name := d.Name()
		if d.IsDir() || keep[name] {
			continue
		}
		if strings.HasSuffix(name, ".mp4") || strings.HasSuffix(name, ".mp4.part") {
			if err := os.Remove(filepath.Join(l.Cache, name)); err != nil {
				slog.Warn("🧹 remove stale conversion failed", "file", name, "err", err)
			} else {
				slog.Info("🧹 removed stale conversion", "file", name)
			}
		}
	}
	if err := os.Remove(l.Cache); err == nil {
		slog.Info("🧹 removed the old conversion folder", "dir", l.Cache)
	}
}

func (l *Library) virtualOf(full string) string {
	// A video in one of the owner's folders, and the poster kept for it,
	// go by their real paths. See folders.go.
	if l.inFolders(full) || inside(l.artDir(), full) {
		return filepath.ToSlash(full)
	}
	base := l.rootOf(full)
	if shelf := l.shelfOf(full); shelf != "" {
		base = shelf
	}
	rel, err := filepath.Rel(base, full)
	if err != nil || strings.HasPrefix(rel, "..") {
		return l.Virtual + "/" + filepath.Base(full)
	}
	return l.Virtual + "/" + filepath.ToSlash(rel)
}

// moveFile renames, or copies when the two paths are on different disks.
func moveFile(src, dst string) error {
	err := os.Rename(src, dst)
	if !errors.Is(err, syscall.EXDEV) {
		return err
	}
	tmp := filepath.Join(filepath.Dir(dst), "."+filepath.Base(dst)+".part")
	if err := copyFile(src, tmp); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	if err := os.Rename(tmp, dst); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	return os.Remove(src)
}

func copyFile(src, dst string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.OpenFile(dst, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o644)
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		out.Close()
		return err
	}
	return out.Close()
}

func (l *Library) downloadHold(ctx context.Context) (map[string]struct{}, error) {
	if l.Unfinished == nil {
		return nil, nil
	}
	paths, err := l.Unfinished(ctx)
	if err != nil {
		return nil, err
	}
	held := make(map[string]struct{}, len(paths))
	for _, path := range paths {
		path = filepath.Clean(path)
		if path == "" || path == "." {
			continue
		}
		held[path] = struct{}{}
	}
	return held, nil
}

// blocked keeps a download-root file out of the converter while it still
// belongs to an unfinished torrent, and also when that check could not be made.
func (l *Library) blocked(held map[string]struct{}, holdErr error, full string) bool {
	if l.Unfinished == nil {
		return false
	}
	if holdErr != nil {
		return true
	}
	return pathHeld(full, held)
}

// downloadingInto reports whether a download still holds a file under dir,
// and also when that could not be checked.
func (l *Library) downloadingInto(dir string) bool {
	if l.Unfinished == nil {
		return false
	}
	ctx := l.life
	if ctx == nil {
		ctx = context.Background()
	}
	held, err := l.downloadHold(ctx)
	if err != nil {
		return true
	}
	under := filepath.Clean(dir) + string(filepath.Separator)
	for path := range held {
		if strings.HasPrefix(path, under) {
			return true
		}
	}
	return false
}

func (l *Library) stillDownloading(ctx context.Context, full string) bool {
	held, err := l.downloadHold(ctx)
	return l.blocked(held, err, full)
}

func oneLine(err error) string {
	if err == nil {
		return ""
	}
	msg := err.Error()
	if i := strings.IndexByte(msg, '\n'); i >= 0 {
		msg = msg[:i]
	}
	return msg
}

func pathHeld(full string, held map[string]struct{}) bool {
	if len(held) == 0 {
		return false
	}
	full = filepath.Clean(full)
	if _, ok := held[full]; ok {
		return true
	}
	for path := range held {
		if strings.HasPrefix(full, path+string(filepath.Separator)) {
			return true
		}
	}
	return false
}

func stampOf(info fs.FileInfo) string {
	return strconv.FormatInt(info.Size(), 10) + ":" + strconv.FormatInt(info.ModTime().UnixNano(), 10)
}

func isPartialDir(name string) bool {
	lower := strings.ToLower(name)
	for _, suffix := range partialDirs {
		if strings.HasSuffix(lower, suffix) {
			return true
		}
	}
	return false
}

// cacheName is how earlier versions named a conversion in Cache.
func cacheName(virtual, stamp string) string {
	sum := sha1.Sum([]byte(virtual + "\x00" + stamp))
	return hex.EncodeToString(sum[:10]) + ".mp4"
}

func isMP4(path string) bool {
	switch strings.ToLower(filepath.Ext(path)) {
	case ".mp4", ".m4v", ".mov":
		return true
	}
	return false
}

// tailBuffer keeps the end of ffmpeg's stderr for the error message.
type tailBuffer struct {
	buf []byte
}

func (t *tailBuffer) Write(p []byte) (int, error) {
	t.buf = append(t.buf, p...)
	if len(t.buf) > 4096 {
		t.buf = t.buf[len(t.buf)-4096:]
	}
	return len(p), nil
}

func (t *tailBuffer) lastLine() string {
	lines := bytes.Split(bytes.TrimSpace(t.buf), []byte("\n"))
	return strings.TrimSpace(string(lines[len(lines)-1]))
}
