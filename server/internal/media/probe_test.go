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

// An MP3's sound starts after its tags. With a cover in them they are far
// longer than the part of the file that is read to find the first frame.
func TestMP3LengthIsReadPastALongTag(t *testing.T) {
	tag := 300_000
	song := append([]byte{'I', 'D', '3', 3, 0, 0, byte(tag >> 21 & 0x7F), byte(tag >> 14 & 0x7F), byte(tag >> 7 & 0x7F), byte(tag & 0x7F)}, make([]byte, tag)...)
	// 128 kbps at 44.1 kHz, and two seconds of it.
	song = append(song, append([]byte{0xFF, 0xFB, 0x90, 0x00}, make([]byte, 32000-4)...)...)
	path := filepath.Join(t.TempDir(), "song.mp3")
	if err := os.WriteFile(path, song, 0o644); err != nil {
		t.Fatal(err)
	}
	info, err := Probe(path)
	if err != nil || info.DurationMs != 2000 || info.Bitrate != 128000 || info.SampleRate != 44100 {
		t.Fatalf("info = %+v, %v", info, err)
	}
}

// A song whose frames differ in size says in its first one how many it has.
func TestMP3LengthIsCountedInFramesWhenTheSongSaysHowMany(t *testing.T) {
	frame := append([]byte{0xFF, 0xFB, 0x90, 0x00}, make([]byte, 32)...)
	frame = append(frame, 'X', 'i', 'n', 'g', 0, 0, 0, 1)
	frame = binary.BigEndian.AppendUint32(frame, 4410)
	info := parseMP3(append(frame, make([]byte, 400)...), 100_000)
	// 4410 frames of 1152 samples at 44.1 kHz.
	if info.DurationMs != 115200 || info.SampleRate != 44100 {
		t.Fatalf("info = %+v", info)
	}
}

func TestFLACLength(t *testing.T) {
	data := append([]byte("fLaC"), 0x80, 0, 0, 34)
	block := make([]byte, 34)
	// 44.1 kHz in twenty bits, then how many samples in thirty-six.
	block[10], block[11], block[12] = 0x0A, 0xC4, 0x40
	binary.BigEndian.PutUint32(block[14:18], 441000)
	info := parseFLAC(append(data, block...), 1_000_000)
	if info.DurationMs != 10000 || info.SampleRate != 44100 || info.Bitrate != 800000 {
		t.Fatalf("info = %+v", info)
	}
}

func TestM4ALengthIsFoundBehindTheSound(t *testing.T) {
	box := func(name string, body []byte) []byte {
		return append(binary.BigEndian.AppendUint32(nil, uint32(8+len(body))), append([]byte(name), body...)...)
	}
	header := make([]byte, 100)
	binary.BigEndian.PutUint32(header[12:16], 1000)
	binary.BigEndian.PutUint32(header[16:20], 30500)
	file := append(box("ftyp", []byte("M4A ")), box("mdat", make([]byte, 5000))...)
	file = append(file, box("moov", append(box("free", make([]byte, 8)), box("mvhd", header)...))...)
	path := filepath.Join(t.TempDir(), "song.m4a")
	if err := os.WriteFile(path, file, 0o644); err != nil {
		t.Fatal(err)
	}
	info, err := Probe(path)
	if err != nil || info.DurationMs != 30500 {
		t.Fatalf("info = %+v, %v", info, err)
	}
}
