package media

import (
	"encoding/binary"
	"os"
	"path/filepath"
	"testing"
)

func TestParseWAV(t *testing.T) {
	samples := 800
	data := make([]byte, 44+samples)
	copy(data[0:4], "RIFF")
	binary.LittleEndian.PutUint32(data[4:8], uint32(36+samples))
	copy(data[8:12], "WAVE")
	copy(data[12:16], "fmt ")
	binary.LittleEndian.PutUint32(data[16:20], 16)
	binary.LittleEndian.PutUint16(data[20:22], 1)
	binary.LittleEndian.PutUint16(data[22:24], 1)
	binary.LittleEndian.PutUint32(data[24:28], 8000)
	binary.LittleEndian.PutUint32(data[28:32], 8000)
	binary.LittleEndian.PutUint16(data[32:34], 1)
	binary.LittleEndian.PutUint16(data[34:36], 8)
	copy(data[36:40], "data")
	binary.LittleEndian.PutUint32(data[40:44], uint32(samples))
	info := parseWAV(data)
	if info.DurationMs != 100 || info.SampleRate != 8000 {
		t.Fatalf("info = %#v", info)
	}
}

// A song the player asks about again is answered without reading the file,
// and a song that was replaced is read again.
func TestProbeRemembersUntilTheFileChanges(t *testing.T) {
	path := filepath.Join(t.TempDir(), "tone.wav")
	tone := func(samples int) []byte {
		data := make([]byte, 44+samples)
		copy(data[0:4], "RIFF")
		binary.LittleEndian.PutUint32(data[4:8], uint32(36+samples))
		copy(data[8:12], "WAVE")
		copy(data[12:16], "fmt ")
		binary.LittleEndian.PutUint32(data[16:20], 16)
		binary.LittleEndian.PutUint16(data[20:22], 1)
		binary.LittleEndian.PutUint16(data[22:24], 1)
		binary.LittleEndian.PutUint32(data[24:28], 8000)
		binary.LittleEndian.PutUint32(data[28:32], 8000)
		binary.LittleEndian.PutUint16(data[32:34], 1)
		binary.LittleEndian.PutUint16(data[34:36], 8)
		copy(data[36:40], "data")
		binary.LittleEndian.PutUint32(data[40:44], uint32(samples))
		return data
	}
	if err := os.WriteFile(path, tone(800), 0o644); err != nil {
		t.Fatal(err)
	}
	first, err := Probe(path)
	if err != nil || first.DurationMs != 100 || first.SampleRate != 8000 || first.Size != 844 {
		t.Fatalf("first = %+v %v", first, err)
	}
	if again, err := Probe(path); err != nil || again != first {
		t.Fatalf("again = %+v %v", again, err)
	}
	// Twice as long, in the same place.
	if err := os.WriteFile(path, tone(1600), 0o644); err != nil {
		t.Fatal(err)
	}
	if next, err := Probe(path); err != nil || next.DurationMs != 200 || next.Size != 1644 {
		t.Fatalf("after the file changed = %+v %v", next, err)
	}
	probeCache.Lock()
	entries := len(probeCache.m)
	probeCache.Unlock()
	if entries != 1 {
		t.Fatalf("%d entries for one song", entries)
	}
	if _, err := Probe(filepath.Dir(path)); err == nil {
		t.Fatal("probed a folder")
	}
}
