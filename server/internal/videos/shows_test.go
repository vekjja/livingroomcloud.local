package videos

import (
	"context"
	"os"
	"path/filepath"
	"testing"
)

// library is a folder of shows and films as somebody sorted or downloaded
// them, with a reader that knows it for a library's folder.
func libraryOf(t *testing.T, files ...string) (root string, read func(name string) release) {
	t.Helper()
	root = t.TempDir()
	for _, name := range files {
		path := filepath.Join(root, filepath.FromSlash(name))
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, nil, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	r := &reader{stops: func() []string { return []string{root} }}
	return root, func(name string) release { return r.release(filepath.Join(root, filepath.FromSlash(name))) }
}

func TestAShowsFolderSaysWhatIsInIt(t *testing.T) {
	want := map[string]release{
		// Files that abbreviate the show, and its extras, which are no films.
		"Aqua Teen Hunger Force/ATHF S01 (360p)/ATHF S01E01 Rabbot.mp4":                      {Title: "Aqua Teen Hunger Force", Season: 1, Episode: 1, EpisodeTitle: "Rabbot"},
		"Aqua Teen Hunger Force/ATHF S01 (360p)/ATHF S01E02 Escape From Leprechaupolis.mp4":  {Title: "Aqua Teen Hunger Force", Season: 1, Episode: 2, EpisodeTitle: "Escape From Leprechaupolis"},
		"Aqua Teen Hunger Force/ATHF S01 (360p)/ATHF S01E03 Bus of the Undead.mp4":           {Title: "Aqua Teen Hunger Force", Season: 1, Episode: 3, EpisodeTitle: "Bus of the Undead"},
		"Aqua Teen Hunger Force/ATHF Xtras/ATHF X01 Carl on Health.mp4":                      {Title: "Aqua Teen Hunger Force", Season: Specials, EpisodeTitle: "X01 Carl on Health"},
		"Aqua Teen Hunger Force/ATHF S04M01 (360p)/ATHF S04M01X03 Deleted Scene - Cameo.mp4": {Title: "Aqua Teen Hunger Force", Season: Specials, EpisodeTitle: "S04M01X03 Deleted Scene Cameo"},
		// A show of its own in a show's folder stays one.
		"Aqua Teen Hunger Force/ATHF Xtras/Soul Quest Overdrive S01/Soul Quest Overdrive S01E01 Pilot.mp4":    {Title: "Soul Quest Overdrive", Season: 1, Episode: 1, EpisodeTitle: "Pilot"},
		"Aqua Teen Hunger Force/ATHF Xtras/Soul Quest Overdrive S01/Soul Quest Overdrive S01E02 Adoption.mp4": {Title: "Soul Quest Overdrive", Season: 1, Episode: 2, EpisodeTitle: "Adoption"},
		"Castlevania/Castlevania S01/Castlevania.S01E01.Witchbottle.mkv":                                      {Title: "Castlevania", Season: 1, Episode: 1, EpisodeTitle: "Witchbottle"},
		"Castlevania/Castlevania S01/castlevania.s01e02.web.x264.mkv":                                         {Title: "Castlevania", Season: 1, Episode: 2},
		"Castlevania/Castlevania S01/Castlevania.S01E03.Labyrinth.mkv":                                        {Title: "Castlevania", Season: 1, Episode: 3, EpisodeTitle: "Labyrinth"},
		"Castlevania/Castlevania.Nocturne.S01/Castlevania.Nocturne.S01E01.mkv":                                {Title: "Castlevania Nocturne", Season: 1, Episode: 1},
		"Castlevania/Castlevania.Nocturne.S01/Castlevania.Nocturne.S01E02.mkv":                                {Title: "Castlevania Nocturne", Season: 1, Episode: 2},
		// Folders of extras are no shows of their own.
		"Attack On Titan/s01/[Group] Attack On Titan - S01E01.mkv":                                                      {Title: "Attack On Titan", Season: 1, Episode: 1},
		"Attack On Titan/s01/[Group] Attack On Titan - S01E02.mkv":                                                      {Title: "Attack On Titan", Season: 1, Episode: 2},
		"Attack On Titan/s01/NC/NCOP 01.mkv":                                                                            {Title: "Attack On Titan", Season: Specials, EpisodeTitle: "NCOP 01"},
		"Attack On Titan/[Group] Attack On Titan OAD-OVA/[Group] Attack On Titan OAD - 01.mkv":                          {Title: "Attack On Titan", Season: Specials, EpisodeTitle: "OAD 01"},
		"Attack On Titan/[Group] Attack On Titan OAD-OVA/[Group] Attack On Titan OAD - 02.mkv":                          {Title: "Attack On Titan", Season: Specials, EpisodeTitle: "OAD 02"},
		"Avatar/Book 1/Avatar S01E01 The Boy in the Iceberg.mkv":                                                        {Title: "Avatar", Season: 1, Episode: 1, EpisodeTitle: "The Boy in the Iceberg"},
		"Avatar/Book 1/Avatar S01E02 The Avatar Returns.mkv":                                                            {Title: "Avatar", Season: 1, Episode: 2, EpisodeTitle: "The Avatar Returns"},
		"Avatar/Avatar (2005 - 2008) Featurettes & Extras/Featurettes Book 1/Ask the Creators.mkv":                      {Title: "Avatar", Season: Specials, EpisodeTitle: "Ask the Creators"},
		"Avatar/Avatar (2005 - 2008) Featurettes & Extras/Featurettes Book 1/Original Animatic - Episode 15 - Bato.mkv": {Title: "Avatar", Season: Specials, EpisodeTitle: "Original Animatic Episode 15 Bato"},
		// A season's folder that is only its number, and extras in it.
		"The Ren and Stimpy Show/1/1e01a-Stimpy's Big Day.mkv":      {Title: "The Ren and Stimpy Show", Season: 1, Episode: 1, EpisodeTitle: "Stimpy's Big Day"},
		"The Ren and Stimpy Show/1/1e02a-Robin Hoek.mkv":            {Title: "The Ren and Stimpy Show", Season: 1, Episode: 2, EpisodeTitle: "Robin Hoek"},
		"The Ren and Stimpy Show/1/1e00-Big House Blues.mkv":        {Title: "The Ren and Stimpy Show", Season: Specials, EpisodeTitle: "Big House Blues"},
		"The Ren and Stimpy Show/1/Extra/Sven Hoek Pencil Test.mkv": {Title: "The Ren and Stimpy Show", Season: Specials, EpisodeTitle: "Sven Hoek Pencil Test"},
		// One show spelled three ways, and one by its last word.
		"KeyAndPeele/Key.and.Peele.S01/Key.and.Peele.S01E01.1080p.BluRay.x264.mkv":                {Title: "Key and Peele", Season: 1, Episode: 1},
		"KeyAndPeele/Key.and.Peele.S01/Key.and.Peele.S01E02.1080p.BluRay.x264.mkv":                {Title: "Key and Peele", Season: 1, Episode: 2},
		"KeyAndPeele/Key.And.Peele.S04/Key.And.Peele.S04E01.1080p.WEB-DL.mkv":                     {Title: "Key and Peele", Season: 4, Episode: 1},
		"KeyAndPeele/Key.&.Peele.S05/key.&.peele.s05e01.1080p.webrip.mkv":                         {Title: "Key and Peele", Season: 5, Episode: 1},
		"Tales.From.The.Crypt.S01-S07.Complete.DVDRip/S01/Tales.From.The.Crypt.S01E01.DVDRip.avi": {Title: "Tales From The Crypt", Season: 1, Episode: 1},
		"Tales.From.The.Crypt.S01-S07.Complete.DVDRip/S01/Tales.From.The.Crypt.S01E02.DVDRip.avi": {Title: "Tales From The Crypt", Season: 1, Episode: 2},
		"Tales.From.The.Crypt.S01-S07.Complete.DVDRip/S05/crypt.s5.e08.repack-jfkxvid.avi":        {Title: "Tales From The Crypt", Season: 5, Episode: 8},
		// Numbered after the show, with the year, and the film of the show.
		"Afro Samurai/Afro Samurai.01 2007 DC 1080p HEVC.mp4":                                                 {Title: "Afro Samurai", Season: 1, Episode: 1},
		"Afro Samurai/Afro Samurai.02 2007 DC 1080p HEVC.mp4":                                                 {Title: "Afro Samurai", Season: 1, Episode: 2},
		"Afro Samurai/Afro Samurai Resurrection 2009 DC 1080p HEVC.mp4":                                       {Title: "Afro Samurai", Season: Specials, EpisodeTitle: "Resurrection"},
		"Soul Eater and Soul Eater NOT! [1080p]/Soul Eater/[Group] Soul Eater - 001 - Resonance.mkv":          {Title: "Soul Eater", Season: 1, Episode: 1, EpisodeTitle: "Resonance"},
		"Soul Eater and Soul Eater NOT! [1080p]/Soul Eater/[Group] Soul Eater - 002 - I Am the Star.mkv":      {Title: "Soul Eater", Season: 1, Episode: 2, EpisodeTitle: "I Am the Star"},
		"Soul Eater and Soul Eater NOT! [1080p]/Soul Eater NOT!/[Group] Soul Eater NOT - 001 - Enrolling.mkv": {Title: "Soul Eater NOT!", Season: 1, Episode: 1, EpisodeTitle: "Enrolling"},
		// A folder of films with a show in it is no show's folder.
		"Action/Rings of Power/The.Rings.of.Power.S01E01.1080p.mkv":    {Title: "The Rings of Power", Season: 1, Episode: 1},
		"Action/Rings of Power/The.Rings.of.Power.S01E02.1080p.mkv":    {Title: "The Rings of Power", Season: 1, Episode: 2},
		"Action/Heat (1995)/Heat (1995).mkv":                           {Title: "Heat", Year: 1995},
		"Action/Ocean's/Ocean's 11 (1960).mkv":                         {Title: "Ocean's 11", Year: 1960},
		"Action/Ocean's/Ocean's 12 (2004).mkv":                         {Title: "Ocean's 12", Year: 2004},
		"Batman (1989) [1080p]/Batman.1989.1080p.BluRay.x264.YIFY.mp4": {Title: "Batman", Year: 1989},
		"Being John Malkovich (1999).mkv":                              {Title: "Being John Malkovich", Year: 1999},
	}
	var files []string
	for name := range want {
		files = append(files, name)
	}
	_, read := libraryOf(t, files...)
	for name, rel := range want {
		if got := read(name); got != rel {
			t.Errorf("%s\n got %+v\nwant %+v", name, got, rel)
		}
	}
}

func TestHowANameStandsToAShows(t *testing.T) {
	for _, c := range []struct {
		title, show string
		want        relation
	}{
		{"the boys", "The Boys", sameShow},
		{"Love Death and Robots", "Love, Death & Robots", sameShow},
		{"KeyAndPeele", "Key & Peele", sameShow},
		{"ATHF", "Aqua Teen Hunger Force", sameShow},
		{"crypt", "Tales From The Crypt", sameShow},
		{"Avatar The Last Airbender 2005 2008", "Avatar The Last Airbender", sameShow},
		{"Attack On Titan OAD OVA", "Attack On Titan", showExtras},
		{"Featurettes Book 1", "Avatar The Last Airbender", showExtras},
		{"ATHF Xtras", "Aqua Teen Hunger Force", showExtras},
		{"Castlevania Nocturne", "Castlevania", unrelated},
		{"Castlevania", "Castlevania Nocturne", unrelated},
		{"Soul Eater NOT!", "Soul Eater", unrelated},
		{"Toy Story 2", "Toy Story", unrelated},
		{"Soul Quest Overdrive", "Aqua Teen Hunger Force", unrelated},
		{"The", "Into The", unrelated},
	} {
		if got := relate(c.title, c.show); got != c.want {
			t.Errorf("relate(%q, %q) = %v, want %v", c.title, c.show, got, c.want)
		}
	}
}

func TestSamplesAreNoVideosOfTheirOwn(t *testing.T) {
	for name, want := range map[string]bool{
		"sample.mkv": true, "Sample 1.mkv": true, "sample_2.mkv": true, "sample-film.mkv": true,
		"Sample People (2000).mkv": false, "The Sample.mkv": false, "Sample 2000.mkv": false,
	} {
		if isSample(name) != want {
			t.Errorf("isSample(%q) = %v", name, !want)
		}
	}
}

func TestOneShowGoesByOneName(t *testing.T) {
	lib := New(t.TempDir(), "/Videos", "")
	add := func(path, title string, season int, found bool) {
		e := &entry{Item: Item{Path: path, Title: title, Season: season, Episode: 1, Status: Ready}, full: path}
		if found {
			e.show.IMDbID = "tt1981558"
		}
		lib.entries[path] = e
	}
	add("/a/1", "Key and Peele", 1, false)
	add("/a/2", "Key and Peele", 1, false)
	add("/a/3", "Key And Peele", 4, false)
	add("/a/4", "Key & Peele", 5, true)
	add("/b/1", "the boys", 5, false)
	add("/b/2", "The Boys", 1, false)
	add("/b/3", "THE BOYS", 2, false)
	add("/b/4", "THE BOYS", 2, false)
	add("/d/1", "Euphoria US", 1, false)
	add("/d/2", "Euphoria US", 1, false)
	lib.entries["/d/1"].full = filepath.Join("Series", "Euphoria", "Euphoria.US.S01E01.mkv")
	lib.entries["/d/2"].full = filepath.Join("Series", "Euphoria", "Euphoria.US.S01E02.mkv")
	// The Movie Database's name for the second one.
	lib.entries["/d/2"].Title, lib.entries["/d/2"].show.IMDbID = "Euphoria", "tt8772296"
	add("/c/1", "Heat", 0, false)
	add("/c/2", "HEAT", 0, false)
	lib.nameShows()
	for path, want := range map[string]string{
		"/a/1": "Key & Peele", "/a/3": "Key & Peele", "/a/4": "Key & Peele",
		"/b/1": "The Boys", "/b/3": "The Boys", "/b/4": "The Boys",
		"/d/1": "Euphoria", "/d/2": "Euphoria",
		// Two films of one name are two films.
		"/c/1": "Heat", "/c/2": "HEAT",
	} {
		if got := lib.entries[path].Title; got != want {
			t.Errorf("%s is called %q, want %q", path, got, want)
		}
	}
}

func TestARowFromAnEarlierReadingGivesWay(t *testing.T) {
	episode := release{Title: "Aqua Teen Hunger Force", Season: 1, Episode: 1}
	special := release{Title: "Attack On Titan", Season: Specials}
	for name, c := range map[string]struct {
		rec  Record
		now  release
		want bool
	}{
		"a film's row for an episode":            {Record{Title: "1e01a Stimpy's Big Day"}, episode, true},
		"another name nobody confirmed":          {Record{Title: "ATHF", Season: 1, Episode: 1}, episode, true},
		"an episode that is a special":           {Record{Title: "Attack On Titan OAD OVA", Season: 1, Episode: 1}, special, true},
		"the same show spelled another way":      {Record{Title: "aqua teen hunger force", Season: 1, Episode: 1}, episode, false},
		"a name The Movie Database gave":         {Record{Title: "Aqua Teen", Season: 1, Episode: 1, Show: ShowInfo{IMDbID: "tt0297494"}}, episode, false},
		"a video that is read as a film":         {Record{Title: "Note", Season: 1, Episode: 2}, release{Title: "Note Confrontation"}, false},
		"a special's row for a special":          {Record{Title: "Attack On Titan", Season: Specials}, special, false},
		"a numbered row for a creditless ending": {Record{Title: "Trigun", Season: 1, Episode: 2, Show: ShowInfo{IMDbID: "tt0251439"}}, release{Title: "Trigun", Season: Specials}, true},
	} {
		if got := staleRow(c.rec, c.now); got != c.want {
			t.Errorf("%s: stale = %v", name, got)
		}
	}
}

// A row saved under what an earlier version read is put right, and the file
// keeps its name: a download is still shared under it.
func TestADownloadIsReadWhereItLiesAndKeepsItsName(t *testing.T) {
	root := t.TempDir()
	folder := filepath.Join(root, "Aqua Teen Hunger Force")
	var paths []string
	for _, name := range []string{"ATHF S01/ATHF S01E01 Rabbot.mp4", "ATHF S01/ATHF S01E02 Escape From Leprechaupolis.mp4", "ATHF Xtras/ATHF X01 Carl on Health.mp4"} {
		path := filepath.Join(folder, filepath.FromSlash(name))
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte("video"), 0o644); err != nil {
			t.Fatal(err)
		}
		paths = append(paths, path)
	}
	lib := New(t.TempDir(), "/Videos", "")
	lib.Shelf, lib.Art = t.TempDir(), t.TempDir()
	lib.InPlace, lib.OnDemand, lib.Settle = true, true, 0
	lib.Drives = func() Places { return Places{Folders: []string{root}} }
	rows := map[string]Record{
		paths[0]: {Path: paths[0], Title: "ATHF", Season: 1, Episode: 1, EpisodeTitle: "Rabbot"},
		paths[2]: {Path: paths[2], Title: "ATHF X01 Carl on Health"},
	}
	lib.Catalog = recordList{rows: rows, save: func(rec Record) { rows[rec.Path] = rec }}
	ctx := context.Background()
	lib.scan(ctx)
	for i := 0; i < 10 && lib.repairParsedRelease(ctx, rows); i++ {
	}
	lib.scan(ctx)
	items := map[string]Item{}
	for _, item := range lib.Items() {
		items[item.Path] = item
	}
	if len(items) != 3 {
		t.Fatalf("listed %v", items)
	}
	for i, want := range []release{
		{Title: "Aqua Teen Hunger Force", Season: 1, Episode: 1, EpisodeTitle: "Rabbot"},
		{Title: "Aqua Teen Hunger Force", Season: 1, Episode: 2, EpisodeTitle: "Escape From Leprechaupolis"},
		{Title: "Aqua Teen Hunger Force", Season: Specials, EpisodeTitle: "X01 Carl on Health"},
	} {
		item := items[paths[i]]
		if got := (release{Title: item.Title, Season: item.Season, Episode: item.Episode, EpisodeTitle: item.EpisodeTitle}); got != want {
			t.Errorf("%s\n got %+v\nwant %+v", filepath.Base(paths[i]), got, want)
		}
		if _, err := os.Stat(paths[i]); err != nil {
			t.Errorf("the file was renamed or moved: %v", err)
		}
	}
	if rows[paths[0]].Title != "Aqua Teen Hunger Force" || rows[paths[2]].Season != Specials {
		t.Errorf("rows = %+v", rows)
	}
}
