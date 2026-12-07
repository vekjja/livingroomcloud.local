package fsys

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// machine is a home disk with a Music library inside it and a USB drive.
func machine(t *testing.T) (r *Roots, home, music, usb string) {
	t.Helper()
	base, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	home = filepath.Join(base, "home")
	music = filepath.Join(home, "Music")
	usb = filepath.Join(base, "usb")
	for _, dir := range []string{music, usb, filepath.Join(base, "elsewhere")} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	r = &Roots{Libraries: []Library{{Name: "Music", Path: music, Aliases: []string{"music"}}}}
	r.SetVolumes([]Volume{{Name: "Home", Path: home, Home: true}, {Name: "USB", Path: usb}})
	return r, home, music, usb
}

func write(t *testing.T, path, body string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestResolveKeepsToTheDisksAndLibraries(t *testing.T) {
	r, home, music, usb := machine(t)
	for _, good := range []string{home, filepath.Join(home, "Documents", "a.txt"), usb, filepath.Join(music, "a.mp3")} {
		if got, err := r.Resolve(good); err != nil || got != good {
			t.Errorf("%s = %q %v", good, got, err)
		}
	}
	outside := filepath.Join(filepath.Dir(home), "elsewhere", "x")
	for _, bad := range []string{"", "/", "/etc/passwd", outside, home + "/../elsewhere/x", home + "x", "a\x00b"} {
		if got, err := r.Resolve(bad); Code(err) != "invalid_path" {
			t.Errorf("%q resolved to %q (%v)", bad, got, err)
		}
	}
}

func TestResolveAcceptsALibraryByName(t *testing.T) {
	r, _, music, _ := machine(t)
	cases := map[string]string{
		"/Music":             music,
		"/music":             music,
		"/music/Album/a.mp3": filepath.Join(music, "Album", "a.mp3"),
		"Music/a.mp3":        filepath.Join(music, "a.mp3"),
	}
	for in, want := range cases {
		if got, err := r.Resolve(in); err != nil || got != want {
			t.Errorf("%q = %q %v, want %q", in, got, err, want)
		}
	}
	// The name does not let a path climb out of the library.
	if got, err := r.Resolve("/Music/../../elsewhere"); err == nil {
		t.Errorf("climbed out to %q", got)
	}
	if _, err := r.Resolve("/Photos/a.jpg"); Code(err) != "invalid_path" {
		t.Errorf("unknown library: %v", err)
	}
}

// The server keeps its settings, with the sign-in password, in a hidden
// folder of the home disk. The dashboard must not be able to read it.
func TestHiddenNamesCannotBeReached(t *testing.T) {
	r, home, music, _ := machine(t)
	write(t, filepath.Join(home, ".livingroom", "config.json"), "{}")
	write(t, filepath.Join(home, ".ssh", "id_ed25519"), "key")
	write(t, filepath.Join(music, ".cache", "a.mp3"), "a")
	for _, p := range []string{
		filepath.Join(home, ".livingroom", "config.json"),
		filepath.Join(home, ".livingroom"),
		filepath.Join(home, ".ssh", "id_ed25519"),
		"/Music/.cache/a.mp3",
		filepath.Join(home, "Documents", ".env"),
	} {
		if got, err := r.Resolve(p); Code(err) != "invalid_path" {
			t.Errorf("%q resolved to %q", p, got)
		}
	}
	listed, err := r.List(home)
	if err != nil {
		t.Fatal(err)
	}
	for _, entry := range listed {
		if entry.Name == ".livingroom" || entry.Name == ".ssh" {
			t.Errorf("listed %q", entry.Name)
		}
	}
	if err := r.Mkdir(home, ".ssh2"); Code(err) != "invalid_name" {
		t.Errorf("made a hidden folder: %v", err)
	}
	write(t, filepath.Join(home, "notes.txt"), "n")
	if err := r.Rename(filepath.Join(home, "notes.txt"), ".profile"); Code(err) != "invalid_name" {
		t.Errorf("renamed to a hidden name: %v", err)
	}
}

func TestListShowsDisksThenRealPaths(t *testing.T) {
	r, home, music, usb := machine(t)
	write(t, filepath.Join(music, "a.mp3"), "hi")
	write(t, filepath.Join(music, "Album", "b.mp3"), "there")

	disks, err := r.List("/")
	if err != nil || len(disks) != 2 || disks[0].Path != home || !disks[0].Home || disks[1].Path != usb {
		t.Fatalf("disks = %#v %v", disks, err)
	}
	// A library listed by its short name comes back with real paths.
	files, err := r.List("/music")
	if err != nil {
		t.Fatal(err)
	}
	if len(files) != 2 || !files[0].IsDirectory || files[0].Path != filepath.Join(music, "Album") {
		t.Fatalf("files = %#v", files)
	}
	if files[1].Name != "a.mp3" || files[1].Size != 2 || files[1].Path != filepath.Join(music, "a.mp3") || files[1].Modified == 0 {
		t.Fatalf("file = %#v", files[1])
	}
	missing, err := r.List(filepath.Join(home, "nothing-here"))
	if err != nil || len(missing) != 0 {
		t.Fatalf("missing folder = %#v %v", missing, err)
	}
	if _, err := r.List(filepath.Join(music, "a.mp3")); Code(err) != "invalid_path" {
		t.Fatalf("listed a file: %v", err)
	}
}

func TestListFollowsLinksOnlyOntoTheDisks(t *testing.T) {
	r, home, _, usb := machine(t)
	write(t, filepath.Join(usb, "film.mp4"), "movie")
	if err := os.Symlink(filepath.Join(usb, "film.mp4"), filepath.Join(home, "film.mp4")); err != nil {
		t.Skip("no symlinks here")
	}
	if err := os.Symlink(filepath.Join(filepath.Dir(home), "elsewhere"), filepath.Join(home, "out")); err != nil {
		t.Fatal(err)
	}
	listed, err := r.List(home)
	if err != nil {
		t.Fatal(err)
	}
	names := map[string]int64{}
	for _, entry := range listed {
		names[entry.Name] = entry.Size
	}
	if names["film.mp4"] != 5 {
		t.Errorf("link onto another disk: %#v", listed)
	}
	if _, ok := names["out"]; ok {
		t.Errorf("a link that leaves the disks was listed")
	}
}

func TestMutate(t *testing.T) {
	r, home, music, usb := machine(t)
	write(t, filepath.Join(music, "a.mp3"), "hi")
	if err := r.Mkdir("/music", "more"); err != nil {
		t.Fatal(err)
	}
	if err := r.Mkdir(music, "bad/name"); Code(err) != "invalid_name" {
		t.Fatalf("slash in a name: %v", err)
	}
	if err := r.Rename(filepath.Join(music, "a.mp3"), "b.mp3"); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(music, "b.mp3")); err != nil {
		t.Fatal(err)
	}
	// Disks and library folders themselves stay.
	for _, root := range []string{home, usb, music, "/Music"} {
		if err := r.Delete(root); Code(err) != "protected" {
			t.Errorf("deleted %s: %v", root, err)
		}
		if err := r.Rename(root, "gone"); Code(err) != "protected" {
			t.Errorf("renamed %s: %v", root, err)
		}
	}
	if err := r.Delete("/music/b.mp3"); err != nil {
		t.Fatal(err)
	}
	if err := r.Delete(filepath.Join(music, "more")); err != nil {
		t.Fatal(err)
	}
	if err := r.Delete(filepath.Join(music, "b.mp3")); Code(err) != "file_open_failed" {
		t.Fatalf("deleted a missing file: %v", err)
	}
}

func TestListRecursiveIncludesNestedAudio(t *testing.T) {
	r, _, music, _ := machine(t)
	write(t, filepath.Join(music, "top.mp3"), "a")
	write(t, filepath.Join(music, "Album", "nested.mp3"), "b")
	write(t, filepath.Join(music, "Album", "note.txt"), "c")
	write(t, filepath.Join(music, ".hidden", "secret.mp3"), "d")
	files, err := r.ListRecursive("/music", []string{".mp3"})
	if err != nil {
		t.Fatal(err)
	}
	if len(files) != 2 || files[0].Path != filepath.Join(music, "Album", "nested.mp3") || files[1].Path != filepath.Join(music, "top.mp3") {
		t.Fatalf("files = %#v", files)
	}
	all, err := r.ListRecursive(music, nil)
	if err != nil || len(all) != 3 {
		t.Fatalf("all = %#v %v", all, err)
	}
	empty, err := r.ListRecursive(filepath.Join(music, "nope"), nil)
	if err != nil || empty == nil || len(empty) != 0 {
		t.Fatalf("missing folder = %#v %v", empty, err)
	}
}

// Listings are sorted without regard to case, folders first in a folder.
func TestListingsSortWithoutRegardToCase(t *testing.T) {
	r, _, music, _ := machine(t)
	for _, name := range []string{"banana.mp3", "Apple.mp3", "cherry.MP3", "apple 2.mp3", "Zed/one.mp3", "alpha/Two.mp3", "alpha/one.mp3"} {
		write(t, filepath.Join(music, filepath.FromSlash(name)), "x")
	}
	listed, err := r.List(music)
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, e := range listed {
		names = append(names, e.Name)
	}
	if got, want := strings.Join(names, "|"), "alpha|Zed|apple 2.mp3|Apple.mp3|banana.mp3|cherry.MP3"; got != want {
		t.Fatalf("folder = %s, want %s", got, want)
	}
	all, err := r.ListRecursive(music, []string{".mp3"})
	if err != nil {
		t.Fatal(err)
	}
	names = names[:0]
	for _, e := range all {
		rel, _ := filepath.Rel(music, e.Path)
		names = append(names, filepath.ToSlash(rel))
	}
	if got, want := strings.Join(names, "|"), "alpha/one.mp3|alpha/Two.mp3|apple 2.mp3|Apple.mp3|banana.mp3|cherry.MP3|Zed/one.mp3"; got != want {
		t.Fatalf("every song = %s, want %s", got, want)
	}
}
