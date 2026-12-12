package videos

import (
	"context"
	"errors"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"
	"time"
)

// yourFolder is a folder of the owner's on a drive, holding the files
// given, and a library that lists it while plugged says so.
type yourFolder struct {
	path    string
	plugged bool
	lib     *Library
}

func newYourFolder(t *testing.T, files ...string) *yourFolder {
	t.Helper()
	f := &yourFolder{path: t.TempDir(), plugged: true}
	for _, name := range files {
		f.write(t, name)
	}
	lib := New(t.TempDir(), "/Videos", "")
	lib.Shelf, lib.Art = t.TempDir(), t.TempDir()
	lib.InPlace, lib.OnDemand = true, true
	lib.Settle = 0
	lib.Drives = func() Places {
		if !f.plugged {
			return Places{}
		}
		return Places{Shelves: []string{filepath.Join(f.path, "Living Room Cloud", "Videos")}, Folders: []string{f.path}}
	}
	f.lib = lib
	return f
}

func (f *yourFolder) write(t *testing.T, name string) string {
	t.Helper()
	path := filepath.Join(f.path, filepath.FromSlash(name))
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(name), 0o644); err != nil {
		t.Fatal(err)
	}
	return path
}

// tree is every file and folder in the folder, so a test can see that the
// library left it as it was. The library's own folder on the drive is its
// own to change.
func (f *yourFolder) tree(t *testing.T) string {
	t.Helper()
	var all []string
	_ = filepath.WalkDir(f.path, func(path string, d fs.DirEntry, err error) error {
		if err == nil && d.Name() == "Living Room Cloud" {
			return fs.SkipDir
		}
		if err == nil {
			rel, _ := filepath.Rel(f.path, path)
			all = append(all, rel)
		}
		return nil
	})
	sort.Strings(all)
	return strings.Join(all, "\n")
}

func (f *yourFolder) items() map[string]Item {
	out := map[string]Item{}
	for _, item := range f.lib.Items() {
		out[item.Path] = item
	}
	return out
}

func TestYourFolderIsListedAsItIs(t *testing.T) {
	f := newYourFolder(t,
		"Shows/Seinfeld/Season 1/S01E01.mkv",
		"Shows/Seinfeld/Season 1/S01E02.mp4",
		"Movies/Heat (1995)/Heat (1995).mkv",
		"Movies/Heat (1995)/Heat (1995)-trailer.mkv",
		"Movies/Heat (1995)/Extras/Making Heat.mkv",
		"Movies/Heat (1995)/poster.jpg",
		"$RECYCLE.BIN/Old Film.mkv",
		".Trashes/501/Other.mkv",
		"Living Room Cloud/Videos/Courage (1999)/Courage (1999).mkv",
	)
	before := f.tree(t)
	f.lib.scan(context.Background())

	items := f.items()
	if len(items) != 4 {
		t.Fatalf("listed %d videos: %v", len(items), items)
	}
	one := items[filepath.Join(f.path, "Shows/Seinfeld/Season 1/S01E01.mkv")]
	if one.Title != "Seinfeld" || one.Season != 1 || one.Episode != 1 || !one.Folder || !one.Convert || one.OnDrive {
		t.Errorf("an episode = %+v", one)
	}
	if two := items[filepath.Join(f.path, "Shows/Seinfeld/Season 1/S01E02.mp4")]; two.Convert || two.Episode != 2 {
		t.Errorf("an MP4 = %+v", two)
	}
	heat := items[filepath.Join(f.path, "Movies/Heat (1995)/Heat (1995).mkv")]
	if heat.Title != "Heat" || heat.Year != 1995 || heat.Poster != filepath.Join(f.path, "Movies/Heat (1995)/poster.jpg") {
		t.Errorf("a film = %+v", heat)
	}
	if poster, err := f.lib.Poster(heat.Poster); err != nil || poster != heat.Poster {
		t.Errorf("the film's poster is served from %q: %v", poster, err)
	}
	// The library's own shelf on the drive is listed as that, once.
	if courage, ok := items["/Videos/Courage (1999)/Courage (1999).mkv"]; !ok || courage.Folder {
		t.Errorf("the drive's shelf = %+v", courage)
	}
	if after := f.tree(t); after != before {
		t.Fatalf("the folder changed:\n%s\nwas\n%s", after, before)
	}
}

func TestTwoDrivesLaidOutAlikeAreBothListed(t *testing.T) {
	a := newYourFolder(t, "Show/Season 1/S01E01.mkv")
	b := newYourFolder(t, "Show/Season 1/S01E01.mkv")
	a.lib.Drives = func() Places { return Places{Folders: []string{a.path, b.path}} }
	a.lib.scan(context.Background())
	if items := a.items(); len(items) != 2 {
		t.Fatalf("listed %v", items)
	}
}

func TestYourFolderComesAndGoesWithItsDrive(t *testing.T) {
	f := newYourFolder(t, "Heat.mkv")
	ctx := context.Background()
	f.lib.scan(ctx)
	video := filepath.Join(f.path, "Heat.mkv")
	if _, ok := f.items()[video]; !ok {
		t.Fatal("not listed")
	}
	if counts := f.lib.FolderCounts([]string{f.path}); counts[0].Videos != 1 || !counts[0].Looked {
		t.Fatalf("counts = %+v", counts)
	}
	f.plugged = false
	f.lib.scan(ctx)
	if len(f.items()) != 0 {
		t.Fatalf("still listed while unplugged: %v", f.items())
	}
	if counts := f.lib.FolderCounts([]string{f.path}); counts[0].Looked {
		t.Fatal("an unplugged folder counts as looked through")
	}
	f.plugged = true
	f.lib.scan(ctx)
	if _, ok := f.items()[video]; !ok {
		t.Fatal("not back when plugged in again")
	}
}

func TestYourFolderIsLookedThroughWhenAskedOrHourly(t *testing.T) {
	f := newYourFolder(t, "Heat.mkv")
	ctx := context.Background()
	f.lib.scan(ctx)
	f.write(t, "Ronin.mkv")
	f.lib.scan(ctx)
	if len(f.items()) != 1 {
		t.Fatal("looked through again at once, unasked")
	}
	// Something changed in Files, and a minute has gone by.
	f.lib.Wake()
	f.lib.folderLooked = time.Now().Add(-folderLookAgain)
	f.lib.scan(ctx)
	if len(f.items()) != 2 {
		t.Fatalf("not looked through again when asked: %v", f.items())
	}
	f.write(t, "Collateral.mkv")
	f.lib.folderLooked = time.Now().Add(-folderLookEvery)
	f.lib.scan(ctx)
	if len(f.items()) != 3 {
		t.Fatalf("not looked through again after an hour: %v", f.items())
	}
}

func TestWhatIsStillArrivingIsListedOnceItIsThere(t *testing.T) {
	f := newYourFolder(t, "Heat.mkv")
	f.lib.Settle = time.Hour
	downloading := f.write(t, "Ronin.mkv")
	f.lib.Unfinished = func(context.Context) ([]string, error) { return []string{downloading}, nil }
	old := time.Now().Add(-2 * time.Hour)
	if err := os.Chtimes(downloading, old, old); err != nil {
		t.Fatal(err)
	}
	f.lib.scan(context.Background())
	if len(f.items()) != 0 {
		t.Fatalf("listed a copy that is still going on and a download: %v", f.items())
	}
	if !f.lib.folderDue.Load() {
		t.Fatal("no look asked for once they are there")
	}
}

func TestDeletingInYourFolderLeavesItsFolders(t *testing.T) {
	f := newYourFolder(t, "Seinfeld/Season 1/S01E01.mkv", "Seinfeld/Season 1/S01E01.en.srt")
	ctx := context.Background()
	f.lib.scan(ctx)
	video := filepath.Join(f.path, "Seinfeld/Season 1/S01E01.mkv")
	kept := f.lib.posterFor(video)
	if err := os.MkdirAll(filepath.Dir(kept), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(kept, []byte("poster"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := f.lib.Delete(ctx, video); err != nil {
		t.Fatal(err)
	}
	if got := f.tree(t); got != ".\nSeinfeld\nSeinfeld/Season 1" {
		t.Fatalf("left in the folder:\n%s", got)
	}
	if _, err := os.Stat(kept); !os.IsNotExist(err) {
		t.Fatalf("the poster kept on the device is still there: %v", err)
	}
}

func TestPostersForYourFolderAreKeptOnTheDevice(t *testing.T) {
	art := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte("poster"))
	}))
	defer art.Close()
	f := newYourFolder(t, "Heat (1995)/Heat (1995).mkv", "Heat (1995)/Notes.txt")
	f.lib.Catalog = recordList{rows: map[string]Record{}}
	f.lib.Find = func(context.Context, string, int, int, int) (MovieInfo, bool) {
		return MovieInfo{Title: "Heat", Year: 1995, IMDbID: "tt0113277", Poster: art.URL + "/heat.jpg"}, true
	}
	before := f.tree(t)
	ctx := context.Background()
	f.lib.scan(ctx)
	if !f.lib.catalogOne(ctx) {
		t.Fatal("the film was not looked up")
	}
	video := filepath.Join(f.path, "Heat (1995)/Heat (1995).mkv")
	want := filepath.Join(f.lib.Art, posterBeside(video))
	if _, err := os.Stat(want); err != nil {
		t.Fatalf("the poster is not on the device: %v", err)
	}
	if got := f.lib.posterVirtual(video); got != want {
		t.Fatalf("poster shown = %q, want %q", got, want)
	}
	if served, err := f.lib.Poster(want); err != nil || served != want {
		t.Fatalf("poster served = %q, %v", served, err)
	}
	if after := f.tree(t); after != before {
		t.Fatalf("the folder changed:\n%s\nwas\n%s", after, before)
	}
}

func TestRenamingInYourFolderRenamesOnlyTheFile(t *testing.T) {
	f := newYourFolder(t, "Films/heat.1995.1080p.mkv")
	ctx := context.Background()
	f.lib.scan(ctx)
	video := filepath.Join(f.path, "Films/heat.1995.1080p.mkv")
	kept := f.lib.posterFor(video)
	if err := os.MkdirAll(filepath.Dir(kept), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(kept, []byte("poster"), 0o644); err != nil {
		t.Fatal(err)
	}
	renamed, err := f.lib.Rename(ctx, video, "Heat", 1995)
	if err != nil {
		t.Fatal(err)
	}
	want := filepath.Join(f.path, "Films/Heat (1995).mkv")
	if renamed != want {
		t.Fatalf("renamed to %q", renamed)
	}
	if got := f.tree(t); got != ".\nFilms\nFilms/Heat (1995).mkv" {
		t.Fatalf("the folder holds:\n%s", got)
	}
	if _, err := os.Stat(f.lib.posterFor(want)); err != nil {
		t.Fatalf("the poster did not follow the new name: %v", err)
	}
}

func TestAVideoInYourFolderStaysWhereItIs(t *testing.T) {
	f := newYourFolder(t, "Heat.mkv")
	f.lib.scan(context.Background())
	if _, _, err := f.lib.Movable(filepath.Join(f.path, "Heat.mkv")); !errors.Is(err, errInFolder) {
		t.Fatalf("movable: %v", err)
	}
}

func TestOnlyPostersInYourFoldersAreServed(t *testing.T) {
	f := newYourFolder(t, "Heat.mkv", "Heat.jpg")
	f.lib.scan(context.Background())
	outside := filepath.Join(t.TempDir(), "secret.jpg")
	if err := os.WriteFile(outside, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	for _, asked := range []string{outside, filepath.Join(f.path, "..", filepath.Base(filepath.Dir(outside)), "secret.jpg")} {
		if _, err := f.lib.Poster(asked); err == nil {
			t.Errorf("served %s", asked)
		}
	}
	if _, err := f.lib.Poster(filepath.Join(f.path, "Heat.jpg")); err != nil {
		t.Errorf("the folder's own poster: %v", err)
	}
}

func TestAnEpisodeTakenForAFilmIsPutRightWithoutARename(t *testing.T) {
	f := newYourFolder(t, "Death Note/Death Note - 01 - Rebirth.avi")
	video := filepath.Join(f.path, "Death Note/Death Note - 01 - Rebirth.avi")
	var saved []Record
	// An earlier version took it for a film, and kept a film's poster for it.
	f.lib.Catalog = recordList{
		rows: map[string]Record{video: {Path: video, Title: "Death Note 01 Rebirth", Year: 1966, IMDbID: "tt0000001", Plot: "A film."}},
		save: func(rec Record) { saved = append(saved, rec) },
	}
	before := f.tree(t)
	ctx := context.Background()
	f.lib.scan(ctx)
	film := f.lib.posterFor(video)
	if err := os.MkdirAll(filepath.Dir(film), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(film, []byte("a film's poster"), 0o644); err != nil {
		t.Fatal(err)
	}
	rows, _ := f.lib.Catalog.Load(ctx)
	if !f.lib.repairParsedRelease(ctx, rows) {
		t.Fatal("nothing was put right")
	}
	if after := f.tree(t); after != before {
		t.Fatalf("the folder changed:\n%s\nwas\n%s", after, before)
	}
	if len(saved) != 1 || saved[0].Path != video || saved[0].Title != "Death Note" || saved[0].Season != 1 || saved[0].Episode != 1 || saved[0].Poster != "" || saved[0].IMDbID != "" || saved[0].Year != 0 {
		t.Fatalf("saved %+v", saved)
	}
	if _, err := os.Stat(film); !os.IsNotExist(err) {
		t.Fatalf("the film's poster is still kept: %v", err)
	}
}

func TestARenamedEpisodeKeepsItsNumber(t *testing.T) {
	f := newYourFolder(t, "Seinfeld/Season 1/S01E02.mkv")
	ctx := context.Background()
	f.lib.scan(ctx)
	video := filepath.Join(f.path, "Seinfeld/Season 1/S01E02.mkv")
	if err := f.lib.RenameGroup(ctx, "Seinfeld", "Seinfeld", 1989, 0); err != nil {
		t.Fatal(err)
	}
	want := filepath.Join(f.path, "Seinfeld/Season 1/Seinfeld (1989) - S01E02.mkv")
	if _, err := os.Stat(want); err != nil {
		t.Fatalf("renamed to: %s", f.tree(t))
	}
	if got := releaseOf(want); got.Title != "Seinfeld" || got.Season != 1 || got.Episode != 2 {
		t.Fatalf("read back as %+v", got)
	}
	_ = video
}

func TestSpecialsKeepTheirOwnNamesAndRowsFollow(t *testing.T) {
	f := newYourFolder(t,
		"Archer/Archer Season 3/Archer.2009.S03E00.HDTV.Heart.of.Archness.Part.III.avi",
		"TheOffice/Specials/The.Office.S00E13.Webisodes.The.Girl.Next.Door.WEB-DL.x264-[MULVAcoded].mkv",
	)
	archer := filepath.Join(f.path, "Archer/Archer Season 3/Archer.2009.S03E00.HDTV.Heart.of.Archness.Part.III.avi")
	office := filepath.Join(f.path, "TheOffice/Specials/The.Office.S00E13.Webisodes.The.Girl.Next.Door.WEB-DL.x264-[MULVAcoded].mkv")
	var asked []int
	saved := map[string]Record{}
	// What earlier versions saved: episode 0 of season 3, and The Movie
	// Database's own special 13, which is another one.
	f.lib.Catalog = recordList{
		rows: map[string]Record{
			archer: {Path: archer, Title: "Archer", Year: 2009, Season: 3},
			office: {Path: office, Title: "The Office", Year: 2005, Season: Specials, Episode: 13, EpisodeTitle: "Kevin's Loan: Money Trouble", Plot: "Kevin needs a loan."},
		},
		save: func(rec Record) { saved[rec.Path] = rec },
	}
	f.lib.Find = func(_ context.Context, title string, _, season, episode int) (MovieInfo, bool) {
		asked = append(asked, episode)
		return MovieInfo{Title: title, Year: 2009, EpisodeTitle: "Another special"}, true
	}
	ctx := context.Background()
	f.lib.scan(ctx)
	items := f.items()
	if got := items[office]; got.Season != Specials || got.EpisodeTitle != "Webisodes The Girl Next Door" || got.Plot != "" {
		t.Fatalf("the special of The Office = %+v", got)
	}
	if got := items[archer]; got.Season != Specials || got.EpisodeTitle != "Heart of Archness Part III" {
		t.Fatalf("Archer's special before its row is put right = %+v", got)
	}
	rows, _ := f.lib.Catalog.Load(ctx)
	if !f.lib.repairParsedRelease(ctx, rows) {
		t.Fatal("the row for episode 0 of season 3 was not put right")
	}
	if got := saved[archer]; got.Season != Specials || got.EpisodeTitle != "Heart of Archness Part III" {
		t.Fatalf("Archer's row = %+v", got)
	}
	if len(asked) != 1 || asked[0] != 0 {
		t.Fatalf("a special was looked up by its number: %v", asked)
	}
}
