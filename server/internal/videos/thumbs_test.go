package videos

import (
	"context"
	"fmt"
	"image"
	"image/color"
	"image/jpeg"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// poster writes a JPEG of w by h pixels, with enough in it to be of some size.
func poster(t *testing.T, path string, w, h int) {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			img.Set(x, y, color.RGBA{uint8(x * 7), uint8(y * 3), uint8(x ^ y), 255})
		}
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	f, err := os.Create(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	if err := jpeg.Encode(f, img, &jpeg.Options{Quality: 90}); err != nil {
		t.Fatal(err)
	}
}

func sizeOf(t *testing.T, path string) (w, h int, bytes int64) {
	t.Helper()
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	facts, _, err := image.DecodeConfig(f)
	if err != nil {
		t.Fatal(err)
	}
	info, _ := f.Stat()
	return facts.Width, facts.Height, info.Size()
}

func TestAListGetsASmallCopyOfAPoster(t *testing.T) {
	shelf := t.TempDir()
	lib := New(t.TempDir(), "/Videos", "")
	lib.Shelf, lib.Thumbs = shelf, t.TempDir()
	big := filepath.Join(shelf, "Heat (1995)", "Heat (1995).jpg")
	poster(t, big, 780, 1170)
	_, _, whole := sizeOf(t, big)

	thumb, err := lib.Thumb("/Videos/Heat (1995)/Heat (1995).jpg")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(thumb, lib.Thumbs) {
		t.Fatalf("the small copy is at %s, not with the others", thumb)
	}
	if w, h, small := sizeOf(t, thumb); w != 400 || h != 600 || small*2 > whole {
		t.Fatalf("the small copy is %d by %d and %d bytes of %d", w, h, small, whole)
	}
	// Nothing was written beside the video.
	if names, _ := os.ReadDir(filepath.Dir(big)); len(names) != 1 {
		t.Fatalf("the video's folder holds %v", names)
	}

	// It is made once, and again when the poster is another one.
	first, _ := os.Stat(thumb)
	if again, err := lib.Thumb("/Videos/Heat (1995)/Heat (1995).jpg"); err != nil || again != thumb {
		t.Fatalf("asked again: %q, %v", again, err)
	}
	if second, _ := os.Stat(thumb); !second.ModTime().Equal(first.ModTime()) {
		t.Fatal("the small copy was made again though the poster is as it was")
	}
	poster(t, big, 500, 1000)
	later := time.Now().Add(time.Hour)
	if err := os.Chtimes(big, later, later); err != nil {
		t.Fatal(err)
	}
	if _, err := lib.Thumb("/Videos/Heat (1995)/Heat (1995).jpg"); err != nil {
		t.Fatal(err)
	}
	if w, h, _ := sizeOf(t, thumb); w != 300 || h != 600 {
		t.Fatalf("after a new poster the small copy is %d by %d", w, h)
	}

	// A picture that is small already is sent as it is, and one that is no
	// picture of the library's is not sent at all.
	small := filepath.Join(shelf, "Show", "Show S01E01.jpg")
	poster(t, small, 320, 180)
	if got, err := lib.Thumb("/Videos/Show/Show S01E01.jpg"); err != nil || got != small {
		t.Fatalf("a small picture: %q, %v", got, err)
	}
	if _, err := lib.Thumb("/Videos/Nothing.jpg"); err == nil {
		t.Fatal("a picture that is not there was answered with")
	}
}

func TestSmallCopiesAreMadeAheadABatchAtATime(t *testing.T) {
	shelf := t.TempDir()
	lib := New(t.TempDir(), "/Videos", "")
	lib.Shelf, lib.Thumbs = shelf, t.TempDir()
	const films = thumbsInAPass + 5
	for n := 0; n < films; n++ {
		name := fmt.Sprintf("Film %02d (2001)", n)
		poster(t, filepath.Join(shelf, name, name+".jpg"), 620, 930)
		virtual := "/Videos/" + name + "/" + name
		lib.entries[virtual+".mp4"] = &entry{Item: Item{Path: virtual + ".mp4", Status: Ready, Poster: virtual + ".jpg"}}
	}
	// A still that is small already is looked at and left as it is.
	poster(t, filepath.Join(shelf, "Show", "Show S01E01.jpg"), 320, 180)
	lib.entries["/Videos/Show/Show S01E01.mp4"] = &entry{Item: Item{Path: "/Videos/Show/Show S01E01.mp4", Status: Ready, Poster: "/Videos/Show/Show S01E01.jpg"}}

	made := func() int {
		names, _ := os.ReadDir(lib.Thumbs)
		return len(names)
	}
	if more := lib.makeThumbs(context.Background()); !more || made() != thumbsInAPass {
		t.Fatalf("the first pass made %d and said more=%v", made(), more)
	}
	if more := lib.makeThumbs(context.Background()); more || made() != films {
		t.Fatalf("the second pass left %d of %d made and said more=%v", made(), films, more)
	}
	// With all made there is nothing left to look at.
	lib.shrinking.Lock()
	defer lib.shrinking.Unlock()
	if more := lib.makeThumbs(context.Background()); more {
		t.Fatal("a pass with nothing to make said there was more")
	}
}
