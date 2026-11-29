package videos

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

type stream struct {
	Index  int
	Codec  string
	PixFmt string
}

type probe struct {
	Container string
	Format    string
	Duration  float64
	Video     *stream
	Audios    []stream
	Subs      []stream
	Pics      []stream
}

type plan struct {
	ready     bool
	copyVideo bool
	changes   []string
}

// MP4 can hold text subtitles and JPEG or PNG cover art. Picture-based
// subtitles (Blu-ray PGS, DVD) have no MP4 form.
var (
	textSubs   = map[string]bool{"subrip": true, "srt": true, "ass": true, "ssa": true, "webvtt": true, "mov_text": true, "text": true}
	coverCodec = map[string]bool{"mjpeg": true, "png": true}
)

func probeFile(ctx context.Context, path string) (probe, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	out, err := exec.CommandContext(ctx, "ffprobe",
		"-v", "error",
		"-show_entries", "format=format_name,duration:stream=index,codec_type,codec_name,pix_fmt:stream_disposition=attached_pic",
		"-of", "json",
		path,
	).Output()
	if err != nil {
		var exit *exec.ExitError
		if errors.As(err, &exit) && len(exit.Stderr) > 0 {
			return probe{}, errors.New(strings.TrimSpace(string(exit.Stderr)))
		}
		return probe{}, err
	}
	var parsed struct {
		Format struct {
			FormatName string `json:"format_name"`
			Duration   string `json:"duration"`
		} `json:"format"`
		Streams []struct {
			Index       int    `json:"index"`
			CodecType   string `json:"codec_type"`
			CodecName   string `json:"codec_name"`
			PixFmt      string `json:"pix_fmt"`
			Disposition struct {
				AttachedPic int `json:"attached_pic"`
			} `json:"disposition"`
		} `json:"streams"`
	}
	if err := json.Unmarshal(out, &parsed); err != nil {
		return probe{}, err
	}
	p := probe{
		Container: strings.ToUpper(strings.TrimPrefix(filepath.Ext(path), ".")),
		Format:    parsed.Format.FormatName,
	}
	p.Duration, _ = strconv.ParseFloat(parsed.Format.Duration, 64)
	for _, s := range parsed.Streams {
		st := stream{Index: s.Index, Codec: s.CodecName, PixFmt: s.PixFmt}
		switch {
		case s.CodecType == "video" && s.Disposition.AttachedPic == 1:
			p.Pics = append(p.Pics, st)
		case s.CodecType == "video" && p.Video == nil:
			p.Video = &st
		case s.CodecType == "audio":
			p.Audios = append(p.Audios, st)
		case s.CodecType == "subtitle":
			p.Subs = append(p.Subs, st)
		}
	}
	return p, nil
}

// planFor decides what a file needs before every browser can play it.
// Browsers play the first audio track, so only that one decides.
func planFor(p probe) plan {
	pl := plan{
		copyVideo: p.Video != nil && p.Video.Codec == "h264" && (p.Video.PixFmt == "yuv420p" || p.Video.PixFmt == "yuvj420p"),
	}
	mp4 := strings.Contains(p.Format, "mp4")
	audioPlays := len(p.Audios) == 0 || p.Audios[0].Codec == "aac" || p.Audios[0].Codec == "mp3"
	if mp4 && pl.copyVideo && audioPlays {
		pl.ready = true
		return pl
	}
	if !pl.copyVideo && p.Video != nil {
		from := codecLabel(p.Video.Codec)
		if p.Video.Codec == "h264" {
			from = "10-bit H.264"
		}
		pl.changes = append(pl.changes, from+" video to H.264")
	}
	seen := map[string]bool{}
	for _, a := range p.Audios {
		if a.Codec != "aac" && !seen[a.Codec] {
			seen[a.Codec] = true
			pl.changes = append(pl.changes, codecLabel(a.Codec)+" audio to AAC")
		}
	}
	if !mp4 && p.Container != "" {
		pl.changes = append(pl.changes, p.Container+" to MP4")
	}
	if dropped := len(p.Subs) - len(keptSubs(p)); dropped > 0 {
		pl.changes = append(pl.changes, fmt.Sprintf("drops %d picture-based subtitle track(s)", dropped))
	}
	return pl
}

func keptSubs(p probe) []stream {
	var out []stream
	for _, s := range p.Subs {
		if textSubs[s.Codec] {
			out = append(out, s)
		}
	}
	return out
}

func keptPics(p probe) []stream {
	var out []stream
	for _, s := range p.Pics {
		if coverCodec[s.Codec] {
			out = append(out, s)
		}
	}
	return out
}

// ffmpegArgs keeps every audio track, text subtitles, cover art, chapters and
// tags, because the converted file replaces the original.
func ffmpegArgs(in, out string, p probe, pl plan) []string {
	subs, pics := keptSubs(p), keptPics(p)
	args := []string{
		"-hide_banner", "-nostdin", "-nostats", "-loglevel", "error", "-y",
		"-i", in,
		"-map", "0:" + strconv.Itoa(p.Video.Index),
	}
	for _, group := range [][]stream{p.Audios, subs, pics} {
		for _, s := range group {
			args = append(args, "-map", "0:"+strconv.Itoa(s.Index))
		}
	}
	if pl.copyVideo {
		args = append(args, "-c:v:0", "copy")
	} else {
		args = append(args,
			"-c:v:0", "libx264", "-preset:v:0", "veryfast", "-crf:v:0", "22",
			"-pix_fmt:v:0", "yuv420p",
			"-filter:v:0", "scale=-2:'min(1080,ih)'",
		)
	}
	for i, a := range p.Audios {
		n := strconv.Itoa(i)
		if a.Codec == "aac" {
			args = append(args, "-c:a:"+n, "copy")
		} else {
			args = append(args, "-c:a:"+n, "aac", "-b:a:"+n, "160k", "-ac:a:"+n, "2")
		}
	}
	if len(subs) > 0 {
		args = append(args, "-c:s", "mov_text")
	}
	for i := range pics {
		n := strconv.Itoa(i + 1)
		args = append(args, "-c:v:"+n, "copy", "-disposition:v:"+n, "attached_pic")
	}
	return append(args,
		"-map_metadata", "0",
		"-dn",
		"-movflags", "+faststart",
		"-progress", "pipe:1",
		"-f", "mp4", out,
	)
}

// verify checks a converted file before it replaces the original.
func verify(ctx context.Context, path string, want float64) error {
	p, err := probeFile(ctx, path)
	if err != nil {
		return fmt.Errorf("converted file is unreadable: %w", err)
	}
	if !planFor(p).ready {
		return errors.New("converted file still is not browser-playable")
	}
	if want > 0 && math.Abs(p.Duration-want) > math.Max(2, want*0.01) {
		return fmt.Errorf("converted file is %.0fs long but the original is %.0fs", p.Duration, want)
	}
	return nil
}

func codecLabel(codec string) string {
	switch codec {
	case "hevc":
		return "HEVC"
	case "h264":
		return "H.264"
	case "mpeg4":
		return "MPEG-4"
	case "mpeg2video":
		return "MPEG-2"
	case "ac3":
		return "AC-3"
	case "eac3":
		return "E-AC-3"
	case "truehd":
		return "TrueHD"
	case "opus":
		return "Opus"
	case "vorbis":
		return "Vorbis"
	default:
		return strings.ToUpper(codec)
	}
}
