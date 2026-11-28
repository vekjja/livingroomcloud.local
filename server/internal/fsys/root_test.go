package fsys

import (
	"os"
	"path/filepath"
	"testing"
)

func TestResolveStaysInsideRoot(t *testing.T) {
	root := t.TempDir()
	r := &Roots{LFS: root}
	if _, err := r.Resolve("lfs", "/../../etc/passwd"); err != nil {
		t.Fatal(err)
	}
	full, err := r.Resolve("lfs", "/../../etc/passwd")
	if err != nil {
		t.Fatal(err)
	}
	abs, err := filepath.Abs(root)
	if err != nil {
		t.Fatal(err)
	}
	rel, err := filepath.Rel(abs, full)
	if err != nil || len(rel) >= 2 && rel[:2] == ".." {
		t.Fatalf("escaped root: %s", full)
	}
	if _, err := r.Resolve("nope", "/music"); Code(err) != "invalid_path" {
		t.Fatalf("got %v", err)
	}
}

func TestListAndMutate(t *testing.T) {
	dir := t.TempDir()
	r := &Roots{Libraries: []Library{{
		Name:    "Music",
		Path:    filepath.Join(dir, "Music"),
		Aliases: []string{"music"},
	}}}
	if err := r.Prepare(); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "Music", "a.mp3"), []byte("hi"), 0o644); err != nil {
		t.Fatal(err)
	}
	rootEntries, err := r.List("sd", "/")
	if err != nil || len(rootEntries) != 1 || rootEntries[0].Name != "Music" {
		t.Fatalf("libraries = %#v %v", rootEntries, err)
	}
	files, err := r.List("sd", "/music")
	if err != nil {
		t.Fatal(err)
	}
	if len(files) != 1 || files[0].Name != "a.mp3" || files[0].IsDirectory || files[0].Path != "/Music/a.mp3" {
		t.Fatalf("files = %#v", files)
	}
	if err := r.Mkdir("sd", "/music", "more"); err != nil {
		t.Fatal(err)
	}
	if err := r.Rename("sd", "/music/a.mp3", "b.mp3"); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(dir, "Music", "b.mp3")); err != nil {
		t.Fatal(err)
	}
	if err := r.Delete("sd", "/"); Code(err) != "protected" {
		t.Fatalf("root delete: %v", err)
	}
	if err := r.Delete("sd", "/music/b.mp3"); err != nil {
		t.Fatal(err)
	}
}

func TestListRecursiveIncludesNestedAudio(t *testing.T) {
	dir := t.TempDir()
	root := filepath.Join(dir, "Music")
	nested := filepath.Join(root, "Album")
	if err := os.MkdirAll(nested, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "top.mp3"), []byte("a"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(nested, "nested.mp3"), []byte("b"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(nested, "note.txt"), []byte("c"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(root, ".hidden"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, ".hidden", "secret.mp3"), []byte("d"), 0o644); err != nil {
		t.Fatal(err)
	}
	r := &Roots{Libraries: []Library{{Name: "Music", Path: root, Aliases: []string{"music"}}}}
	files, err := r.ListRecursive("sd", "/music", []string{".mp3"})
	if err != nil {
		t.Fatal(err)
	}
	if len(files) != 2 || files[0].Path != "/Music/Album/nested.mp3" || files[1].Path != "/Music/top.mp3" {
		t.Fatalf("files = %#v", files)
	}
}
