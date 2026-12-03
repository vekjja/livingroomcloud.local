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
	Index    int
	Codec    string
	PixFmt   string
	Language string
	Title    string
}

type probe struct {
	Container string
	Format    string
	Duration  float64
	Video     *stream
	Audios    []stream
	Subs      []stream
	Pics      []stream
	Extra     int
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
		"-show_entries", "format=format_name,duration:stream=index,codec_type,codec_name,pix_fmt:stream_tags=language,title:stream_disposition=attached_pic",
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
			Index     int    `json:"index"`
			CodecType string `json:"codec_type"`
			CodecName string `json:"codec_name"`
			PixFmt    string `json:"pix_fmt"`
			Tags      struct {
				Language string `json:"language"`
				Title    string `json:"title"`
			} `json:"tags"`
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
		st := stream{Index: s.Index, Codec: s.CodecName, PixFmt: s.PixFmt, Language: s.Tags.Language, Title: s.Tags.Title}
		switch {
		case s.CodecType == "video" && s.Disposition.AttachedPic == 1:
			p.Pics = append(p.Pics, st)
		case s.CodecType == "video" && p.Video == nil:
			p.Video = &st
		case s.CodecType == "audio":
			p.Audios = append(p.Audios, st)
		case s.CodecType == "subtitle":
			p.Subs = append(p.Subs, st)
		case s.CodecType != "":
			p.Extra++
		}
	}
	return p, nil
}

// planFor decides what a file needs before every browser can play it.
// English is the audio that gets kept. A file whose first track is already
// that English audio, in AAC or MP3, can play as it is.
func planFor(p probe) plan {
	pl := plan{
		copyVideo: p.Video != nil && p.Video.Codec == "h264" && (p.Video.PixFmt == "yuv420p" || p.Video.PixFmt == "yuvj420p"),
	}
	mp4 := strings.Contains(p.Format, "mp4")
	chosen := chosenAudio(p)
	audioPlays := len(chosen) == 0 || chosen[0].Codec == "aac" || chosen[0].Codec == "mp3"
	if mp4 && pl.copyVideo && audioPlays && !englishBehind(p) {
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
	for _, a := range chosen {
		if a.Codec != "aac" && a.Codec != "mp3" {
			pl.changes = append(pl.changes, codecLabel(a.Codec)+" audio to AAC")
		}
	}
	if englishBehind(p) && audioPlays {
		pl.changes = append(pl.changes, "English audio")
	}
	if !mp4 && p.Container != "" {
		pl.changes = append(pl.changes, p.Container+" to MP4")
	}
	if textSubsNeedConversion(p) {
		pl.changes = append(pl.changes, "text subtitles to mov_text")
	}
	if dropped := len(p.Subs) - len(keptSubs(p)); dropped > 0 {
		pl.changes = append(pl.changes, fmt.Sprintf("drops %d picture-based subtitle track(s)", dropped))
	}
	return pl
}

// chosenAudio is the English track when one is labeled, otherwise the first.
func chosenAudio(p probe) []stream {
	if len(p.Audios) == 0 {
		return nil
	}
	if eng, ok := englishAudio(p.Audios); ok {
		return []stream{eng}
	}
	return []stream{p.Audios[0]}
}

// englishBehind reports that an English track is present and is not the one
// a browser would play first.
func englishBehind(p probe) bool {
	eng, ok := englishAudio(p.Audios)
	return ok && len(p.Audios) > 0 && p.Audios[0].Index != eng.Index
}

func englishAudio(audios []stream) (stream, bool) {
	for _, a := range audios {
		if isEnglish(a) {
			return a, true
		}
	}
	return stream{}, false
}

func isEnglish(s stream) bool {
	switch strings.ToLower(strings.TrimSpace(s.Language)) {
	case "en", "eng", "english":
		return true
	}
	return strings.Contains(strings.ToLower(s.Title), "english")
}

func textSubsNeedConversion(p probe) bool {
	for _, s := range keptSubs(p) {
		if s.Codec != "mov_text" {
			return true
		}
	}
	return false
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

// ffmpegArgs keeps the English audio when the file has one, and otherwise the
// first audio track. Text subtitles, cover art, chapters and tags stay.
func ffmpegArgs(in, out string, p probe, pl plan) []string {
	audios, subs, pics := chosenAudio(p), keptSubs(p), keptPics(p)
	args := []string{
		"-hide_banner", "-nostdin", "-nostats", "-loglevel", "error", "-y",
		"-i", in,
		"-map", "0:" + strconv.Itoa(p.Video.Index),
	}
	for _, group := range [][]stream{audios, subs, pics} {
		for _, s := range group {
			args = append(args, "-map", "0:"+strconv.Itoa(s.Index))
		}
	}
	if pl.copyVideo {
		args = append(args, "-c:v:0", "copy")
	} else {
		// A keyframe every two seconds lets a seek start on the next small
		// piece of the file. The rate cap stops an action scene from jumping
		// past what the link can deliver, which is when the picture stalls.
		args = append(args,
			"-c:v:0", "libx264", "-preset:v:0", "veryfast", "-crf:v:0", "22",
			"-pix_fmt:v:0", "yuv420p",
			"-g:v:0", "48", "-keyint_min:v:0", "48", "-sc_threshold:v:0", "0",
			"-maxrate:v:0", "8M", "-bufsize:v:0", "16M",
			"-filter:v:0", "scale=-2:'min(1080,ih)'",
		)
	}
	for i, a := range audios {
		n := strconv.Itoa(i)
		if a.Codec == "aac" || a.Codec == "mp3" {
			args = append(args, "-c:a:"+n, "copy")
		} else {
			args = append(args, "-c:a:"+n, "aac", "-b:a:"+n, "160k", "-ac:a:"+n, "2")
		}
		args = append(args, streamMeta("a:"+n, a)...)
		args = append(args, "-disposition:a:"+n, "default")
	}
	if len(subs) > 0 {
		args = append(args, "-c:s", "mov_text", "-disposition:s", "0")
		for i, s := range subs {
			args = append(args, streamMeta("s:"+strconv.Itoa(i), s)...)
		}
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

// browserAudioFile is a file a browser will open: H.264 video and only AAC
// or MP3 audio. English does not have to be first. A text subtitle track is
// rejected because Chrome refuses the whole file.
func browserAudioFile(p probe) error {
	if p.Video == nil || p.Video.Codec != "h264" || (p.Video.PixFmt != "yuv420p" && p.Video.PixFmt != "yuvj420p") {
		return errors.New("converted video is not H.264")
	}
	if !strings.Contains(p.Format, "mp4") {
		return errors.New("converted file is not an MP4")
	}
	if len(p.Audios) == 0 {
		return errors.New("converted file has no audio")
	}
	for _, a := range p.Audios {
		if a.Codec != "aac" && a.Codec != "mp3" {
			return fmt.Errorf("converted audio %s is not supported by the browser", a.Codec)
		}
	}
	if len(p.Subs) > 0 || len(p.Pics) > 0 || p.Extra > 0 {
		return errors.New("converted file has a track the browser cannot play")
	}
	return nil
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

func streamMeta(spec string, s stream) []string {
	var args []string
	if lang := strings.TrimSpace(s.Language); lang != "" {
		args = append(args, "-metadata:s:"+spec, "language="+lang)
	}
	if title := strings.TrimSpace(s.Title); title != "" {
		args = append(args, "-metadata:s:"+spec, "title="+title)
	}
	return args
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
