package videos

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestParseRelease(t *testing.T) {
	got := parseRelease("SpongeBob.SquarePants.S01E01.1080p.AMZN.WEB-DL.x265-RCVR.mkv")
	if got.Title != "SpongeBob SquarePants" || got.Season != 1 || got.Episode != 1 {
		t.Fatalf("episode = %+v", got)
	}
	movie := parseRelease("Courage.the.Cowardly.Dog.1999.1080p.WEB-DL")
	if movie.Title != "Courage the Cowardly Dog" || movie.Year != 1999 || movie.Season != 0 {
		t.Fatalf("movie = %+v", movie)
	}
	if libraryName(movie) != "Courage the Cowardly Dog (1999)" {
		t.Fatalf("name = %q", libraryName(movie))
	}
	double := parseRelease("Courage the Cowardly Dog - S01 E01-E02 - A Night at the Katz Motel and Cajun Granny Stew (1080p - AMZN Web-DL).mp4")
	if double.Title != "Courage the Cowardly Dog" || double.Season != 1 || double.Episode != 1 || double.EpisodeTo != 2 {
		t.Fatalf("double episode = %+v", double)
	}
	if double.EpisodeTitle != "A Night at the Katz Motel and Cajun Granny Stew" {
		t.Fatalf("episode title = %q", double.EpisodeTitle)
	}
	want := "Courage the Cowardly Dog - A Night at the Katz Motel and Cajun Granny Stew"
	if libraryName(double) != want {
		t.Fatalf("name = %q", libraryName(double))
	}
	if folderName("Movie.Name.2020.1080p.WEB") != "Movie Name (2020)" {
		t.Fatalf("folder = %q", folderName("Movie.Name.2020.1080p.WEB"))
	}
	void := parseRelease("Enter.the.Void.2009.DC.1080p.BluRay.DDP5.1.x265.10bit-GalaxyRG265.mkv")
	if void.Title != "Enter the Void" || void.Year != 2009 || void.Season != 0 {
		t.Fatalf("void = %+v", void)
	}
	if libraryName(void) != "Enter the Void (2009)" {
		t.Fatalf("void name = %q", libraryName(void))
	}
	if !isSample("sample.mkv") || isSample("The Sample Movie.mkv") {
		t.Fatal("sample detection")
	}
	ready := parseRelease("KPop.Demon.Hunters.2025.1080p.WEBRip.x264.AAC5.1-[YTS.MX].mp4")
	if ready.Title != "KPop Demon Hunters" || ready.Year != 2025 || ready.Season != 0 {
		t.Fatalf("ready movie = %+v", ready)
	}
	if libraryName(ready) != "KPop Demon Hunters (2025)" {
		t.Fatalf("ready name = %q", libraryName(ready))
	}
	ponyo := parseRelease("Ponyo (2008) (1080p BluRay x265 Garshasp).mkv")
	if ponyo.Title != "Ponyo" || ponyo.Year != 2008 {
		t.Fatalf("ponyo = %+v", ponyo)
	}
	if libraryName(ponyo) != "Ponyo (2008)" {
		t.Fatalf("ponyo name = %q", libraryName(ponyo))
	}
	howl := "Howl's Moving Castle (2004) (1080p BluRay x265 HEVC 10bit EAC3 5.1 Japanese Garshasp)"
	if folderName(howl) != "Howl's Moving Castle (2004)" {
		t.Fatalf("howl folder = %q", folderName(howl))
	}
	group := parseRelease("Movie.Name.1080p.x265-Garshasp.mkv")
	if group.Title != "Movie Name" || group.Year != 0 {
		t.Fatalf("group = %+v", group)
	}
	blade := parseRelease("Blade.Runner.2049.2017.1080p.BluRay.mkv")
	if blade.Title != "Blade Runner 2049" || blade.Year != 2017 {
		t.Fatalf("blade = %+v", blade)
	}
	note := parseRelease("Death Note - 01x02 - Confrontation.mkv")
	if note.Title != "Death Note" || note.Season != 1 || note.Episode != 2 || note.EpisodeTitle != "Confrontation" {
		t.Fatalf("death note = %+v", note)
	}
	if libraryName(note) != "Death Note - Confrontation" {
		t.Fatalf("death note name = %q", libraryName(note))
	}
	decimal := parseRelease("Death Note - 01x36 - 1.28.mkv")
	if decimal.Title != "Death Note" || decimal.Season != 1 || decimal.Episode != 36 || decimal.EpisodeTitle != "1.28" {
		t.Fatalf("decimal episode = %+v", decimal)
	}
	if libraryName(decimal) != "Death Note - 1.28" {
		t.Fatalf("decimal name = %q", libraryName(decimal))
	}
	resolution := parseRelease("Movie.1920x1080.2020.1080p.mkv")
	if resolution.Year != 2020 || resolution.Season != 0 || resolution.Episode != 0 {
		t.Fatalf("resolution = %+v", resolution)
	}
	channels := parseRelease("Movie.2009.DDP5.1.1080p.mkv")
	if channels.Title != "Movie" || channels.Year != 2009 || channels.Season != 0 {
		t.Fatalf("channels = %+v", channels)
	}
}

func TestTheShowIsTheFolderAboveASeason(t *testing.T) {
	for full, want := range map[string]release{
		"/media/Drive/Shows/Seinfeld/Season 1/S01E02.mkv":                                                             {Title: "Seinfeld", Season: 1, Episode: 2},
		"/media/Drive/Shows/Seinfeld/Season 01/1x02.mkv":                                                              {Title: "Seinfeld", Season: 1, Episode: 2},
		"/media/Drive/Seinfeld (1989)/Season 1/02 - The Stakeout.mkv":                                                 {Title: "Seinfeld", Year: 1989, Season: 1, Episode: 2, EpisodeTitle: "The Stakeout"},
		"/media/Drive/Seinfeld/S01/E02.mkv":                                                                           {Title: "Seinfeld", Season: 1, Episode: 2},
		"/media/Drive/Seinfeld/Season 2/Episode 3.mp4":                                                                {Title: "Seinfeld", Season: 2, Episode: 3},
		"/media/Drive/Seinfeld/Season.3/Ep. 04 - The Pen 1080p.mkv":                                                   {Title: "Seinfeld", Season: 3, Episode: 4, EpisodeTitle: "The Pen"},
		"/media/Drive/Seinfeld.S01.1080p.BluRay.x264-GRP/S01E02.mkv":                                                  {Title: "Seinfeld", Season: 1, Episode: 2},
		"/media/Drive/Shows/Seinfeld Season 4/05.mkv":                                                                 {Title: "Seinfeld", Season: 4, Episode: 5},
		"/media/Drive/Seinfeld/Specials/S00E01.mkv":                                                                   {Title: "Seinfeld", Season: Specials, Episode: 1},
		"/media/Drive/Seinfeld/Season 1/Seinfeld - S01E02 - The Stakeout.mkv":                                         {Title: "Seinfeld", Season: 1, Episode: 2, EpisodeTitle: "The Stakeout"},
		"/media/Drive/Shows/The Office (US)/Season 2/S02E01 - The Dundies.mkv":                                        {Title: "The Office US", Season: 2, Episode: 1, EpisodeTitle: "The Dundies"},
		"/media/Drive/Movies/Heat (1995)/Heat (1995).mkv":                                                             {Title: "Heat", Year: 1995},
		"/home/a/Videos/Courage.the.Cowardly.Dog.1999.1080p.WEB-DL/Courage.the.Cowardly.Dog.1999.1080p.WEB-DL.mkv":    {Title: "Courage the Cowardly Dog", Year: 1999},
		"/home/a/Videos/SpongeBob.SquarePants.S01.1080p/SpongeBob.SquarePants.S01E01.1080p.AMZN.WEB-DL.x265-RCVR.mkv": {Title: "SpongeBob SquarePants", Season: 1, Episode: 1},
		// A name that does not start with the episode is not one.
		"/media/Drive/Seinfeld/Season 1/The Stakeout.mkv": {Title: "The Stakeout"},
	} {
		if got := releaseOf(full); got != want {
			t.Errorf("%s\n got %+v\nwant %+v", full, got, want)
		}
	}
}

func TestAnEpisodeNumberedAfterItsShow(t *testing.T) {
	for full, want := range map[string]release{
		"/media/Series/Death Note/Death Note - 01 - Rebirth.avi":                                                                                                 {Title: "Death Note", Season: 1, Episode: 1, EpisodeTitle: "Rebirth"},
		"/media/Series/Trigun/[Anime Time] Trigun (1998) [BD]/[Anime Time] Trigun - 001 - Peace Maker.mkv":                                                       {Title: "Trigun", Year: 1998, Season: 1, Episode: 1, EpisodeTitle: "Peace Maker"},
		"/media/Series/Beast Wars/season 1/Beast Wars - 101 - The Web.avi":                                                                                       {Title: "Beast Wars", Season: 1, Episode: 1, EpisodeTitle: "The Web"},
		"/media/Series/Spiderman TAS/Season 2/Spiderman - 201 - Neogenic Nightmare.avi":                                                                          {Title: "Spiderman TAS", Season: 2, Episode: 1, EpisodeTitle: "Neogenic Nightmare"},
		"/media/Series/Spider-Man Unlimited/Spider-Man Unlimited 102 Worlds Apart (2) [Ant].avi":                                                                 {Title: "Spider Man Unlimited", Season: 1, Episode: 2, EpisodeTitle: "Worlds Apart 2"},
		"/media/Series/X-Men TAS/X-Men TAS [HQ] Season 2 [dummy]/X-Men TAS 203 Whatever It Takes.avi":                                                            {Title: "X Men TAS", Season: 2, Episode: 3, EpisodeTitle: "Whatever It Takes"},
		"/media/Series/Bleach/Bleach Season 8 Arrancar/Bleach - 167 -.mkv":                                                                                       {Title: "Bleach", Season: 8, Episode: 167},
		"/media/Series/Little Witch Academia/[HorribleSubs] Little Witch Academia (01-25) [1080p] (Batch)/[HorribleSubs] Little Witch Academia - 02 [1080p].mkv": {Title: "Little Witch Academia", Season: 1, Episode: 2},
		"/media/Series/Berserk/Berkserk ep 01.mkv":                                                                                                               {Title: "Berserk", Season: 1, Episode: 1},
		"/media/Series/Transformers 1984/E17 Autobot Spike.avi":                                                                                                  {Title: "Transformers", Year: 1984, Season: 1, Episode: 17, EpisodeTitle: "Autobot Spike"},
		"/media/Series/Adventure time/Season 1/Adventure Time - 101b - Trouble in Lumpy Space.avi":                                                               {Title: "Adventure time", Season: 1, Episode: 1, EpisodeTitle: "Trouble in Lumpy Space"},
		"/media/Series/Gravity Falls/Gravity Falls Season 1/GravityFallsS01E01.m4v":                                                                              {Title: "Gravity Falls", Season: 1, Episode: 1},
		"/media/Series/Regular Show/Season 3/Regular Show S03E04a In The House.mkv":                                                                              {Title: "Regular Show", Season: 3, Episode: 4, EpisodeTitle: "In The House"},
		"/media/Series/TheOffice/Season.1/S01E02.mkv":                                                                                                            {Title: "The Office", Season: 1, Episode: 2},
		"/media/Series/Rick and Morty/[pseudo] Rick and Morty S01E01 Pilot.mkv":                                                                                  {Title: "Rick and Morty", Season: 1, Episode: 1, EpisodeTitle: "Pilot"},
		// A number in a film's name is no episode.
		"/media/Movies/Toy Story/Toy Story 3.mkv":                            {Title: "Toy Story 3"},
		"/media/Movies/Apollo 13 (1995)/Apollo 13 (1995).mkv":                {Title: "Apollo 13", Year: 1995},
		"/media/Movies/Star Wars/Star Wars Episode 4 (1977).mkv":             {Title: "Star Wars Episode 4", Year: 1977},
		"/media/Movies/Ocean's/Ocean's 11 (1960).mkv":                        {Title: "Ocean's 11", Year: 1960},
		"/media/Movies/2001 A Space Odyssey/2001 A Space Odyssey (1968).mkv": {Title: "2001 A Space Odyssey", Year: 1968},
	} {
		if got := releaseOf(full); got != want {
			t.Errorf("%s\n got %+v\nwant %+v", full, got, want)
		}
	}
}

func TestSpecialsAndShortsAreTheirShows(t *testing.T) {
	for full, want := range map[string]release{
		"/media/Series/TheOffice/Specials/The.Office.S00E07.The.Pod.Caster.720p.WEB-DL.x264-[MULVAcoded].mkv":                         {Title: "The Office", Season: Specials, Episode: 7, EpisodeTitle: "The Pod Caster"},
		"/media/Series/Courage/Specials (1995-2014)/Courage the Cowardly Dog - S00 E02 - The Wind Whispers Courage (2002 - 480p).mp4": {Title: "Courage the Cowardly Dog", Year: 2002, Season: Specials, Episode: 2, EpisodeTitle: "The Wind Whispers Courage"},
		"/media/Series/Regular Show/Shorts/Season 6 Shorts/Fun Run (Short).mp4":                                                       {Title: "Regular Show", Season: Specials, EpisodeTitle: "Fun Run"},
		"/media/Series/Regular Show/Shorts/College Shorts (2005-06)/2 In The AM PM.mkv":                                               {Title: "Regular Show", Season: Specials, EpisodeTitle: "2 In The AM PM"},
		"/media/Series/Regular Show/Shorts/Season 6 Shorts/Regular Show (Short).mp4":                                                  {Title: "Regular Show", Season: Specials, EpisodeTitle: "Regular Show"},
		"/media/Series/Regular Show/Shorts/Season 6 Shorts/Regular Show - Fun Run.mp4":                                                {Title: "Regular Show", Season: Specials, EpisodeTitle: "Fun Run"},
		"/media/Series/Seinfeld/Specials/01 - The Highlights of 100.mkv":                                                              {Title: "Seinfeld", Season: Specials, Episode: 1, EpisodeTitle: "The Highlights of 100"},
		"/media/Series/Seinfeld/Season 0/Notes about Nothing.mkv":                                                                     {Title: "Seinfeld", Season: Specials, EpisodeTitle: "Notes about Nothing"},
		"/media/Series/Adventure time/Season 1/Adventure time - 000 - Pilot.avi":                                                      {Title: "Adventure time", Season: Specials, EpisodeTitle: "Pilot"},
		"/media/Series/TheOffice/Season.1/pilot.mkv":                                                                                  {Title: "The Office", Season: 1, Episode: 1, EpisodeTitle: "Pilot"},
		// Shorts that are films of their own stay films.
		"/media/Movies/Pixar Shorts/Partly Cloudy (2009).mkv": {Title: "Partly Cloudy", Year: 2009},
		"/media/Movies/Shorts/Partly Cloudy (2009).mkv":       {Title: "Partly Cloudy", Year: 2009},
	} {
		if got := releaseOf(full); got != want {
			t.Errorf("%s\n got %+v\nwant %+v", full, got, want)
		}
	}
	// A special renamed in one of your folders is read back as one.
	if got := parseRelease(libraryName(release{Title: "The Office"}) + " - " + episodeLabel(release{Season: Specials, Episode: 7}) + " - The Pod Caster.mkv"); got.Season != Specials || got.Episode != 7 {
		t.Errorf("read back as %+v", got)
	}
}

func TestAVideoAmongAShowsEpisodesIsOneOfItsSpecials(t *testing.T) {
	root := t.TempDir()
	put := func(name string) string {
		t.Helper()
		path := filepath.Join(root, filepath.FromSlash(name))
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, nil, 0o644); err != nil {
			t.Fatal(err)
		}
		return path
	}
	for _, name := range []string{
		"Archer/Archer Season 6/Archer S06E01 The Holdout.m4v", "Archer/Archer Season 6/Archer S06E02 Three to Tango.m4v",
		"Eureeka's Castle/Eureeka's Castle_S01E01_Show #1.mp4", "Eureeka's Castle/Eureeka's Castle_S01E02_Show #2.mp4",
		"Downloads/Seinfeld.S01E01.mkv", "Downloads/Seinfeld.S01E02.mkv", "Downloads/Friends.S01E01.mkv",
		"Seinfeld Rips/Seinfeld.S01E01.mkv",
	} {
		put(name)
	}
	for name, want := range map[string]release{
		"Archer/Archer Season 6/Archer Conan 2015 01 20 Sterling Archer (1080p x265 Joy).m4v": {Title: "Archer", Season: Specials, EpisodeTitle: "Conan 2015 01 20 Sterling Archer"},
		"Archer/Archer Season 3/Archer.2009.S03E00.HDTV.Heart.of.Archness.Part.III.avi":       {Title: "Archer", Year: 2009, Season: Specials, EpisodeTitle: "Heart of Archness Part III"},
		"Eureeka's Castle/Eureeka's Castle.avi":                                               {Title: "Eureeka's Castle", Season: Specials, EpisodeTitle: "Eureeka's Castle"},
		"the IT Crowd/Version 5.0/The IT Crowd S05 The Internet Is Coming DVDRip BONE.mp4":    {Title: "The IT Crowd", Season: Specials, EpisodeTitle: "The Internet Is Coming"},
		// Beside the episodes of more than one show, or in a folder that is
		// no show's, a film is a film.
		"Downloads/Heat (1995).mkv":     {Title: "Heat", Year: 1995},
		"Seinfeld Rips/Heat (1995).mkv": {Title: "Heat", Year: 1995},
	} {
		if got := releaseOf(put(name)); got != want {
			t.Errorf("%s\n got %+v\nwant %+v", name, got, want)
		}
	}
}

func TestFilmsAreReadFromWhatTheyAreCalled(t *testing.T) {
	for name, want := range map[string]release{
		"Avengers Age of Ultron 2015 CAM x264 AC3 TiTAN.mkv":                                  {Title: "Avengers Age of Ultron", Year: 2015},
		"Avengers.Endgame.2019.HDTC.SPECIAL-1337x-EDITION.x264-GalaxyRG.mkv":                  {Title: "Avengers Endgame", Year: 2019},
		"Rise of the Guardians 2012 DVDSCR LiNE XViD-sC0rp.avi":                               {Title: "Rise of the Guardians", Year: 2012},
		"Kick-Ass 2 (2013) HDRip XviD-MAXSPEED www.torentz.3xforum.ro.avi":                    {Title: "Kick Ass 2", Year: 2013},
		"Her [2013] DVDScr XviD-SaM[ETRG].avi":                                                {Title: "Her", Year: 2013},
		"Sinister 2 {2015} CAM XVID AC3-MRG.avi":                                              {Title: "Sinister 2", Year: 2015},
		"Jurassic.Park[1993]DvDrip-aXXo.avi":                                                  {Title: "Jurassic Park", Year: 1993},
		"The.Shining.1980.US.1080p.BluRay.H264.AAC-RARBG.mp4":                                 {Title: "The Shining", Year: 1980},
		"Interstellar.2014.2014.1080p.BluRay.x264.YIFY.mp4":                                   {Title: "Interstellar", Year: 2014},
		"Donnie.Darko.DIRECTORS.CUT.2001.720p.BrRip.x264.YIFY.mp4":                            {Title: "Donnie Darko", Year: 2001},
		"Goodfellas - Special Edition (1990).avi":                                             {Title: "Goodfellas", Year: 1990},
		"The Lord of the Rings - The Two Towers - Special Extended Edition Disc 1 (2002).avi": {Title: "The Lord of the Rings The Two Towers", Year: 2002},
		"R.I.P.D. (2013) DVD-R6 [GlowGaze.Com].avi":                                           {Title: "R.I.P.D.", Year: 2013},
		"E.T.The.Extra-Terrestrial.1982.1080p.BluRay.x264.anoXmous_.mp4":                      {Title: "E.T. The Extra Terrestrial", Year: 1982},
		"paranorman.hdrip.xvid.avi":                                                           {Title: "paranorman"},
		"Ponyo English Dub DVD.avi":                                                           {Title: "Ponyo"},
		// Words of names that are also words of releases.
		"Charlotte's Web (2006).mkv":                 {Title: "Charlotte's Web", Year: 2006},
		"Charlottes.Web.2006.720p.BluRay.x264.mkv":   {Title: "Charlottes Web", Year: 2006},
		"Movie.Name.2020.WEB.x264-GRP.mkv":           {Title: "Movie Name", Year: 2020},
		"Walk the Line (2005).mkv":                   {Title: "Walk the Line", Year: 2005},
		"The English.mkv":                            {Title: "The English"},
		"Blade Runner 2049 (2017).mkv":               {Title: "Blade Runner 2049", Year: 2017},
		"It's.a.Wonderful.Life.1946.720p.BluRay.mp4": {Title: "It's a Wonderful Life", Year: 1946},
		"A.Quiet.Place.2018.1080p.BluRay.x264.mp4":   {Title: "A Quiet Place", Year: 2018},
	} {
		if got := parseRelease(name); got != want {
			t.Errorf("%s\n got %+v\nwant %+v", name, got, want)
		}
	}
	if got := parseRelease("The Amazing World of Gumball (2011) - S01E01 - The DVD.mkv"); got.EpisodeTitle != "The DVD" {
		t.Errorf("an episode called The DVD is called %q", got.EpisodeTitle)
	}
	if got := parseRelease("E65 B.O.T.avi"); got.Title != "E65 B.O.T" {
		t.Errorf("B.O.T is read as %q", got.Title)
	}
}

func TestAFilmIsNamedByItsFolderWhenItsFileSaysLittle(t *testing.T) {
	_, read := libraryOf(t,
		"Movies/Taxi Driver (1976)/TaxiDriver720pmkv.mkv",
		"Movies/Ninja.Assasin.2009.720p.Bluray.x264-CRHD [PublicHD]/crhd-na.mkv",
		"Movies/Lawless.2012.BDRip.XviD-SPARKS/sparks-lawless-xvid.cd1.avi",
		"Movies/Lawless.2012.BDRip.XviD-SPARKS/sparks-lawless-xvid.cd2.avi",
		"Movies/Creepshow (1982)/Creepshow.avi",
		"Movies/Creepshow (1982)/Creepshow 2.avi",
		"Movies/Kids (1995)/Frozen.mp4",
		"Movies/Kids (1995)/Tangled (2010).mp4",
	)
	for name, want := range map[string]release{
		"Movies/Taxi Driver (1976)/TaxiDriver720pmkv.mkv":                        {Title: "Taxi Driver", Year: 1976},
		"Movies/Ninja.Assasin.2009.720p.Bluray.x264-CRHD [PublicHD]/crhd-na.mkv": {Title: "Ninja Assasin", Year: 2009},
		"Movies/Lawless.2012.BDRip.XviD-SPARKS/sparks-lawless-xvid.cd2.avi":      {Title: "Lawless", Year: 2012},
		// A folder of more than one film names none of them.
		"Movies/Creepshow (1982)/Creepshow 2.avi": {Title: "Creepshow 2"},
		"Movies/Kids (1995)/Frozen.mp4":           {Title: "Frozen"},
	} {
		if got := read(name); got != want {
			t.Errorf("%s\n got %+v\nwant %+v", name, got, want)
		}
	}
}

func TestLibraryNamesAreOnesAnyDriveTakes(t *testing.T) {
	cases := []struct {
		rel  release
		want string
	}{
		{release{Title: "Steven Universe", Year: 2013, Season: 1, Episode: 17, EpisodeTitle: "Lion 2: The Movie"}, "Steven Universe (2013) - Lion 2 - The Movie"},
		{release{Title: "Rick and Morty", Year: 2013, Season: 4, Episode: 4, EpisodeTitle: "Claw and Hoarder: Special Ricktim's Morty"}, "Rick and Morty (2013) - Claw and Hoarder - Special Ricktim's Morty"},
		{release{Title: "What If...?", Year: 2021}, "What If... (2021)"},
		{release{Title: "Face/Off", Year: 1997}, "Face-Off (1997)"},
		{release{Title: "Who Framed Roger Rabbit?"}, "Who Framed Roger Rabbit"},
		{release{Title: "Mission: Impossible", Season: 1, Episode: 2}, "Mission - Impossible S01E02"},
		{release{Title: "Ponyo", Year: 2008}, "Ponyo (2008)"},
		{release{Title: "?"}, "video"},
	}
	for _, c := range cases {
		got := libraryName(c.rel)
		if got != c.want {
			t.Errorf("libraryName(%+v) = %q, want %q", c.rel, got, c.want)
		}
		if strings.ContainsAny(got, `\/:*?"<>|`) || strings.HasSuffix(got, ".") || strings.HasSuffix(got, " ") {
			t.Errorf("libraryName(%+v) = %q, which an exFAT drive refuses", c.rel, got)
		}
	}
	if got := folderName("Mission: Impossible S01"); strings.Contains(got, ":") {
		t.Errorf("folderName kept a colon: %q", got)
	}
}
