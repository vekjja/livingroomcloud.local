package videos

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestWhichPartOfAVideoAFileIs(t *testing.T) {
	for name, want := range map[string]string{
		"Adventure Time - 101a - Slumber Party Panic.avi": "a",
		"Regular Show S03E04b Death Metal Crash Pit.mkv":  "b",
		"1e02a-Robin Hoek.mkv":                            "a",
		"Show S01E01 Pilot 1080p x264.mkv":                "",
		"Apollo 13 (1995) 720p.mkv":                       "",
		"Beast Wars - 101 - The Web.avi":                  "",
	} {
		if got := halfOf(name); got != want {
			t.Errorf("halfOf(%q) = %q, want %q", name, got, want)
		}
	}
	for name, want := range map[string]string{
		"The Two Towers - Extended Edition Disc 2 (2002).avi": "2",
		"Disc1.avi":       "1",
		"Film.CD2.avi":    "2",
		"Heat (1995).mkv": "",
	} {
		if got := discOf(name); got != want {
			t.Errorf("discOf(%q) = %q, want %q", name, got, want)
		}
	}
}

func TestAVideoThereTwiceIsListedOnce(t *testing.T) {
	f := newYourFolder(t)
	sized := func(name string, size int) string {
		path := f.write(t, name)
		if err := os.WriteFile(path, []byte(strings.Repeat("x", size)), 0o644); err != nil {
			t.Fatal(err)
		}
		return path
	}
	// The same episodes on two drives, one of them an old AVI.
	big := sized("Drive A/The Boondocks/S01/The Boondocks (2005) - S01E01 - The Garden Party (DVDRip XviD).avi", 90)
	plays := sized("Drive B/The Boondocks/S01/The.Boondocks.S01E01.720p.WEBRip.x264.mp4", 20)
	sized("Drive A/The Boondocks/S01/The Boondocks (2005) - S01E02 - The Trial of R. Kelly (1080p x265).mkv", 90)
	second := sized("Drive B/The Boondocks/S01/The.Boondocks.S01E02.720p.WEBRip.x264.mkv", 20)
	// The halves of an episode, and two episodes under one number.
	sized("Drive A/Adventure Time/Season 1/Adventure Time - 101a - Slumber Party Panic.avi", 10)
	sized("Drive A/Adventure Time/Season 1/Adventure Time - 101b - Trouble in Lumpy Space.avi", 10)
	sized("Drive A/Soul Quest Overdrive S01/Soul Quest Overdrive S01E02 Adoption.mp4", 10)
	sized("Drive A/Soul Quest Overdrive S01/Soul Quest Overdrive S01E02 Meals on Wheels.mp4", 10)
	// A film twice, a film on two discs, and a film with its extras.
	small := sized("Drive A/Movies/Heat (1995)/Heat (1995).mkv", 30)
	sharp := sized("Drive B/Movies/Heat.1995.2160p.BluRay.x265/Heat.1995.2160p.BluRay.x265.mkv", 70)
	sized("Drive A/Movies/Forrest Gump/Disc1.avi", 10)
	sized("Drive A/Movies/Forrest Gump/Disc2.avi", 10)
	sized("Drive A/Movies/The.Avengers.2012.720p/The Avengers (2012).mkv", 50)
	sized("Drive A/Movies/The.Avengers.2012.720p/The.Avengers.2012.720p[EXTRA-Gag Reel].mkv", 5)
	sized("Drive A/Movies/The.Avengers.2012.720p/RARBG.COM.mp4", 1)

	f.lib.scan(context.Background())
	items := f.items()
	if len(items) != 13 {
		t.Fatalf("listed %d videos", len(items))
	}
	// An old kind of file is the spare one, and then the smaller.
	for best, spare := range map[string]string{plays: big, sharp: small} {
		if got := items[best]; got.CopyOf != "" || len(got.Copies) != 1 || got.Copies[0].Path != spare {
			t.Errorf("%s: %+v", filepath.Base(best), got.Copies)
		}
		if got := items[spare]; got.CopyOf != best || len(got.Copies) != 0 {
			t.Errorf("%s is a copy of %q", filepath.Base(spare), got.CopyOf)
		}
	}
	if got := items[second]; got.CopyOf == "" {
		t.Errorf("the second episode's smaller copy is no copy: %+v", got)
	}
	copies := 0
	for path, item := range items {
		if item.CopyOf != "" {
			copies++
		}
		for _, look := range []string{"Adventure Time", "Soul Quest", "Forrest Gump", "Avengers"} {
			if strings.Contains(path, look) && (item.CopyOf != "" || len(item.Copies) > 0) {
				t.Errorf("%s was taken for a copy", path)
			}
		}
	}
	if copies != 3 {
		t.Errorf("%d videos are copies, want 3", copies)
	}
	for _, disc := range []string{"Disc1.avi", "Disc2.avi"} {
		if got := items[filepath.Join(f.path, "Drive A/Movies/Forrest Gump", disc)]; got.Title != "Forrest Gump" {
			t.Errorf("%s is called %q", disc, got.Title)
		}
	}
}

// The Movie Database has one name for an episode's number. Its two halves
// keep their own.
func TestTheHalvesOfAnEpisodeKeepTheirNames(t *testing.T) {
	f := newYourFolder(t,
		"Adventure Time/Season 1/Adventure Time - 101a - Slumber Party Panic.avi",
		"Adventure Time/Season 1/Adventure Time - 101b - Trouble in Lumpy Space.avi",
	)
	first := filepath.Join(f.path, "Adventure Time/Season 1/Adventure Time - 101a - Slumber Party Panic.avi")
	second := filepath.Join(f.path, "Adventure Time/Season 1/Adventure Time - 101b - Trouble in Lumpy Space.avi")
	rows := map[string]Record{
		// What an earlier version saved for the second half.
		second: {Path: second, Title: "Adventure Time", Season: 1, Episode: 1, EpisodeTitle: "Slumber Party Panic", Show: ShowInfo{IMDbID: "tt1305826"}},
	}
	f.lib.Catalog = recordList{rows: rows, save: func(rec Record) { rows[rec.Path] = rec }}
	f.lib.Find = func(context.Context, string, int, int, int) (MovieInfo, bool) {
		return MovieInfo{Title: "Adventure Time", EpisodeTitle: "Slumber Party Panic", Show: ShowInfo{IMDbID: "tt1305826"}}, true
	}
	ctx := context.Background()
	f.lib.scan(ctx)
	f.lib.catalogOne(ctx)
	f.lib.scan(ctx)
	items := f.items()
	if got := items[first].EpisodeTitle; got != "Slumber Party Panic" {
		t.Errorf("the first half is called %q", got)
	}
	if got := items[second].EpisodeTitle; got != "Trouble in Lumpy Space" {
		t.Errorf("the second half is called %q", got)
	}
	if rows[first].EpisodeTitle != "Slumber Party Panic" {
		t.Errorf("the first half was saved as %+v", rows[first])
	}
}

// Two copies of an episode have the same picture, and are meant to. Only
// two different episodes with one picture get a frame of their own, and
// that is tried once, not at every pass.
func TestCopiesShareAPictureWithoutBeingCapturedAgain(t *testing.T) {
	lib, shelf := shelfWith(t,
		"A/Show/Show S01E01 Pilot.mkv", "B/Show/Show.S01E01.720p.mkv",
		"A/Show/Show S01E02 Second.mkv", "A/Show/Show S01E03 Third.mkv",
	)
	for path, e := range lib.entries {
		rel := parseRelease(filepath.Base(e.full))
		e.Title, e.Season, e.Episode = "Show", rel.Season, rel.Episode
		picture := "the same frame"
		if rel.Episode == 1 {
			picture = "the pilot's frame"
		}
		if err := os.WriteFile(posterBeside(e.full), []byte(picture), 0o644); err != nil {
			t.Fatal(path, err)
		}
	}
	tried := func(name string) bool {
		lib.mu.Lock()
		defer lib.mu.Unlock()
		return lib.wasTried(lib.virtualOf(filepath.Join(shelf, filepath.FromSlash(name))))
	}
	lib.fixOnePoster(context.Background())
	for _, copy := range []string{"A/Show/Show S01E01 Pilot.mkv", "B/Show/Show.S01E01.720p.mkv"} {
		if tried(copy) {
			t.Errorf("a new picture was made for %s, a copy with the picture of its other copy", copy)
		}
	}
	for _, episode := range []string{"A/Show/Show S01E02 Second.mkv", "A/Show/Show S01E03 Third.mkv"} {
		if !tried(episode) {
			t.Errorf("no picture of its own was tried for %s", episode)
		}
	}
}
