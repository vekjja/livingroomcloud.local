package videos

import (
	"bytes"
	"context"
	"encoding/binary"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
)

// makeDolby writes an MKV as most films arrive: an H.264 picture a browser
// plays, and Dolby Digital Plus 5.1 sound it does not.
func makeDolby(t *testing.T, path string, seconds int) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	length := strconv.Itoa(seconds)
	out, err := exec.Command("ffmpeg", "-v", "error", "-y",
		"-f", "lavfi", "-i", "testsrc2=size=320x180:rate=24:duration="+length,
		"-f", "lavfi", "-i", "sine=frequency=440:duration="+length,
		"-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-g", "24",
		"-c:a", "eac3", "-ac", "6", path).CombinedOutput()
	if err != nil {
		t.Skipf("this ffmpeg cannot make the sample: %v %s", err, out)
	}
}

func TestRepackagingKeepsThePictureAndMakesTheSoundAAC(t *testing.T) {
	needFFmpeg(t)
	root, shelf := t.TempDir(), t.TempDir()
	makeDolby(t, filepath.Join(shelf, "Film", "Film.mkv"), 6)
	lib := New(root, "/Videos", t.TempDir())
	lib.Shelf = shelf
	lib.OnDemand = true
	ctx := context.Background()
	lib.scan(ctx)
	const virtual = "/Videos/Film/Film.mkv"
	if !lib.CanRepackage(ctx, virtual) {
		t.Fatal("a video with an H.264 picture cannot be repackaged")
	}
	if tracks, err := lib.Tracks(ctx, virtual); err != nil || !tracks.Repackage || tracks.Duration < 5 {
		t.Fatalf("tracks = %+v, %v", tracks, err)
	}

	repackaged := func(start float64) probe {
		t.Helper()
		var out bytes.Buffer
		ready := 0
		if err := lib.Repackage(ctx, virtual, start, -1, &out, func() { ready++ }); err != nil {
			t.Fatal(err)
		}
		if ready != 1 || out.Len() < 1024 || !bytes.Contains(out.Bytes()[:64], []byte("ftyp")) || !bytes.Contains(out.Bytes(), []byte("moof")) {
			t.Fatalf("from %v: ready %d times, %d bytes of fragmented MP4", start, ready, out.Len())
		}
		file := filepath.Join(t.TempDir(), "out.mp4")
		if err := os.WriteFile(file, out.Bytes(), 0o644); err != nil {
			t.Fatal(err)
		}
		p, err := probeFile(ctx, file)
		if err != nil {
			t.Fatal(err)
		}
		return p
	}
	whole := repackaged(0)
	if whole.Video == nil || whole.Video.Codec != "h264" || len(whole.Audios) != 1 || whole.Audios[0].Codec != "aac" {
		t.Fatalf("repackaged = %+v", whole)
	}
	// From the middle, the pieces keep the video's own clock.
	part := filepath.Join(t.TempDir(), "part.mp4")
	var out bytes.Buffer
	if err := lib.Repackage(ctx, virtual, 3, -1, &out, nil); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(part, out.Bytes(), 0o644); err != nil {
		t.Fatal(err)
	}
	first, err := exec.Command("ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "packet=pts_time", "-of", "csv=p=0", "-read_intervals", "%+#1", part).Output()
	if err != nil {
		t.Fatal(err)
	}
	at, _ := strconv.ParseFloat(strings.TrimSpace(strings.Split(strings.TrimSpace(string(first)), "\n")[0]), 64)
	if at < 2 || at > 3.5 {
		t.Fatalf("the first picture from second 3 is stamped %v", at)
	}

	// A cast device plays one stream from its beginning, so its stream
	// counts from where it starts.
	out.Reset()
	if err := lib.RepackageFromZero(ctx, virtual, 3, -1, &out, nil); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(part, out.Bytes(), 0o644); err != nil {
		t.Fatal(err)
	}
	first, err = exec.Command("ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "packet=pts_time", "-of", "csv=p=0", "-read_intervals", "%+#1", part).Output()
	if err != nil {
		t.Fatal(err)
	}
	at, err = strconv.ParseFloat(strings.TrimSpace(strings.Split(strings.TrimSpace(string(first)), "\n")[0]), 64)
	if err != nil || at < 0 || at > 0.5 {
		t.Fatalf("the first picture of a stream that counts from its start is stamped %v (%v)", at, err)
	}
	if !bytes.Contains(out.Bytes()[:64], []byte("ftyp")) || !bytes.Contains(out.Bytes(), []byte("moof")) {
		t.Fatalf("%d bytes that are no fragmented MP4", out.Len())
	}
}

// mp4Boxes calls each for every box in b, with its type and what is in it.
func mp4Boxes(b []byte, each func(kind string, body []byte)) {
	for len(b) >= 8 {
		size := int(binary.BigEndian.Uint32(b))
		if size < 8 || size > len(b) {
			return
		}
		each(string(b[4:8]), b[8:size])
		b = b[size:]
	}
}

// firstShown is when the first frame of the picture in the first fragment is
// shown, in the units of its track: the fragment's start and the frame's own
// offset from it, which is all a browser goes by.
func firstShown(t *testing.T, stream []byte) int64 {
	t.Helper()
	var shown int64
	found := false
	mp4Boxes(stream, func(kind string, moof []byte) {
		if kind != "moof" || found {
			return
		}
		mp4Boxes(moof, func(kind string, traf []byte) {
			if kind != "traf" || found {
				return
			}
			var track uint32
			var start int64
			mp4Boxes(traf, func(kind string, box []byte) {
				switch kind {
				case "tfhd":
					track = binary.BigEndian.Uint32(box[4:])
				case "tfdt":
					if box[0] == 1 {
						start = int64(binary.BigEndian.Uint64(box[4:]))
					} else {
						start = int64(binary.BigEndian.Uint32(box[4:]))
					}
				case "trun":
					if track != 1 || found {
						return
					}
					found = true
					shown = start
					flags := binary.BigEndian.Uint32(box) & 0xffffff
					// Before the offset come the count and, where the flags
					// say so, two fields for the run and three for the frame.
					at := 8
					for _, flag := range []uint32{0x1, 0x4, 0x100, 0x200, 0x400} {
						if flags&flag != 0 {
							at += 4
						}
					}
					if flags&0x800 != 0 {
						shown += int64(int32(binary.BigEndian.Uint32(box[at:])))
					}
				}
			})
		})
	})
	if !found {
		t.Fatal("there is no picture in the first fragment")
	}
	return shown
}

// Frames are sent in the order they are decoded. Where some are shown before
// ones they depend on, the first was stamped a few frames late, and the
// whole picture was that much behind the sound.
func TestARepackagedPictureIsNotBehindTheSound(t *testing.T) {
	needFFmpeg(t)
	root, shelf := t.TempDir(), t.TempDir()
	path := filepath.Join(shelf, "Film", "Film.mkv")
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	out, err := exec.Command("ffmpeg", "-v", "error", "-y",
		"-f", "lavfi", "-i", "testsrc2=size=320x180:rate=24:duration=4",
		"-f", "lavfi", "-i", "sine=frequency=440:duration=4",
		"-c:v", "libx264", "-preset", "veryfast", "-bf", "3", "-pix_fmt", "yuv420p", "-g", "24",
		"-c:a", "eac3", "-ac", "6", path).CombinedOutput()
	if err != nil {
		t.Skipf("this ffmpeg cannot make the sample: %v %s", err, out)
	}
	reorders, err := exec.Command("ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=has_b_frames", "-of", "csv=p=0", path).Output()
	if err != nil || strings.TrimSpace(string(reorders)) == "0" {
		t.Fatalf("the sample has no frames out of order: %q %v", reorders, err)
	}
	lib := New(root, "/Videos", t.TempDir())
	lib.Shelf = shelf
	lib.OnDemand = true
	ctx := context.Background()
	lib.scan(ctx)
	var sent bytes.Buffer
	if err := lib.Repackage(ctx, "/Videos/Film/Film.mkv", 0, -1, &sent, nil); err != nil {
		t.Fatal(err)
	}
	if shown := firstShown(t, sent.Bytes()); shown != 0 {
		t.Errorf("the first frame, which is shown at 0, is stamped %d", shown)
	}
}

func TestAVideoWhosePictureNoBrowserPlaysIsNotRepackaged(t *testing.T) {
	needFFmpeg(t)
	root, shelf := t.TempDir(), t.TempDir()
	// MPEG-4 video: it has to be converted.
	makeSample(t, filepath.Join(shelf, "Old", "Old.mkv"), false)
	lib := New(root, "/Videos", t.TempDir())
	lib.Shelf = shelf
	lib.OnDemand = true
	ctx := context.Background()
	lib.scan(ctx)
	if lib.CanRepackage(ctx, "/Videos/Old/Old.mkv") {
		t.Fatal("an MPEG-4 picture was offered for repackaging")
	}
	var out bytes.Buffer
	if err := lib.Repackage(ctx, "/Videos/Old/Old.mkv", 0, -1, &out, nil); !errors.Is(err, ErrNoRepackage) || out.Len() != 0 {
		t.Fatalf("Repackage = %v, %d bytes", err, out.Len())
	}
}

// An AV1 picture is one a conversion would redo, because not every phone
// and laptop can decode it. Those that can get it repackaged as it is.
func TestAnAV1PictureIsRepackagedAsItIs(t *testing.T) {
	needFFmpeg(t)
	root, shelf := t.TempDir(), t.TempDir()
	path := filepath.Join(shelf, "Show S01", "Show S01E01.mkv")
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	// AV1 with Opus sound, 10-bit, as many small releases are made.
	out, err := exec.Command("ffmpeg", "-v", "error", "-y",
		"-f", "lavfi", "-i", "testsrc2=size=320x180:rate=24:duration=4",
		"-f", "lavfi", "-i", "sine=frequency=440:duration=4",
		"-c:v", "libsvtav1", "-preset", "12", "-pix_fmt", "yuv420p10le", "-g", "24",
		"-c:a", "libopus", "-ac", "2", path).CombinedOutput()
	if err != nil {
		t.Skipf("this ffmpeg cannot make an AV1 sample: %v %s", err, out)
	}
	lib := New(root, "/Videos", t.TempDir())
	lib.Shelf = shelf
	lib.OnDemand = true
	ctx := context.Background()
	lib.scan(ctx)
	const virtual = "/Videos/Show S01/Show S01E01.mkv"
	tracks, err := lib.Tracks(ctx, virtual)
	if err != nil || !tracks.Repackage || tracks.Video == nil || tracks.Video.Codec != "av1" || !tracks.Video.TenBit {
		t.Fatalf("tracks = %+v (video %+v), %v", tracks, tracks.Video, err)
	}
	var sent bytes.Buffer
	if err := lib.Repackage(ctx, virtual, 0, -1, &sent, nil); err != nil {
		t.Fatal(err)
	}
	file := filepath.Join(t.TempDir(), "out.mp4")
	if err := os.WriteFile(file, sent.Bytes(), 0o644); err != nil {
		t.Fatal(err)
	}
	p, err := probeFile(ctx, file)
	if err != nil {
		t.Fatal(err)
	}
	if p.Video == nil || p.Video.Codec != "av1" || len(p.Audios) != 1 || p.Audios[0].Codec != "aac" {
		t.Fatalf("repackaged = %+v", p)
	}
	// It is still one a conversion would redo, for the browsers that cannot.
	if playableVideo(p.Video) {
		t.Fatal("AV1 is now counted as a picture every browser plays")
	}
}
