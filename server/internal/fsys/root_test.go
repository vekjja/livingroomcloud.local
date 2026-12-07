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

// An admin who asks for hidden names gets them, to tidy up what a computer
// or a camera left on a drive. The keys and passwords stay out of reach.
func TestHiddenNamesForAnAdminLeaveTheSecretsOut(t *testing.T) {
	r, home, _, usb := machine(t)
	data := filepath.Join(home, "server-data")
	r.Secret = []string{data}
	write(t, filepath.Join(usb, ".Trashes", "old.mkv"), "x")
	write(t, filepath.Join(usb, "._film.mkv"), "x")
	write(t, filepath.Join(home, ".bashrc"), "x")
	write(t, filepath.Join(home, ".ssh", "id_ed25519"), "key")
	write(t, filepath.Join(home, ".livingroom", "config.json"), "{}")
	write(t, filepath.Join(home, ".livingroomcloud.config"), "{}")
	write(t, filepath.Join(home, "server", "livingroomcloud.config"), "{}")
	write(t, filepath.Join(home, "project", ".git-credentials"), "x")
	write(t, filepath.Join(data, "config.json"), "{}")
	if err := os.Symlink(filepath.Join(home, ".ssh"), filepath.Join(home, "keys")); err != nil {
		t.Fatal(err)
	}
	all := r.WithHidden()

	names := func(dir string) string {
		t.Helper()
		listed, err := all.List(dir)
		if err != nil {
			t.Fatal(err)
		}
		var out []string
		for _, entry := range listed {
			if entry.Hidden != strings.HasPrefix(entry.Name, ".") {
				t.Errorf("%s: hidden is %v", entry.Name, entry.Hidden)
			}
			out = append(out, entry.Name)
		}
		return strings.Join(out, " ")
	}
	if got := names(usb); got != ".Trashes ._film.mkv" {
		t.Errorf("the drive lists %q", got)
	}
	if got := names(home); got != "Music project server .bashrc" {
		t.Errorf("home lists %q", got)
	}
	if got := names(filepath.Join(home, "server")); got != "" {
		t.Errorf("the server's folder lists %q", got)
	}
	if _, err := all.Resolve(filepath.Join(usb, ".Trashes", "old.mkv")); err != nil {
		t.Errorf("a hidden file on the drive: %v", err)
	}
	for _, p := range []string{
		filepath.Join(home, ".ssh"),
		filepath.Join(home, ".ssh", "id_ed25519"),
		filepath.Join(home, ".livingroom", "config.json"),
		filepath.Join(home, ".livingroomcloud.config"),
		filepath.Join(home, "server", "livingroomcloud.config"),
		filepath.Join(home, "project", ".git-credentials"),
		filepath.Join(data, "config.json"),
		data,
	} {
		if got, err := all.Resolve(p); Code(err) != "invalid_path" {
			t.Errorf("%q resolved to %q", p, got)
		}
	}
	if err := all.Mkdir(home, ".ssh"); Code(err) != "invalid_name" {
		t.Errorf("made .ssh: %v", err)
	}
	if err := all.Rename(filepath.Join(home, ".bashrc"), ".netrc"); Code(err) != "invalid_name" {
		t.Errorf("renamed to .netrc: %v", err)
	}
	if err := all.Rename(filepath.Join(home, ".bashrc"), ".profile"); err != nil {
		t.Errorf("renamed a hidden file: %v", err)
	}
	if err := all.Delete(filepath.Join(usb, ".Trashes")); err != nil {
		t.Errorf("deleted a hidden folder: %v", err)
	}
	// Without the asking, nothing has changed.
	if _, err := r.Resolve(filepath.Join(usb, "._film.mkv")); Code(err) != "invalid_path" {
		t.Errorf("a hidden file was reached without asking: %v", err)
	}
}

func TestMove(t *testing.T) {
	r, home, music, usb := machine(t)
	write(t, filepath.Join(home, "film.mkv"), "film")
	write(t, filepath.Join(home, "Films", "other.mkv"), "other")
	write(t, filepath.Join(home, "Shows", "a", "e1.mkv"), "e1")
	write(t, filepath.Join(home, "Films", "taken.txt"), "theirs")
	write(t, filepath.Join(home, "taken.txt"), "mine")
	write(t, filepath.Join(home, ".hidden", "x"), "x")
	films := filepath.Join(home, "Films")
	plain := r.Plain()

	if err := plain.Move(filepath.Join(home, "film.mkv"), films); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(films, "film.mkv")); err != nil {
		t.Errorf("the file did not arrive: %v", err)
	}
	// A folder moves with what is in it, also up to the disk itself.
	if err := plain.Move(filepath.Join(home, "Shows", "a"), home); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(home, "a", "e1.mkv")); err != nil {
		t.Errorf("the folder did not arrive whole: %v", err)
	}
	// Where it already is, there is nothing to do.
	if err := plain.Move(filepath.Join(films, "film.mkv"), films); err != nil {
		t.Errorf("moving to its own folder: %v", err)
	}
	for _, c := range []struct{ name, from, to, want string }{
		{"onto a file of that name", filepath.Join(home, "taken.txt"), films, "exists"},
		{"into itself", films, films, "into_itself"},
		{"into a folder inside it", filepath.Join(home, "Shows"), filepath.Join(home, "Shows", "deeper"), "invalid_path"},
		{"into a file", filepath.Join(home, "taken.txt"), filepath.Join(films, "other.mkv"), "invalid_path"},
		{"a library", music, films, "protected"},
		{"a disk", usb, films, "protected"},
		{"out of the disks", filepath.Join(home, "taken.txt"), filepath.Dir(home), "invalid_path"},
		{"into a hidden folder", filepath.Join(home, "taken.txt"), filepath.Join(home, ".hidden"), "invalid_path"},
		{"what is not there", filepath.Join(home, "nothing"), films, "file_open_failed"},
	} {
		if err := plain.Move(c.from, c.to); Code(err) != c.want {
			t.Errorf("%s: got %q, want %q", c.name, Code(err), c.want)
		}
	}
	if err := os.MkdirAll(filepath.Join(home, "Shows", "deeper"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := plain.Move(filepath.Join(home, "Shows"), filepath.Join(home, "Shows", "deeper")); Code(err) != "into_itself" {
		t.Errorf("into a folder inside it: %v", err)
	}
	if body, _ := os.ReadFile(filepath.Join(films, "taken.txt")); string(body) != "theirs" {
		t.Errorf("the file that was there is now %q", body)
	}
	if err := r.WithHidden().Move(filepath.Join(home, "taken.txt"), filepath.Join(home, ".hidden")); err != nil {
		t.Errorf("into a hidden folder, with hidden names: %v", err)
	}
}

// Renaming used to replace whatever had the new name.
func TestRenameDoesNotReplace(t *testing.T) {
	r, home, _, _ := machine(t)
	write(t, filepath.Join(home, "a.txt"), "a")
	write(t, filepath.Join(home, "b.txt"), "b")
	if err := r.Rename(filepath.Join(home, "a.txt"), "b.txt"); Code(err) != "exists" {
		t.Errorf("got %v", err)
	}
	if body, _ := os.ReadFile(filepath.Join(home, "b.txt")); string(body) != "b" {
		t.Errorf("b.txt is now %q", body)
	}
}
