package videos

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// drive stands in for a USB drive with a download folder and a shelf, as
// the server lays one out. plugged says whether it is there right now.
type drive struct {
	downloads, shelf string
	plugged          bool
	target           bool
}

func newDrive(t *testing.T) *drive {
	t.Helper()
	home := filepath.Join(t.TempDir(), "Living Room Cloud")
	d := &drive{downloads: filepath.Join(home, "Downloads"), shelf: filepath.Join(home, "Videos"), plugged: true}
	for _, dir := range []string{d.downloads, d.shelf} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	return d
}

func (d *drive) places() Places {
	if !d.plugged {
		return Places{}
	}
	p := Places{Roots: []string{d.downloads}, Shelves: []string{d.shelf}}
	if d.target {
		p.Target = d.shelf
	}
	return p
}

func TestANewVideoIsSavedToTheChosenDrive(t *testing.T) {
	needFFmpeg(t)
	root, shelf := t.TempDir(), t.TempDir()
	usb := newDrive(t)
	usb.target = true
	// One download lands on the device and one on the drive.
	makeSample(t, filepath.Join(root, "Courage.the.Cowardly.Dog.1999.1080p.WEB-DL", "Courage.the.Cowardly.Dog.1999.1080p.WEB-DL.mkv"), false)
	lib := onDemandLibrary(t, root, shelf, recordList{watch: map[string]int{}})
	lib.Drives = usb.places
	ctx := context.Background()
	lib.scan(ctx)
	lib.convert(ctx, lib.next())

	name := filepath.Join("Courage the Cowardly Dog (1999)", "Courage the Cowardly Dog (1999).mkv")
	if _, err := os.Stat(filepath.Join(usb.shelf, name)); err != nil {
		t.Fatalf("the video is not on the drive: %v", err)
	}
	if _, err := os.Stat(filepath.Join(shelf, name)); !os.IsNotExist(err) {
		t.Fatalf("the video was also saved on the device: %v", err)
	}
	virtual := "/Videos/" + filepath.ToSlash(name)
	if item := itemAt(t, lib, virtual); item.Status != Ready || !item.Convert {
		t.Fatalf("the video on the drive: %+v", item)
	}
	if got, err := lib.Source(virtual); err != nil || got != filepath.Join(usb.shelf, name) {
		t.Fatalf("Source = %q, %v", got, err)
	}
	// The drive keeps its own list of what is still to be converted.
	lib.saveNotes()
	if data, err := os.ReadFile(filepath.Join(usb.shelf, ".unconverted.json")); err != nil || !strings.Contains(string(data), "Courage") {
		t.Fatalf("the drive's list of unconverted videos: %q, %v", data, err)
	}
	if data, _ := os.ReadFile(filepath.Join(shelf, ".unconverted.json")); strings.Contains(string(data), "Courage") {
		t.Fatalf("the device's list names a video on the drive: %q", data)
	}
}

func TestADriveDownloadIsShelvedAndComesAndGoesWithTheDrive(t *testing.T) {
	needFFmpeg(t)
	root, shelf := t.TempDir(), t.TempDir()
	usb := newDrive(t)
	usb.target = true
	makeSample(t, filepath.Join(usb.downloads, "Courage.the.Cowardly.Dog.1999.1080p.WEB-DL", "Courage.the.Cowardly.Dog.1999.1080p.WEB-DL.mkv"), false)
	// A video saved on the device earlier stays there.
	if err := os.MkdirAll(filepath.Join(shelf, "Film"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(shelf, "Film", "Film.mp4"), []byte("video"), 0o644); err != nil {
		t.Fatal(err)
	}
	lib := onDemandLibrary(t, root, shelf, recordList{watch: map[string]int{}})
	lib.Drives = usb.places
	ctx := context.Background()
	lib.scan(ctx)
	lib.convert(ctx, lib.next())

	onDrive := "/Videos/Courage the Cowardly Dog (1999)/Courage the Cowardly Dog (1999).mkv"
	itemAt(t, lib, onDrive)
	itemAt(t, lib, "/Videos/Film/Film.mp4")
	if _, err := os.Stat(filepath.Join(usb.downloads, "Courage.the.Cowardly.Dog.1999.1080p.WEB-DL")); !os.IsNotExist(err) {
		t.Fatalf("the download folder on the drive is still there: %v", err)
	}
	if _, err := os.Stat(usb.downloads); err != nil {
		t.Fatalf("the drive's download folder itself was removed: %v", err)
	}

	// The run loop writes down what is still to be converted after each
	// video it files.
	lib.saveNotes()

	// Unplugged, its videos leave the library, and the rest stay.
	usb.plugged = false
	lib.scan(ctx)
	if got := statuses(lib); got[onDrive] != "" || got["/Videos/Film/Film.mp4"] != Ready {
		t.Fatalf("with the drive unplugged: %+v", got)
	}
	// Plugged in again, they are back, still waiting to be converted.
	usb.plugged = true
	lib.scan(ctx)
	if item := itemAt(t, lib, onDrive); item.Status != Ready || !item.Convert || len(item.Changes) == 0 {
		t.Fatalf("the video back from the drive: %+v", item)
	}
}

func TestWithTheChosenDriveAwayNewVideosStayOnTheDevice(t *testing.T) {
	needFFmpeg(t)
	root, shelf := t.TempDir(), t.TempDir()
	usb := newDrive(t)
	usb.target = true
	usb.plugged = false
	makeSample(t, filepath.Join(root, "Courage.the.Cowardly.Dog.1999.1080p.WEB-DL", "Courage.the.Cowardly.Dog.1999.1080p.WEB-DL.mkv"), false)
	lib := onDemandLibrary(t, root, shelf, recordList{watch: map[string]int{}})
	lib.Drives = usb.places
	ctx := context.Background()
	lib.scan(ctx)
	lib.convert(ctx, lib.next())
	name := filepath.Join("Courage the Cowardly Dog (1999)", "Courage the Cowardly Dog (1999).mkv")
	if _, err := os.Stat(filepath.Join(shelf, name)); err != nil {
		t.Fatalf("the video is not on the device: %v", err)
	}
}

func TestAVideoOnTheDeviceIsConvertedWhereItIs(t *testing.T) {
	needFFmpeg(t)
	root, shelf := t.TempDir(), t.TempDir()
	usb := newDrive(t)
	makeSample(t, filepath.Join(root, "Courage.the.Cowardly.Dog.1999.1080p.WEB-DL", "Courage.the.Cowardly.Dog.1999.1080p.WEB-DL.mkv"), false)
	lib := onDemandLibrary(t, root, shelf, recordList{watch: map[string]int{}})
	lib.Drives = usb.places
	ctx := context.Background()
	lib.scan(ctx)
	lib.convert(ctx, lib.next())

	// The drive is chosen afterwards: a conversion of a video that is
	// already saved stays beside it.
	usb.target = true
	mkv := "/Videos/Courage the Cowardly Dog (1999)/Courage the Cowardly Dog (1999).mkv"
	lib.scan(ctx)
	if _, err := lib.Convert(ctx, mkv, false); err != nil {
		t.Fatal(err)
	}
	lib.convert(ctx, lib.next())
	mp4 := filepath.Join(shelf, "Courage the Cowardly Dog (1999)", "Courage the Cowardly Dog (1999).mp4")
	if _, err := os.Stat(mp4); err != nil {
		t.Fatalf("the conversion is not beside the original: %v", err)
	}
	entries, _ := os.ReadDir(usb.shelf)
	for _, e := range entries {
		if !strings.HasPrefix(e.Name(), ".") {
			t.Fatalf("something was saved on the drive: %s", e.Name())
		}
	}
}

func TestPostersAreFoundOnADrive(t *testing.T) {
	root, shelf := t.TempDir(), t.TempDir()
	usb := newDrive(t)
	film := filepath.Join(usb.shelf, "Film")
	if err := os.MkdirAll(film, 0o755); err != nil {
		t.Fatal(err)
	}
	for name, body := range map[string]string{"Film.mp4": "video", "poster.jpg": "art"} {
		if err := os.WriteFile(filepath.Join(film, name), []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	lib := New(root, "/Videos", t.TempDir())
	lib.Shelf = shelf
	lib.Drives = usb.places
	lib.scan(context.Background())
	item := itemAt(t, lib, "/Videos/Film/Film.mp4")
	if item.Poster != "/Videos/Film/poster.jpg" {
		t.Fatalf("poster = %q", item.Poster)
	}
	if got, err := lib.Poster(item.Poster); err != nil || got != filepath.Join(film, "poster.jpg") {
		t.Fatalf("Poster = %q, %v", got, err)
	}
	if _, err := lib.Poster("/Videos/../../etc/passwd.jpg"); err == nil {
		t.Fatal("a poster outside the shelves was served")
	}
}
