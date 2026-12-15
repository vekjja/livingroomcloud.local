package videos

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"os"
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
	// FPS is the video frame rate. Zero means ffprobe could not tell.
	FPS float64
	// Width and Height are the picture size. Zero means it is not known.
	Width  int
	Height int
	// Tag is the MP4 name of the video codec, such as avc1, hvc1 or hev1.
	Tag string
	// DolbyOnly marks Dolby Vision with no ordinary picture underneath
	// (profile 5). Played as plain HEVC its colours come out green and purple.
	DolbyOnly bool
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

// keepHEVC leaves HEVC video as it is and only repackages it. Chrome and
// Safari both play HEVC, and copying a film takes minutes where re-encoding
// it on a Raspberry Pi takes hours, or days on a Pi Zero. A browser with no
// HEVC decoder cannot play these files. LIVINGROOM_HEVC=convert goes back to
// converting everything to H.264.
var keepHEVC = !strings.EqualFold(strings.TrimSpace(os.Getenv("LIVINGROOM_HEVC")), "convert")

// playableVideo reports a picture a browser plays as it is.
//
// H.264 plays everywhere in 8-bit 4:2:0. HEVC is kept in 8-bit and 10-bit
// 4:2:0, which covers ordinary and HDR releases. Other HEVC forms (4:2:2,
// 12-bit) have no hardware decoder in phones and laptops, and Dolby Vision
// without a plain picture underneath needs a Dolby decoder.
func playableVideo(v *stream) bool {
	if v == nil {
		return false
	}
	switch v.Codec {
	case "h264":
		return v.PixFmt == "yuv420p" || v.PixFmt == "yuvj420p"
	case "hevc":
		return keepHEVC && !v.DolbyOnly && (v.PixFmt == "yuv420p" || v.PixFmt == "yuvj420p" || v.PixFmt == "yuv420p10le")
	}
	return false
}

// safariTag reports HEVC that Safari will open. It plays HEVC only under
// the name hvc1. ffmpeg writes hev1 unless told otherwise, and Chrome
// accepts both.
func safariTag(v *stream) bool {
	return v == nil || v.Codec != "hevc" || v.Tag == "hvc1"
}

// copyVideoArgs keeps the picture. HEVC gets the name Safari needs.
func copyVideoArgs(v *stream) []string {
	if v != nil && v.Codec == "hevc" {
		return []string{"-c:v:0", "copy", "-tag:v:0", "hvc1"}
	}
	return []string{"-c:v:0", "copy"}
}

// MP4 can hold text subtitles and JPEG or PNG cover art. Picture-based
// subtitles (Blu-ray PGS, DVD) have no MP4 form.
var (
	textSubs   = map[string]bool{"subrip": true, "srt": true, "ass": true, "ssa": true, "webvtt": true, "mov_text": true, "text": true}
	coverCodec = map[string]bool{"mjpeg": true, "png": true}
)

// probeEntries is what ffprobe is asked about a file. The answers kept
// between runs are for this question (see keptprobes.go).
const probeEntries = "format=format_name,duration:stream=index,codec_type,codec_name,codec_tag_string,pix_fmt,width,height,avg_frame_rate,r_frame_rate:stream_tags=language,title:stream_disposition=attached_pic:stream_side_data=side_data_type,dv_profile,dv_bl_signal_compatibility_id"

func probeFile(ctx context.Context, path string) (probe, error) {
	out, err := askFFprobe(ctx, path)
	if err != nil {
		return probe{}, err
	}
	return parseProbe(out, path)
}

// askFFprobe is ffprobe's answer about a file, as it gave it.
func askFFprobe(ctx context.Context, path string) ([]byte, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	out, err := exec.CommandContext(ctx, "ffprobe", "-v", "error", "-show_entries", probeEntries, "-of", "json", path).Output()
	if err != nil {
		var exit *exec.ExitError
		if errors.As(err, &exit) && len(exit.Stderr) > 0 {
			return nil, errors.New(strings.TrimSpace(string(exit.Stderr)))
		}
		return nil, err
	}
	return out, nil
}

// parseProbe reads ffprobe's JSON answer for one file.
func parseProbe(out []byte, path string) (probe, error) {
	var parsed struct {
		Format struct {
			FormatName string `json:"format_name"`
			Duration   string `json:"duration"`
		} `json:"format"`
		Streams []struct {
			Index     int    `json:"index"`
			CodecType string `json:"codec_type"`
			CodecName string `json:"codec_name"`
			CodecTag  string `json:"codec_tag_string"`
			PixFmt    string `json:"pix_fmt"`
			Width     int    `json:"width"`
			Height    int    `json:"height"`
			AvgRate   string `json:"avg_frame_rate"`
			RealRate  string `json:"r_frame_rate"`
			Tags      struct {
				Language string `json:"language"`
				Title    string `json:"title"`
			} `json:"tags"`
			Disposition struct {
				AttachedPic int `json:"attached_pic"`
			} `json:"disposition"`
			SideData []struct {
				Type    string `json:"side_data_type"`
				Profile int    `json:"dv_profile"`
				// Zero means the picture under the Dolby Vision layer is
				// not one an ordinary player can show.
				Compatible *int `json:"dv_bl_signal_compatibility_id"`
			} `json:"side_data_list"`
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
		if s.CodecType == "video" {
			st.FPS = frameRate(s.AvgRate, s.RealRate)
			st.Width, st.Height = s.Width, s.Height
			st.Tag = s.CodecTag
			for _, side := range s.SideData {
				if strings.HasPrefix(side.Type, "DOVI") && (side.Profile == 5 || side.Compatible != nil && *side.Compatible == 0) {
					st.DolbyOnly = true
				}
			}
		}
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

// frameRate reads ffprobe's "24000/1001" form. The average rate is the one
// the picture really runs at. The other is the fallback for files that do
// not store an average.
func frameRate(rates ...string) float64 {
	for _, rate := range rates {
		num, den, ok := strings.Cut(rate, "/")
		if !ok {
			den = "1"
		}
		n, errN := strconv.ParseFloat(num, 64)
		d, errD := strconv.ParseFloat(den, 64)
		if errN != nil || errD != nil || n <= 0 || d <= 0 {
			continue
		}
		return n / d
	}
	return 0
}

// keyframeGap is how many frames sit between keyframes so that one lands
// every two seconds. A seek starts at a keyframe, so two seconds is the most
// a seek has to download and decode before it can show a picture. A rate
// that cannot be right, such as a container timebase, falls back to film's.
func keyframeGap(fps float64) int {
	if fps < 10 || fps > 120 {
		fps = 24
	}
	return int(math.Round(fps * 2))
}

// planFor decides what a file needs before a browser can play it.
// English is the audio that gets kept. A file whose first track is already
// that English audio, in AAC or MP3, can play as it is.
func planFor(p probe) plan {
	pl := plan{copyVideo: playableVideo(p.Video)}
	mp4 := strings.Contains(p.Format, "mp4")
	chosen := chosenAudio(p)
	audioPlays := len(chosen) == 0 || chosen[0].Codec == "aac" || chosen[0].Codec == "mp3"
	if mp4 && pl.copyVideo && safariTag(p.Video) && audioPlays && !englishBehind(p) {
		pl.ready = true
		return pl
	}
	if !pl.copyVideo && p.Video != nil {
		from := codecLabel(p.Video.Codec)
		switch {
		case p.Video.Codec == "h264":
			from = "10-bit H.264"
		case p.Video.Codec == "hevc" && p.Video.DolbyOnly:
			from = "Dolby Vision"
		}
		pl.changes = append(pl.changes, from+" video to H.264")
	}
	if pl.copyVideo && mp4 && !safariTag(p.Video) {
		pl.changes = append(pl.changes, "HEVC named for Safari")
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

// ffmpegArgs is ffmpegArgsFor with libx264 on a machine with room to spare.
func ffmpegArgs(in, out string, p probe, pl plan) []string {
	return ffmpegArgsFor(in, out, p, pl, encoder{})
}

// ffmpegArgsFor keeps the English audio when the file has one, and otherwise
// the first audio track. Text subtitles, cover art, chapters and tags stay.
// enc says how a picture that has to be re-encoded is encoded here.
func ffmpegArgsFor(in, out string, p probe, pl plan, enc encoder) []string {
	audios, subs, pics := chosenAudio(p), keptSubs(p), keptPics(p)
	args := []string{"-hide_banner", "-nostdin", "-nostats", "-loglevel", "error", "-y"}
	// A 4K decoder keeps a set of frames for every thread it runs. Two
	// threads is what fits on a small machine next to the encoder.
	if enc.small && !pl.copyVideo {
		args = append(args, "-threads", "2")
	}
	args = append(args,
		"-i", in,
		"-map", "0:"+strconv.Itoa(p.Video.Index),
	)
	for _, group := range [][]stream{audios, subs, pics} {
		for _, s := range group {
			args = append(args, "-map", "0:"+strconv.Itoa(s.Index))
		}
	}
	switch {
	case pl.copyVideo:
		args = append(args, copyVideoArgs(p.Video)...)
	case usesHardware(p, pl, enc):
		args = append(args, hardwareVideoArgs(*p.Video)...)
	default:
		args = append(args, softwareVideoArgs(*p.Video, enc.small)...)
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

// browserAudioFile is a file a browser will open: H.264 or kept HEVC video
// and only AAC or MP3 audio. English does not have to be first. A text subtitle track is
// rejected because Chrome refuses the whole file.
func browserAudioFile(p probe) error {
	if !playableVideo(p.Video) || !safariTag(p.Video) {
		return errors.New("converted video is not one a browser plays")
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
