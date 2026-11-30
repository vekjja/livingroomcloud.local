package videos

import "testing"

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
}
