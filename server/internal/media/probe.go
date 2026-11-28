package media

import (
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"os/exec"
	"strconv"
	"strings"
	"sync"
	"time"
)

type trackInfo struct {
	DurationMs int64
	Bitrate    int64
	SampleRate int64
	DataStart  int64
	ByteRate   int64
}

var mpeg1Layer3 = [16]int64{0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0}
var mpeg1Rate = [4]int64{44100, 48000, 32000, 0}

var probeCache struct {
	sync.Mutex
	m map[string]trackInfo
}

func init() {
	probeCache.m = map[string]trackInfo{}
}

func probePath(path string, head []byte, size int64, mod int64) trackInfo {
	key := path + ":" + strconv.FormatInt(mod, 10) + ":" + strconv.FormatInt(size, 10)
	probeCache.Lock()
	if info, ok := probeCache.m[key]; ok {
		probeCache.Unlock()
		return info
	}
	probeCache.Unlock()

	info := probeHead(path, head, size)
	if info.DurationMs == 0 {
		if ff, ok := probeFF(path); ok {
			info = ff
		}
	}
	probeCache.Lock()
	probeCache.m[key] = info
	probeCache.Unlock()
	return info
}

func probeHead(path string, head []byte, size int64) trackInfo {
	switch strings.ToLower(extOf(path)) {
	case ".wav":
		return parseWAV(head)
	case ".mp3":
		return parseMP3(head, size)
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
				DataStart:  int64(off),
				ByteRate:   int64(byteRate),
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

func parseMP3(data []byte, size int64) trackInfo {
	off := 0
	if len(data) > 10 && string(data[:3]) == "ID3" {
		sz := int(data[6])<<21 | int(data[7])<<14 | int(data[8])<<7 | int(data[9])
		off = 10 + sz
		if off < 0 {
			off = 0
		}
	}
	limit := len(data) - 4
	if off > limit {
		off = 0
	}
	for i := off; i < limit; i++ {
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
		return trackInfo{
			DurationMs: audio * 8 * 1000 / br,
			Bitrate:    br,
			SampleRate: mpeg1Rate[srIdx],
			DataStart:  int64(i),
		}
	}
	return trackInfo{}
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
