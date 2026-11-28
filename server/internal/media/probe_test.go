package media

import (
	"encoding/binary"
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
	if info.DurationMs != 100 || info.SampleRate != 8000 || info.ByteRate != 8000 || info.DataStart != 44 {
		t.Fatalf("info = %#v", info)
	}
}
