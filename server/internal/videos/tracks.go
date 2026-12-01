package videos

import (
	"context"
	"crypto/sha1"
	"encoding/hex"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
)

// MediaTrack is one audio language or text subtitle a browser can switch to.
type MediaTrack struct {
	Index    int    `json:"index"`
	Label    string `json:"label"`
	Language string `json:"language"`
	Codec    string `json:"codec,omitempty"`
}

type mediaTracks struct {
	Audios []MediaTrack `json:"audios"`
	Subs   []MediaTrack `json:"subs"`
}

var trackBuilds sync.Mutex

// Tracks lists the audio languages and text subtitles in a ready video.
func (l *Library) Tracks(ctx context.Context, virtual string) (mediaTracks, error) {
	full, err := l.Source(virtual)
	if err != nil {
		return mediaTracks{}, err
	}
	p, err := probeFile(ctx, full)
	if err != nil {
		return mediaTracks{}, err
	}
	out := mediaTracks{Audios: []MediaTrack{}, Subs: []MediaTrack{}}
	for i, s := range p.Audios {
		out.Audios = append(out.Audios, MediaTrack{Index: i, Label: trackLabel("audio", i, s), Language: s.Language, Codec: s.Codec})
	}
	for i, s := range keptSubs(p) {
		out.Subs = append(out.Subs, MediaTrack{Index: i, Label: trackLabel("subtitle", i, s), Language: s.Language})
	}
	return out, nil
}

// Playable is the file a browser should open for this audio track. The first
// track is the video itself. Another language is a cached copy with that
// audio placed first, so browsers that only play one track still hear it.
func (l *Library) Playable(ctx context.Context, virtual string, audio int) (string, error) {
	full, err := l.Source(virtual)
	if err != nil {
		return "", err
	}
	if audio <= 0 {
		return full, nil
	}
	p, err := probeFile(ctx, full)
	if err != nil {
		return "", err
	}
	if p.Video == nil || audio >= len(p.Audios) {
		return "", os.ErrNotExist
	}
	info, err := os.Stat(full)
	if err != nil {
		return "", err
	}
	dest := filepath.Join(l.trackDir(), trackName(full, info, audio)+".mp4")
	trackBuilds.Lock()
	defer trackBuilds.Unlock()
	if st, err := os.Stat(dest); err == nil && st.Size() > 0 {
		return dest, nil
	}
	if err := os.MkdirAll(filepath.Dir(dest), 0o755); err != nil {
		return "", err
	}
	tmp := dest + ".part"
	defer os.Remove(tmp)
	cmd := exec.CommandContext(ctx, "ffmpeg", audioSwitchArgs(full, tmp, p, audio)...)
	if out, err := cmd.CombinedOutput(); err != nil {
		msg := strings.TrimSpace(string(out))
		if msg == "" {
			msg = err.Error()
		}
		return "", fmt.Errorf("could not switch audio: %s", msg)
	}
	if err := os.Rename(tmp, dest); err != nil {
		return "", err
	}
	return dest, nil
}

// SubtitleFile is a WebVTT copy of one text subtitle track.
func (l *Library) SubtitleFile(ctx context.Context, virtual string, index int) (string, error) {
	full, err := l.Source(virtual)
	if err != nil {
		return "", err
	}
	p, err := probeFile(ctx, full)
	if err != nil {
		return "", err
	}
	subs := keptSubs(p)
	if index < 0 || index >= len(subs) {
		return "", os.ErrNotExist
	}
	info, err := os.Stat(full)
	if err != nil {
		return "", err
	}
	dest := filepath.Join(l.trackDir(), trackName(full, info, index)+".vtt")
	trackBuilds.Lock()
	defer trackBuilds.Unlock()
	if st, err := os.Stat(dest); err == nil && st.Size() > 0 {
		return dest, nil
	}
	if err := os.MkdirAll(filepath.Dir(dest), 0o755); err != nil {
		return "", err
	}
	tmp := dest + ".part"
	defer os.Remove(tmp)
	cmd := exec.CommandContext(ctx, "ffmpeg",
		"-hide_banner", "-nostdin", "-loglevel", "error", "-y",
		"-i", full,
		"-map", "0:"+strconv.Itoa(subs[index].Index),
		"-f", "webvtt", tmp,
	)
	if out, err := cmd.CombinedOutput(); err != nil {
		msg := strings.TrimSpace(string(out))
		if msg == "" {
			msg = err.Error()
		}
		return "", fmt.Errorf("could not read subtitles: %s", msg)
	}
	if err := os.Rename(tmp, dest); err != nil {
		return "", err
	}
	return dest, nil
}

func (l *Library) trackDir() string {
	base := l.Cache
	if base == "" {
		base = os.TempDir()
	}
	return filepath.Join(filepath.Dir(base), "tracks")
}

func trackName(full string, info os.FileInfo, index int) string {
	sum := sha1.Sum([]byte(full))
	return hex.EncodeToString(sum[:]) + "-" + strconv.FormatInt(info.ModTime().Unix(), 10) + "-" + strconv.Itoa(index)
}

// audioOrderArgs remuxes a video so the chosen audio track is first and
// marked default. Other languages stay. Subtitles and cover art are left
// out: a QuickTime text track in the MP4 makes browsers reject the file.
func audioOrderArgs(full, dest string, p probe, n int) []string {
	audios := orderedAudios(p.Audios, n)
	args := []string{
		"-hide_banner", "-nostdin", "-nostats", "-loglevel", "error", "-y",
		"-i", full,
		"-map", "0:" + strconv.Itoa(p.Video.Index),
	}
	for _, a := range audios {
		args = append(args, "-map", "0:"+strconv.Itoa(a.Index))
	}
	args = append(args, "-c:v:0", "copy", "-sn", "-dn", "-map_chapters", "-1")
	for i, a := range audios {
		id := strconv.Itoa(i)
		if a.Codec == "aac" || a.Codec == "mp3" {
			args = append(args, "-c:a:"+id, "copy")
		} else {
			args = append(args, "-c:a:"+id, "aac", "-b:a:"+id, "160k", "-ac:a:"+id, "2")
		}
		args = append(args, streamMeta("a:"+id, a)...)
		disp := "0"
		if i == 0 {
			disp = "default"
		}
		args = append(args, "-disposition:a:"+id, disp)
	}
	// No +faststart. That flag rewrites the whole file after the copy, and the
	// progress stays at 99% for the entire rewrite. The file is played from
	// this machine with range requests, so the index can sit at the end.
	return append(args,
		"-map_metadata", "0",
		"-progress", "pipe:1",
		"-f", "mp4", dest,
	)
}

func orderedAudios(audios []stream, n int) []stream {
	if n <= 0 || n >= len(audios) {
		return audios
	}
	out := make([]stream, 0, len(audios))
	out = append(out, audios[n])
	for i, a := range audios {
		if i != n {
			out = append(out, a)
		}
	}
	return out
}

func audioSwitchArgs(full, dest string, p probe, n int) []string {
	a := p.Audios[n]
	args := []string{
		"-hide_banner", "-nostdin", "-loglevel", "error", "-y",
		"-i", full,
		"-map", "0:" + strconv.Itoa(p.Video.Index),
		"-map", "0:" + strconv.Itoa(a.Index),
	}
	for _, s := range keptSubs(p) {
		args = append(args, "-map", "0:"+strconv.Itoa(s.Index))
	}
	args = append(args, "-c:v", "copy")
	if a.Codec == "aac" {
		args = append(args, "-c:a", "copy")
	} else {
		args = append(args, "-c:a", "aac", "-b:a", "160k", "-ac", "2")
	}
	args = append(args, streamMeta("a:0", a)...)
	if len(keptSubs(p)) > 0 {
		args = append(args, "-c:s", "mov_text")
	}
	// The temporary path does not end in .mp4, so the muxer has to be named.
	return append(args, "-movflags", "+faststart", "-f", "mp4", dest)
}

func trackLabel(kind string, n int, s stream) string {
	if title := strings.TrimSpace(s.Title); title != "" {
		return title
	}
	if name := languageName(s.Language); name != "" {
		return name
	}
	if kind == "subtitle" {
		return fmt.Sprintf("Subtitle %d", n+1)
	}
	return fmt.Sprintf("Audio %d", n+1)
}

func languageName(code string) string {
	switch strings.ToLower(strings.TrimSpace(code)) {
	case "ja", "jpn":
		return "Japanese"
	case "en", "eng":
		return "English"
	case "fr", "fra", "fre":
		return "French"
	case "es", "spa":
		return "Spanish"
	case "de", "deu", "ger":
		return "German"
	case "it", "ita":
		return "Italian"
	case "ko", "kor":
		return "Korean"
	case "zh", "zho", "chi":
		return "Chinese"
	case "ru", "rus":
		return "Russian"
	case "pt", "por":
		return "Portuguese"
	case "hi", "hin":
		return "Hindi"
	case "th", "tha":
		return "Thai"
	case "sv", "swe":
		return "Swedish"
	case "da", "dan":
		return "Danish"
	case "no", "nor":
		return "Norwegian"
	case "fi", "fin":
		return "Finnish"
	case "nl", "nld", "dut":
		return "Dutch"
	case "pl", "pol":
		return "Polish"
	case "ar", "ara":
		return "Arabic"
	case "tr", "tur":
		return "Turkish"
	case "cs", "ces", "cze":
		return "Czech"
	case "hu", "hun":
		return "Hungarian"
	case "ro", "ron", "rum":
		return "Romanian"
	case "uk", "ukr":
		return "Ukrainian"
	default:
		return ""
	}
}
