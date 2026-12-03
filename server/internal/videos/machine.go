package videos

import (
	"bytes"
	"context"
	"fmt"
	"log/slog"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

// The server runs on a Raspberry Pi 5, a Pi 4 or a Pi Zero 2 W, and they
// have little in common. The Pi 4 and the Zero have an H.264 encoder chip.
// The Pi 5 does not, but its processor is several times faster. The Zero has
// 512 MB of memory. Nothing here asks which board this is. It asks what the
// board has, so the same binary is right on all three and on a laptop.

// hardwareCodec is ffmpeg's name for the Pi's H.264 encoder chip.
var hardwareCodec = "h264_v4l2m2m"

// encoderDevice is the name the Pi's kernel gives that chip.
const encoderDevice = "bcm2835-codec-encode"

// A machine with less memory than this converts to a smaller picture with a
// lighter preset, and keeps less in its caches. 1.5 GB puts the Zero 2 W and
// the 1 GB boards on the small side and every 2 GB board on the other.
const smallMemory = 1500 << 20

// encoder is how a video that has to be re-encoded gets its H.264.
type encoder struct {
	// hardware uses the encoder chip. It is many times faster than libx264
	// on these boards and needs more bits for the same picture.
	hardware bool
	// small keeps a software encode inside a machine with little memory.
	small bool
}

var hostFacts struct {
	once   sync.Once
	memory int64
	model  string
}

func readHost() {
	hostFacts.once.Do(func() {
		if raw, err := os.ReadFile("/proc/meminfo"); err == nil {
			hostFacts.memory = memTotal(string(raw))
		}
		if raw, err := os.ReadFile("/proc/device-tree/model"); err == nil {
			hostFacts.model = strings.TrimSpace(string(bytes.Trim(raw, "\x00")))
		}
	})
}

// memTotal reads the MemTotal line of /proc/meminfo, in bytes.
func memTotal(meminfo string) int64 {
	for _, line := range strings.Split(meminfo, "\n") {
		rest, ok := strings.CutPrefix(line, "MemTotal:")
		if !ok {
			continue
		}
		fields := strings.Fields(rest)
		if len(fields) == 0 {
			return 0
		}
		kb, err := strconv.ParseInt(fields[0], 10, 64)
		if err != nil {
			return 0
		}
		return kb << 10
	}
	return 0
}

// memoryFn is the machine's memory in bytes, or zero when it cannot be read.
// Tests replace it.
var memoryFn = func() int64 {
	readHost()
	return hostFacts.memory
}

// smallMachine reports a board with little memory. A machine whose memory
// cannot be read is treated as a normal one.
func smallMachine() bool {
	memory := memoryFn()
	return memory > 0 && memory < smallMemory
}

var hardware struct {
	once   sync.Once
	works  bool
	reason string
	// strikes counts hardware encodes in a row that failed on real videos.
	strikes atomic.Int32
}

// hardwareStrikes is how many hardware encodes may fail in a row before the
// chip is left alone until the server restarts.
const hardwareStrikes = 3

// hardwareFn reports whether the encoder chip is there and works. Tests
// replace it.
var hardwareFn = func(ctx context.Context) bool {
	hardware.once.Do(func() {
		hardware.works, hardware.reason = findHardwareEncoder(ctx)
		readHost()
		attrs := []any{"video", "software (libx264)", "why", hardware.reason,
			"memory_mb", hostFacts.memory >> 20, "small", smallMachine()}
		if hardware.works {
			attrs[1] = "hardware (" + hardwareCodec + ")"
		}
		if hostFacts.model != "" {
			attrs = append(attrs, "board", hostFacts.model)
		}
		slog.Info("🎬 conversion setup", attrs...)
	})
	return hardware.works && hardware.strikes.Load() < hardwareStrikes
}

// findHardwareEncoder looks for the encoder chip and then proves it by
// encoding two seconds of a test picture. The proof matters more than the
// search: the device can exist and still be unusable, because the service
// user is not in the video group or this ffmpeg was built without it. A
// failure here costs two seconds once. A failure found later costs a movie.
func findHardwareEncoder(ctx context.Context) (bool, string) {
	switch strings.ToLower(strings.TrimSpace(os.Getenv("LIVINGROOM_ENCODER"))) {
	case "software":
		return false, "LIVINGROOM_ENCODER=software"
	}
	if !hasEncoderDevice() {
		return false, "this machine has no H.264 encoder chip"
	}
	list, err := exec.CommandContext(ctx, "ffmpeg", "-hide_banner", "-encoders").Output()
	if err != nil || !bytes.Contains(list, []byte(" "+hardwareCodec+" ")) {
		return false, "ffmpeg was built without " + hardwareCodec
	}
	if err := tryHardwareEncoder(ctx); err != nil {
		return false, "the encoder chip failed its test: " + oneLine(err)
	}
	return true, "the encoder chip passed its test"
}

func hasEncoderDevice() bool {
	names, _ := filepath.Glob("/sys/class/video4linux/video*/name")
	for _, name := range names {
		raw, err := os.ReadFile(name)
		if err == nil && strings.TrimSpace(string(raw)) == encoderDevice {
			return true
		}
	}
	return false
}

// tryHardwareEncoder writes a short MP4 with the chip and checks that the
// result is what a real conversion has to produce.
func tryHardwareEncoder(ctx context.Context) error {
	dir, err := os.MkdirTemp("", "livingroom-encoder")
	if err != nil {
		return err
	}
	defer os.RemoveAll(dir)
	ctx, cancel := context.WithTimeout(ctx, time.Minute)
	defer cancel()
	out := filepath.Join(dir, "test.mp4")
	picture := stream{Codec: "rawvideo", Width: 1280, Height: 720, FPS: 24}
	args := []string{"-hide_banner", "-nostdin", "-loglevel", "error", "-y",
		"-f", "lavfi", "-i", "testsrc2=size=1280x720:rate=24:duration=2"}
	args = append(args, hardwareVideoArgs(picture)...)
	args = append(args, "-movflags", "+faststart", "-f", "mp4", out)
	if msg, err := exec.CommandContext(ctx, "ffmpeg", args...).CombinedOutput(); err != nil {
		if text := strings.TrimSpace(string(msg)); text != "" {
			return fmt.Errorf("%s", text)
		}
		return err
	}
	p, err := probeFile(ctx, out)
	if err != nil {
		return err
	}
	if !planFor(p).ready {
		return fmt.Errorf("the test file is not browser-playable H.264")
	}
	if p.Duration < 1.5 || p.Duration > 2.5 {
		return fmt.Errorf("the test file is %.1fs long, not 2s", p.Duration)
	}
	return nil
}

// noteHardware records how a hardware encode of a real video went.
func noteHardware(ok bool) {
	if ok {
		hardware.strikes.Store(0)
		return
	}
	if hardware.strikes.Add(1) == hardwareStrikes {
		slog.Warn("🎬 the encoder chip keeps failing; converting in software until the server restarts")
	}
}

// encoderFor picks the encoder for one video on this machine.
func encoderFor(ctx context.Context) encoder {
	return encoder{hardware: hardwareFn(ctx), small: smallMachine()}
}

// The encoder chip takes pictures up to 1920x1080 at 30 frames a second, or
// 1280x720 at 60. Past that, and for a picture whose size ffprobe could not
// read, libx264 does the work.
func hardwareFits(v *stream) bool {
	return v != nil && v.Width > 0 && v.Height > 0 && v.FPS <= 61
}

// usesHardware reports whether this video's picture goes through the chip.
func usesHardware(p probe, pl plan, enc encoder) bool {
	return enc.hardware && !pl.copyVideo && hardwareFits(p.Video)
}

// fitWithin scales a picture down to fit a box, keeping its shape. Both
// sides come out even, which H.264 needs. A picture that already fits is
// only made even.
func fitWithin(w, h, maxW, maxH int) (int, int) {
	scale := math.Min(1, math.Min(float64(maxW)/float64(w), float64(maxH)/float64(h)))
	even := func(side int) int {
		n := int(math.Round(float64(side)*scale)) &^ 1
		return max(n, 2)
	}
	return even(w), even(h)
}

// hardwareBitrate is the rate asked of the chip, in bits a second. The chip
// has no quality setting like libx264's, only a rate, so the rate follows
// the size of the picture: about 6 Mbit for 1080p film and 2.7 for 720p.
// The ceiling is the same 8 Mbit the software encode is held to.
func hardwareBitrate(w, h int, fps float64) int {
	if fps < 10 || fps > 120 {
		fps = 24
	}
	rate := float64(w*h) * fps * 0.12
	rate = math.Min(math.Max(rate, 1e6), 8e6)
	return int(math.Round(rate/1e5)) * 100000
}

// hardwareVideoArgs encodes the first video stream with the chip.
func hardwareVideoArgs(v stream) []string {
	maxW, maxH := 1920, 1080
	if v.FPS > 30.5 {
		maxW, maxH = 1280, 720
	}
	w, h := fitWithin(v.Width, v.Height, maxW, maxH)
	gap := strconv.Itoa(keyframeGap(v.FPS))
	args := []string{
		"-c:v:0", hardwareCodec,
		"-b:v:0", strconv.Itoa(hardwareBitrate(w, h, v.FPS)/1000) + "k",
		"-pix_fmt:v:0", "yuv420p",
		"-g:v:0", gap,
	}
	if w != v.Width || h != v.Height {
		args = append(args, "-filter:v:0", fmt.Sprintf("scale=%d:%d", w, h))
	}
	return args
}

// softwareVideoArgs encodes the first video stream with libx264.
//
// A keyframe every two seconds lets a seek start on the next small piece of
// the file. The rate cap stops an action scene from jumping past what the
// link can deliver, which is when the picture stalls.
//
// A small machine gets a 720p picture and a lighter preset. Its processor
// is the slowest of the three boards, and a 1080p encode with its lookahead
// frames does not fit beside the decoder in 512 MB.
func softwareVideoArgs(v stream, small bool) []string {
	gap := strconv.Itoa(keyframeGap(v.FPS))
	preset, crf, maxrate, bufsize, height := "veryfast", "22", "8M", "16M", "1080"
	if small {
		preset, crf, maxrate, bufsize, height = "superfast", "23", "4M", "8M", "720"
	}
	return []string{
		"-c:v:0", "libx264", "-preset:v:0", preset, "-crf:v:0", crf,
		"-pix_fmt:v:0", "yuv420p",
		"-g:v:0", gap, "-keyint_min:v:0", gap, "-sc_threshold:v:0", "0",
		"-maxrate:v:0", maxrate, "-bufsize:v:0", bufsize,
		"-filter:v:0", "scale=-2:'min(" + height + ",ih)'",
	}
}
