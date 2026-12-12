package videos

import (
	"context"
	"os"
	"path/filepath"
	"testing"
)

// shelfWith is a library whose shelf holds the files given, each with
// something in it. The videos among them are listed.
func shelfWith(t *testing.T, files ...string) (*Library, string) {
	t.Helper()
	shelf := t.TempDir()
	lib := New(t.TempDir(), "/Videos", "")
	lib.Shelf = shelf
	for _, name := range files {
		path := filepath.Join(shelf, filepath.FromSlash(name))
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte("x"), 0o644); err != nil {
			t.Fatal(err)
		}
		if isVideo(filepath.Base(path)) && !isSample(filepath.Base(path)) {
			virtual := lib.virtualOf(path)
			lib.entries[virtual] = &entry{Item: Item{Path: virtual, Status: Ready}, full: path}
		}
	}
	return lib, shelf
}

func there(t *testing.T, shelf, name string) bool {
	t.Helper()
	_, err := os.Stat(filepath.Join(shelf, filepath.FromSlash(name)))
	if err != nil && !os.IsNotExist(err) {
		t.Fatal(err)
	}
	return err == nil
}

func TestDeletingAVideoKeepsThePhotosBesideIt(t *testing.T) {
	lib, shelf := shelfWith(t, "Trip 2019/beach.mp4", "Trip 2019/beach.jpg", "Trip 2019/IMG_0001.jpg", "Trip 2019/Pictures/IMG_0002.png")
	if err := lib.Delete(context.Background(), "/Videos/Trip 2019/beach.mp4"); err != nil {
		t.Fatal(err)
	}
	for name, want := range map[string]bool{
		"Trip 2019/beach.mp4":             false,
		"Trip 2019/beach.jpg":             false,
		"Trip 2019/IMG_0001.jpg":          true,
		"Trip 2019/Pictures/IMG_0002.png": true,
	} {
		if there(t, shelf, name) != want {
			t.Errorf("%s there = %v, want %v", name, !want, want)
		}
	}
}

func TestDeletingADownloadTakesWhatCameWithIt(t *testing.T) {
	folder := "Film.2020.1080p.WEB-DL/"
	lib, shelf := shelfWith(t,
		folder+"Film.2020.1080p.WEB-DL.mkv",
		folder+"Film.2020.1080p.WEB-DL.en.srt",
		folder+"Subs/2_English.srt",
		folder+"Sample/film-sample.mkv",
		folder+"RARBG.txt",
		folder+"RARBG_DO_NOT_MIRROR.exe",
		folder+"www.YTS.MX.jpg",
		folder+"poster.jpg",
		folder+"Film-fanart.jpg",
		folder+"movie.nfo",
		folder+".DS_Store",
		folder+"Thumbs.db",
	)
	if err := lib.Delete(context.Background(), "/Videos/"+folder+"Film.2020.1080p.WEB-DL.mkv"); err != nil {
		t.Fatal(err)
	}
	if there(t, shelf, folder) {
		t.Fatal("the download's folder is still there")
	}
	if !there(t, shelf, "") {
		t.Fatal("the shelf went too")
	}
}

func TestDeletingAVideoLeavesWhatIsAnothersBesideIt(t *testing.T) {
	lib, shelf := shelfWith(t, "Films/Heat.mkv", "Films/Heat.jpg", "Films/Heat.en.srt", "Films/Heat.and.Dust.mkv", "Films/Heat.and.Dust.jpg")
	if err := lib.Delete(context.Background(), "/Videos/Films/Heat.mkv"); err != nil {
		t.Fatal(err)
	}
	for name, want := range map[string]bool{
		"Films/Heat.jpg":          false,
		"Films/Heat.en.srt":       false,
		"Films/Heat.and.Dust.mkv": true,
		"Films/Heat.and.Dust.jpg": true,
	} {
		if there(t, shelf, name) != want {
			t.Errorf("%s there = %v, want %v", name, !want, want)
		}
	}
}

func TestDeletingAShowTidiesUpToWhatIsKeptThere(t *testing.T) {
	lib, shelf := shelfWith(t,
		"Seinfeld/Season 1/S01E01.mkv",
		"Seinfeld/Season 1/S01E01.jpg",
		"Seinfeld/Season 1/season01-poster.jpg",
		"Seinfeld/poster.jpg",
		"Seinfeld/tvshow.nfo",
		"Shows/Friends/Season 1/S01E01.mkv",
		"Shows/Friends/cast photo.png",
	)
	for _, e := range lib.entries {
		e.Title, e.Season, e.Episode = releaseOf(e.full).Title, 1, 1
	}
	for _, show := range []string{"Seinfeld", "Friends"} {
		if err := lib.DeleteGroup(context.Background(), show, 0); err != nil {
			t.Fatal(err)
		}
	}
	if there(t, shelf, "Seinfeld") {
		t.Fatal("the show's folder is still there with nothing in it but posters")
	}
	if there(t, shelf, "Shows/Friends/Season 1") {
		t.Fatal("the season's folder is still there")
	}
	if !there(t, shelf, "Shows/Friends/cast photo.png") {
		t.Fatal("the photo beside the show went too")
	}
}

func TestAFolderADownloadIsFillingStays(t *testing.T) {
	lib, shelf := shelfWith(t, "Seinfeld/S01E01.mkv")
	lib.Unfinished = func(context.Context) ([]string, error) {
		return []string{filepath.Join(shelf, "Seinfeld", "S01E02.mkv")}, nil
	}
	if err := lib.Delete(context.Background(), "/Videos/Seinfeld/S01E01.mkv"); err != nil {
		t.Fatal(err)
	}
	if !there(t, shelf, "Seinfeld") {
		t.Fatal("the folder went while the next episode is downloading into it")
	}
}
