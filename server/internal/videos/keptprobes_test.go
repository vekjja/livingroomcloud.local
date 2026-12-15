package videos

import (
	"context"
	"encoding/json"
	"math"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// What ffprobe said about a video is kept for the next start. A file that
// changed is asked about again, and one that is gone is forgotten.
func TestAStartDoesNotAskAboutEachVideoAgain(t *testing.T) {
	needFFmpeg(t)
	root := t.TempDir()
	film := filepath.Join(root, "Heat (1995)", "Heat (1995).mkv")
	gone := filepath.Join(root, "Ronin (1998)", "Ronin (1998).mkv")
	makeSample(t, film, false)
	makeSample(t, gone, false)
	hourAgo := time.Now().Add(-time.Hour)
	for _, path := range []string{film, gone} {
		if err := os.Chtimes(path, hourAgo, hourAgo); err != nil {
			t.Fatal(err)
		}
	}
	file := filepath.Join(t.TempDir(), "video-probes.json")
	start := func() *Library {
		lib := New(root, "/Videos", "")
		lib.InPlace, lib.OnDemand, lib.Probes = true, true, file
		lib.scan(context.Background())
		return lib
	}
	length := func(lib *Library) float64 {
		for _, item := range lib.Items() {
			if item.Path == "/Videos/Heat (1995)/Heat (1995).mkv" {
				return item.Duration
			}
		}
		t.Fatal("the film is not listed")
		return 0
	}
	read := func() keptProbes {
		var kept keptProbes
		body, err := os.ReadFile(file)
		if err == nil {
			err = json.Unmarshal(body, &kept)
		}
		if err != nil {
			t.Fatal(err)
		}
		return kept
	}
	// The kept answer says something that ffprobe would not, so a start
	// that reads it can be told from one that asks.
	tamper := func(kept keptProbes) {
		var answer map[string]any
		if err := json.Unmarshal(kept.Files[film].Answer, &answer); err != nil {
			t.Fatal(err)
		}
		answer["format"].(map[string]any)["duration"] = "1234.000000"
		changed, _ := json.Marshal(answer)
		kept.Files[film] = keptProbe{Stamp: kept.Files[film].Stamp, Answer: changed}
		if err := writeProbes(file, kept); err != nil {
			t.Fatal(err)
		}
	}
	near := func(got, want float64) bool { return math.Abs(got-want) < 0.5 }

	if got := length(start()); !near(got, 2) {
		t.Fatalf("the film is %v seconds long", got)
	}
	if kept := read(); len(kept.Files) != 2 || kept.Asked != probeEntries {
		t.Fatalf("kept %d answers to %q", len(kept.Files), kept.Asked)
	}

	tamper(read())
	if err := os.RemoveAll(filepath.Dir(gone)); err != nil {
		t.Fatal(err)
	}
	if got := length(start()); got != 1234 {
		t.Errorf("the film was asked about again: %v seconds", got)
	}
	if kept := read(); len(kept.Files) != 1 {
		t.Errorf("a video that is gone is still kept: %d answers", len(kept.Files))
	}

	// A file that changed is asked about again.
	if err := os.Chtimes(film, time.Now().Add(-30*time.Minute), time.Now().Add(-30*time.Minute)); err != nil {
		t.Fatal(err)
	}
	if got := length(start()); !near(got, 2) {
		t.Errorf("a changed file was not asked about again: %v seconds", got)
	}

	// Answers to another question are not used.
	kept := read()
	tamper(kept)
	kept = read()
	kept.Asked = "format=duration"
	if err := writeProbes(file, kept); err != nil {
		t.Fatal(err)
	}
	if got := length(start()); !near(got, 2) {
		t.Errorf("an answer to another question was used: %v seconds", got)
	}
	if kept := read(); kept.Asked != probeEntries {
		t.Errorf("the answers are still to %q", kept.Asked)
	}
}
