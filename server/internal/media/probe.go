// Package media reads what the music player shows about a song before it
// plays: how long it is and how it was encoded.
package media

import (
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"io"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Info describes one audio file. A field is zero when it is not known.
type Info struct {
	Size       int64 `json:"size"`
	DurationMs int64 `json:"durationMs"`
	Bitrate    int64 `json:"bitrate"`
	SampleRate int64 `json:"sampleRate"`
}

// Probe reads the header of the audio file at path. MP3, WAV, FLAC and M4A
// are read directly. Other formats are handed to ffprobe when it is
// installed. The answer is remembered until the file changes.
func Probe(path string) (Info, error) {
	f, err := os.Open(path)
	if err != nil {
		return Info{}, err
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		return Info{}, err
	}
	if st.IsDir() {
		return Info{}, os.ErrInvalid
	}
	track := probePath(path, f, st.Size(), st.ModTime().UnixNano())
	return Info{
		Size:       st.Size(),
		DurationMs: track.DurationMs,
		Bitrate:    track.Bitrate,
		SampleRate: track.SampleRate,
	}, nil
}

type trackInfo struct {
	DurationMs int64
	Bitrate    int64
	SampleRate int64
}

var mpeg1Layer3 = [16]int64{0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0}
var mpeg1Rate = [4]int64{44100, 48000, 32000, 0}

// probeCache is what was read from each song, by path. The size and the
// modified time say whether the file is still the one that was read: a
// song that is replaced takes the place of its old entry.
var probeCache = struct {
	sync.Mutex
	m map[string]probed
}{m: map[string]probed{}}

type probed struct {
	size, mod int64
	info      trackInfo
}

// probePath answers from the cache when it can. The start of the file is
// only read for a song that has not been seen, and only for the kinds that
// are read here.
func probePath(path string, f io.ReaderAt, size int64, mod int64) trackInfo {
	probeCache.Lock()
	known, ok := probeCache.m[path]
	probeCache.Unlock()
	if ok && known.size == size && known.mod == mod {
		return known.info
	}

	var info trackInfo
	switch strings.ToLower(extOf(path)) {
	case ".wav", ".mp3", ".flac":
		// The sound starts after the tags, and cover art makes those long.
		start := tagLength(f)
		head := make([]byte, 64*1024)
		n, _ := f.ReadAt(head, start)
		info = probeHead(path, head[:n], size-start)
	case ".m4a":
		info = parseM4A(f, size)
	}
	if info.DurationMs == 0 {
		if ff, ok := probeFF(path); ok {
			info = ff
		}
	}
	probeCache.Lock()
	probeCache.m[path] = probed{size: size, mod: mod, info: info}
	probeCache.Unlock()
	return info
}

func probeHead(path string, head []byte, size int64) trackInfo {
	switch strings.ToLower(extOf(path)) {
	case ".wav":
		return parseWAV(head)
	case ".mp3":
		return parseMP3(head, size)
	case ".flac":
		return parseFLAC(head, size)
	default:
		return trackInfo{}
	}
}

func extOf(path string) string {
	i := strings.LastIndex(path, ".")
	if i < 0 {
		return ""
	}
	return path[i:]
}

func parseWAV(data []byte) trackInfo {
	if len(data) < 44 || string(data[0:4]) != "RIFF" || string(data[8:12]) != "WAVE" {
		return trackInfo{}
	}
	var sampleRate, byteRate uint32
	off := 12
	for off+8 <= len(data) {
		id := string(data[off : off+4])
		sz := int(binary.LittleEndian.Uint32(data[off+4 : off+8]))
		off += 8
		if id == "data" {
			dur := int64(0)
			if byteRate > 0 {
				dur = int64(sz) * 1000 / int64(byteRate)
			}
			return trackInfo{
				DurationMs: dur,
				SampleRate: int64(sampleRate),
				Bitrate:    int64(byteRate) * 8,
			}
		}
		if off+sz > len(data) {
			break
		}
		if id == "fmt " && sz >= 16 {
			sampleRate = binary.LittleEndian.Uint32(data[off+4 : off+8])
			byteRate = binary.LittleEndian.Uint32(data[off+8 : off+12])
		}
		off += sz
		if sz%2 == 1 {
			off++
		}
	}
	return trackInfo{}
}

// tagLength is how long the ID3v2 tag at the start of a file is, or zero
// for a file that starts with its sound.
func tagLength(f io.ReaderAt) int64 {
	var head [10]byte
	if n, _ := f.ReadAt(head[:], 0); n < len(head) || string(head[:3]) != "ID3" {
		return 0
	}
	return 10 + (int64(head[6]&0x7F)<<21 | int64(head[7]&0x7F)<<14 | int64(head[8]&0x7F)<<7 | int64(head[9]&0x7F))
}

// parseMP3 reads the first frame of the sound, which data starts with. size
// is how long the sound is. A song whose frames differ in size says how
// many it has in that first frame. Any other is taken to go on as it starts.
func parseMP3(data []byte, size int64) trackInfo {
	limit := len(data) - 4
	for i := 0; i < limit; i++ {
		if data[i] != 0xFF || data[i+1]&0xE0 != 0xE0 {
			continue
		}
		ver := (data[i+1] >> 3) & 0x03
		layer := (data[i+1] >> 1) & 0x03
		brIdx := data[i+2] >> 4
		srIdx := (data[i+2] >> 2) & 0x03
		if ver != 3 || layer != 1 || brIdx == 0 || brIdx == 15 || srIdx == 3 {
			continue
		}
		br := mpeg1Layer3[brIdx] * 1000
		if br == 0 {
			continue
		}
		audio := size - int64(i)
		if audio < 0 {
			audio = 0
		}
		rate := mpeg1Rate[srIdx]
		if frames := countedFrames(data[i:]); frames > 0 {
			ms := frames * 1152 * 1000 / rate
			return trackInfo{DurationMs: ms, Bitrate: audio * 8 * 1000 / ms, SampleRate: rate}
		}
		return trackInfo{
			DurationMs: audio * 8 * 1000 / br,
			Bitrate:    br,
			SampleRate: rate,
		}
	}
	return trackInfo{}
}

// countedFrames reads how many frames the song has from its first one, when
// the encoder wrote that there.
func countedFrames(frame []byte) int64 {
	if len(frame) > 200 {
		frame = frame[:200]
	}
	at := bytes.Index(frame, []byte("Xing"))
	if at < 0 {
		at = bytes.Index(frame, []byte("Info"))
	}
	if at < 0 || at+12 > len(frame) || frame[at+7]&1 == 0 {
		return 0
	}
	return int64(binary.BigEndian.Uint32(frame[at+8 : at+12]))
}

// parseFLAC reads the first block of the file, which says how many samples
// there are and how many of them make a second.
func parseFLAC(data []byte, size int64) trackInfo {
	if len(data) < 26 || string(data[:4]) != "fLaC" || data[4]&0x7F != 0 {
		return trackInfo{}
	}
	block := data[8:]
	rate := int64(block[10])<<12 | int64(block[11])<<4 | int64(block[12])>>4
	samples := int64(block[13]&0x0F)<<32 | int64(binary.BigEndian.Uint32(block[14:18]))
	if rate == 0 || samples == 0 {
		return trackInfo{}
	}
	ms := samples * 1000 / rate
	if ms == 0 {
		return trackInfo{}
	}
	return trackInfo{DurationMs: ms, Bitrate: size * 8 * 1000 / ms, SampleRate: rate}
}

// parseM4A finds the header of the film box, which holds the length. The
// box can be at either end of the file, so the boxes are stepped over one
// by one and none of the sound is read.
func parseM4A(f io.ReaderAt, size int64) trackInfo {
	moov, end := findBox(f, 0, size, "moov")
	if moov < 0 {
		return trackInfo{}
	}
	mvhd, _ := findBox(f, moov, end, "mvhd")
	if mvhd < 0 {
		return trackInfo{}
	}
	var head [32]byte
	if n, _ := f.ReadAt(head[:], mvhd); n < len(head) {
		return trackInfo{}
	}
	var scale, length int64
	if head[0] == 1 {
		scale = int64(binary.BigEndian.Uint32(head[20:24]))
		length = int64(binary.BigEndian.Uint64(head[24:32]))
	} else {
		scale = int64(binary.BigEndian.Uint32(head[12:16]))
		length = int64(binary.BigEndian.Uint32(head[16:20]))
	}
	if scale <= 0 || length <= 0 {
		return trackInfo{}
	}
	ms := length * 1000 / scale
	if ms <= 0 {
		return trackInfo{}
	}
	return trackInfo{DurationMs: ms, Bitrate: size * 8 * 1000 / ms}
}

// findBox looks through the boxes between from and to for the one called
// name, and answers where its contents start and end, or -1.
func findBox(f io.ReaderAt, from, to int64, name string) (int64, int64) {
	var head [16]byte
	for steps := 0; from+8 <= to && steps < 1000; steps++ {
		if n, _ := f.ReadAt(head[:8], from); n < 8 {
			break
		}
		length, start := int64(binary.BigEndian.Uint32(head[:4])), from+8
		switch length {
		case 0:
			length = to - from
		case 1:
			if n, _ := f.ReadAt(head[8:], from+8); n < 8 {
				return -1, -1
			}
			length, start = int64(binary.BigEndian.Uint64(head[8:])), from+16
		}
		if length < start-from || from+length > to {
			break
		}
		if string(head[4:8]) == name {
			return start, from + length
		}
		from += length
	}
	return -1, -1
}

func probeFF(path string) (trackInfo, bool) {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "ffprobe",
		"-v", "error",
		"-show_entries", "format=duration,bit_rate:stream=sample_rate",
		"-of", "json",
		path,
	)
	out, err := cmd.Output()
	if err != nil {
		return trackInfo{}, false
	}
	var parsed struct {
		Format struct {
			Duration string `json:"duration"`
			BitRate  string `json:"bit_rate"`
		} `json:"format"`
		Streams []struct {
			SampleRate string `json:"sample_rate"`
		} `json:"streams"`
	}
	if json.Unmarshal(bytes.TrimSpace(out), &parsed) != nil {
		return trackInfo{}, false
	}
	dur, _ := strconv.ParseFloat(parsed.Format.Duration, 64)
	br, _ := strconv.ParseInt(parsed.Format.BitRate, 10, 64)
	var sr int64
	if len(parsed.Streams) > 0 {
		sr, _ = strconv.ParseInt(parsed.Streams[0].SampleRate, 10, 64)
	}
	if dur <= 0 && br <= 0 {
		return trackInfo{}, false
	}
	return trackInfo{
		DurationMs: int64(dur * 1000),
		Bitrate:    br,
		SampleRate: sr,
	}, true
}
