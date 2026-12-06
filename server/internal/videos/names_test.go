package videos

import (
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
