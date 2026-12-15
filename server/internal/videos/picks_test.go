package videos

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// The owner picks which copy of a video to watch, and the pick is kept for
// the next start.
func TestThePickedCopyIsTheOneListed(t *testing.T) {
	f := newYourFolder(t)
	sized := func(name string, size int) string {
		path := f.write(t, name)
		if err := os.WriteFile(path, []byte(strings.Repeat("x", size)), 0o644); err != nil {
			t.Fatal(err)
		}
		return path
	}
	small := sized("Drive A/Movies/Heat (1995)/Heat (1995).mkv", 30)
	sharp := sized("Drive B/Movies/Heat.1995.2160p.BluRay.x265/Heat.1995.2160p.BluRay.x265.mkv", 70)
	alone := sized("Drive A/Movies/Ronin (1998)/Ronin (1998).mkv", 30)
	f.lib.Picks = filepath.Join(t.TempDir(), "picked-copies.json")
	f.lib.scan(context.Background())

	listed := func(want, spare string) {
		t.Helper()
		items := f.items()
		if got := items[want]; got.CopyOf != "" || len(got.Copies) != 1 || got.Copies[0].Path != spare {
			t.Errorf("%s is not the one listed: %+v", filepath.Base(want), got)
		}
		if got := items[spare].CopyOf; got != want {
			t.Errorf("%s is a copy of %q", filepath.Base(spare), got)
		}
	}
	listed(sharp, small)
	if err := f.lib.Pick(small); err != nil {
		t.Fatal(err)
	}
	listed(small, sharp)
	if err := f.lib.Pick(alone); !errors.Is(err, ErrNoCopies) {
		t.Errorf("picking a video that is here once: %v", err)
	}

	// A new start reads the pick again.
	again := New(t.TempDir(), "/Videos", "")
	again.Shelf, again.Art, again.InPlace, again.OnDemand, again.Settle = f.lib.Shelf, f.lib.Art, true, true, 0
	again.Drives, again.Picks = f.lib.Drives, f.lib.Picks
	f.lib = again
	f.lib.scan(context.Background())
	listed(small, sharp)

	// Picking the other copy takes the place of the first pick.
	if err := f.lib.Pick(sharp); err != nil {
		t.Fatal(err)
	}
	listed(sharp, small)
	if picks := f.lib.pickedNow(); len(picks) != 1 {
		t.Errorf("picks are %v", picks)
	}

	// Where the video was left is forgotten for both copies, whichever of
	// them it was left on. Another video's place stays.
	watch := map[string]int{small: 996, sharp: 40, alone: 7}
	f.lib.Catalog = recordList{watch: watch}
	if err := f.lib.RememberWatch(context.Background(), sharp, 0); err != nil {
		t.Fatal(err)
	}
	if len(watch) != 1 || watch[alone] != 7 {
		t.Errorf("after taking the video out of what to continue: %v", watch)
	}
	f.lib.Catalog = nil

	// A pick follows its file, and is forgotten with it.
	f.lib.moved(sharp, sharp+".moved")
	if _, ok := f.lib.pickedNow()[sharp+".moved"]; !ok {
		t.Errorf("the pick did not follow its file: %v", f.lib.pickedNow())
	}
	f.lib.movePick(sharp+".moved", sharp)
	if err := f.lib.Delete(context.Background(), sharp); err != nil {
		t.Fatal(err)
	}
	if picks := f.lib.pickedNow(); len(picks) != 0 {
		t.Errorf("picks are %v after the picked copy was deleted", picks)
	}
	if got := f.items()[small]; got.CopyOf != "" || len(got.Copies) != 0 {
		t.Errorf("the copy that is left is %+v", got)
	}
}
