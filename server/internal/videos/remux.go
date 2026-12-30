package videos

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"os/exec"
	"strconv"
	"strings"
)

// A video that has not been converted is repackaged as it is watched.
//
// A browser plays MP4 and little else, and no browser plays Dolby or DTS
// sound. Most videos that arrive as MKV hold a picture browsers play, H.264,
// HEVC or AV1, so only the wrapping and the sound stand in the way.
// Repackage copies the picture untouched, turns the sound into stereo AAC,
// and writes fragmented MP4 as one stream, from any second of the video.
// Copying a picture costs almost nothing and sound is cheap to encode, so a
// Pi keeps far ahead of playback, and nothing is written to disk.
//
// The stream keeps the video's own timestamps. A player that asks again from
// minute 40 gets pieces that say minute 40, and puts them where they belong.

// ErrNoRepackage is returned for a video whose picture a browser cannot
// play. It has to be converted.
var ErrNoRepackage = errors.New("this video's picture has to be converted")

// repackableVideo reports a picture that can be sent to a browser as it is.
// That is every picture a conversion would keep, and AV1 as well. A
// conversion redoes AV1, because an iPhone older than the 15 Pro and many
// laptops have no decoder for it. The ones that do play it repackaged, and
// each browser says for itself whether it can.
func repackableVideo(v *stream) bool {
	if playableVideo(v) {
		return true
	}
	return v != nil && v.Codec == "av1" && (v.PixFmt == "yuv420p" || v.PixFmt == "yuv420p10le")
}

// repackageArgs is the ffmpeg command line that repackages full from start
// seconds in, with the audio track at index audio of the probe's list. With
// fromZero the stream counts its time from where it starts, and not from the
// start of the video.
func repackageArgs(p probe, full string, start float64, audio int, fromZero bool) ([]string, error) {
	if !repackableVideo(p.Video) {
		return nil, ErrNoRepackage
	}
	args := []string{"-hide_banner", "-loglevel", "error", "-nostdin"}
	if start > 0 {
		// Before the input, so ffmpeg jumps there by the file's index and
		// reads nothing in between.
		args = append(args, "-ss", strconv.FormatFloat(start, 'f', 3, 64))
	}
	if !fromZero {
		args = append(args, "-copyts")
	}
	args = append(args, "-i", full, "-map", "0:"+strconv.Itoa(p.Video.Index))
	args = append(args, copyVideoArgs(p.Video)...)
	if len(p.Audios) > 0 {
		if audio < 0 || audio >= len(p.Audios) {
			audio = 0
			if eng, ok := englishAudio(p.Audios); ok {
				for i, a := range p.Audios {
					if a.Index == eng.Index {
						audio = i
					}
				}
			}
		}
		track := p.Audios[audio]
		args = append(args, "-map", "0:"+strconv.Itoa(track.Index))
		if track.Codec == "aac" {
			args = append(args, "-c:a:0", "copy")
		} else {
			// Two channels: what a phone and a laptop have, and a mix that
			// keeps the voices, which sit in the center of 5.1.
			args = append(args, "-c:a:0", "aac", "-ac", "2", "-b:a", "192k")
		}
	}
	args = append(args, "-sn", "-dn", "-map_chapters", "-1", "-map_metadata", "-1")
	flags := "+frag_keyframe+empty_moov+default_base_moof+negative_cts_offsets"
	if !fromZero {
		// The stream keeps the file's own timestamps, and is cut into pieces
		// a browser can take one at a time.
		args = append(args, "-avoid_negative_ts", "disabled")
		// frag_discont makes each piece say where in the video it is, not
		// how far it is from where this stream began.
		flags += "+frag_discont"
	}
	args = append(args,
		"-muxdelay", "0", "-muxpreload", "0",
		// negative_cts_offsets stamps the first frame with the time it is
		// shown. Frames are sent in the order they are decoded, so the first
		// one is sent a few frames early, and a file makes up for that with
		// an edit list. A stream like this one has none, and without this
		// the picture was that much behind the sound: 83 ms for most films.
		"-movflags", flags,
		"-f", "mp4", "pipe:1",
	)
	return args, nil
}

// CanRepackage reports whether virtual can be watched without converting it.
func (l *Library) CanRepackage(ctx context.Context, virtual string) bool {
	if !HasFFmpeg() {
		return false
	}
	full, err := l.TVSource(virtual)
	if err != nil {
		return false
	}
	p, _, err := probeCached(ctx, full)
	return err == nil && repackableVideo(p.Video)
}

// Repackage writes virtual to w as fragmented MP4 from start seconds in,
// until it ends, w stops taking it, or ctx is done. audio is the track's
// place in the track list; a negative one picks English, else the first.
// ready is called once, before the first bytes are written.
func (l *Library) Repackage(ctx context.Context, virtual string, start float64, audio int, w io.Writer, ready func()) error {
	return l.repackage(ctx, virtual, start, audio, false, w, ready)
}

// RepackageFromZero is Repackage for a player that plays one stream from
// its beginning and knows nothing of the rest of the video: a cast device.
// The stream counts its time from where it starts.
func (l *Library) RepackageFromZero(ctx context.Context, virtual string, start float64, audio int, w io.Writer, ready func()) error {
	return l.repackage(ctx, virtual, start, audio, true, w, ready)
}

func (l *Library) repackage(ctx context.Context, virtual string, start float64, audio int, fromZero bool, w io.Writer, ready func()) error {
	if !HasFFmpeg() {
		return ErrNoFFmpeg
	}
	full, err := l.TVSource(virtual)
	if err != nil {
		return err
	}
	p, _, err := probeCached(ctx, full)
	if err != nil {
		return err
	}
	args, err := repackageArgs(p, full, start, audio, fromZero)
	if err != nil {
		return err
	}
	cmd := exec.CommandContext(ctx, "ffmpeg", args...)
	var problems strings.Builder
	cmd.Stderr = &limitedWriter{w: &problems, left: 2048}
	out, err := cmd.StdoutPipe()
	if err != nil {
		return err
	}
	if err := cmd.Start(); err != nil {
		return err
	}
	slog.Info("🎬 repackaging as it plays", "path", virtual, "from", int(start), "cast", fromZero)
	// The first read waits for ffmpeg to have something, so a file it
	// cannot open is an error and not an empty answer.
	buf := make([]byte, 64<<10)
	n, readErr := out.Read(buf)
	if n == 0 && readErr != nil {
		_ = cmd.Wait()
		return fmt.Errorf("ffmpeg could not repackage the video: %s", oneLine(errors.New(strings.TrimSpace(problems.String()))))
	}
	if ready != nil {
		ready()
	}
	_, copyErr := w.Write(buf[:n])
	if copyErr == nil && readErr == nil {
		_, copyErr = io.CopyBuffer(w, out, buf)
	}
	// The browser going away is how this usually ends: it seeks, or closes.
	if copyErr != nil {
		_ = cmd.Process.Kill()
	}
	waitErr := cmd.Wait()
	if copyErr != nil || ctx.Err() != nil {
		return nil
	}
	if waitErr != nil {
		return fmt.Errorf("ffmpeg stopped while repackaging: %s", strings.TrimSpace(problems.String()))
	}
	return nil
}

// limitedWriter keeps the first bytes written to it and drops the rest.
type limitedWriter struct {
	w    io.Writer
	left int
}

func (l *limitedWriter) Write(b []byte) (int, error) {
	if l.left > 0 {
		keep := b
		if len(keep) > l.left {
			keep = keep[:l.left]
		}
		l.left -= len(keep)
		_, _ = l.w.Write(keep)
	}
	return len(b), nil
}
