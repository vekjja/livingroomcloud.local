package music

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func TestLyricsAreReadWithTheirTimes(t *testing.T) {
	timed := readLyrics("\ufeff[ar:Low]\n[00:12.50]Sunflower\n[00:20.5][01:02.05]Again\n[00:16]\n")
	want := []LyricLine{{12500, "Sunflower"}, {16000, ""}, {20500, "Again"}, {62050, "Again"}}
	if len(timed.Lines) != len(want) {
		t.Fatalf("lines = %+v", timed.Lines)
	}
	for i, line := range want {
		if timed.Lines[i] != line {
			t.Errorf("line %d = %+v, want %+v", i, timed.Lines[i], line)
		}
	}
	if timed.Text != "Sunflower\n\nAgain\nAgain" {
		t.Errorf("text = %q", timed.Text)
	}
	plain := readLyrics("One line\r\nand another\n")
	if len(plain.Lines) != 0 || plain.Text != "One line\nand another" {
		t.Errorf("plain = %+v", plain)
	}
}

// The words are looked for beside the song, and then at the web, once.
func TestLyricsAreLookedForBesideTheSongAndThenAsked(t *testing.T) {
	root, data := t.TempDir(), t.TempDir()
	beside := filepath.Join(root, "Low", "Things We Lost", "03 sunflower.mp3")
	asked := filepath.Join(root, "Drake - Best I Ever Had.mp3")
	put(t, beside, tagged(t, nil, 0))
	put(t, filepath.Join(root, "Low", "Things We Lost", "03 sunflower.lrc"), []byte("[00:01.00]When they found your body"))
	put(t, asked, tagged(t, nil, 0))

	questions := []string{}
	web := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		questions = append(questions, r.URL.Path+"?"+r.URL.Query().Get("artist_name")+"/"+r.URL.Query().Get("track_name"))
		if r.URL.Path == "/get" {
			http.NotFound(w, r)
			return
		}
		// The second is as long as the song, and is the one that is taken.
		_, _ = w.Write([]byte(`[{"duration": 240, "plainLyrics": "another recording", "syncedLyrics": "[00:05.00]another recording"},
			{"duration": 1, "plainLyrics": "You know a lot of girls", "syncedLyrics": "[00:00.50]You know a lot of girls"}]`))
	}))
	defer web.Close()
	was := lyricsEndpoint
	lyricsEndpoint = web.URL
	defer func() { lyricsEndpoint = was }()

	l := opened(t, root, data)
	looked(l)
	ctx := context.Background()

	got, err := l.Lyrics(ctx, beside)
	if err != nil || got.From != "file" || len(got.Lines) != 1 || got.Lines[0].At != 1000 {
		t.Fatalf("the words beside the song: %+v, %v", got, err)
	}
	if len(questions) != 0 {
		t.Fatalf("the web was asked about a song that has its words: %v", questions)
	}

	// Without leave to ask, nobody is asked.
	if got, err := l.Lyrics(ctx, asked); err != nil || got.has() || len(questions) != 0 {
		t.Fatalf("asked without leave: %+v, %v, %v", got, err, questions)
	}
	l.Lookup = true
	got, err = l.Lyrics(ctx, asked)
	if err != nil || got.From != "web" || got.Text != "You know a lot of girls" || len(got.Lines) != 1 {
		t.Fatalf("the words from the web: %+v, %v", got, err)
	}
	first := len(questions)
	if first != 2 || questions[1] != "/search?Drake/Best I Ever Had" {
		t.Fatalf("the web was asked %v", questions)
	}
	// The answer was kept, also for a library that has just started.
	again := opened(t, root, data)
	looked(again)
	if got, err := again.Lyrics(ctx, asked); err != nil || got.Text != "You know a lot of girls" || len(questions) != first {
		t.Fatalf("asked again: %+v, %v, %v", got, err, questions)
	}

	// Only the library's own songs are read.
	if _, err := l.Lyrics(ctx, filepath.Join(root, "notes.txt")); !os.IsNotExist(err) {
		t.Errorf("a file that is no song: %v", err)
	}
}
