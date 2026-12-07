package videos

import (
	"context"
	"crypto/sha1"
	"encoding/hex"
	"fmt"
	"log/slog"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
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
	// Video is the picture's codec, so a player that fails on a kept HEVC
	// file can say that the browser is the reason.
	Video *VideoTrack `json:"video,omitempty"`
	// Duration is the video's length in seconds.
	Duration float64 `json:"duration,omitempty"`
	// Repackage says the device can send this video repackaged for a
	// browser as it is watched, so it does not have to be converted first.
	Repackage bool `json:"repackage,omitempty"`
}

// VideoTrack describes the picture.
type VideoTrack struct {
	Codec  string `json:"codec"`
	Width  int    `json:"width,omitempty"`
	Height int    `json:"height,omitempty"`
	// TenBit marks 10-bit video, which is how HDR is stored.
	TenBit bool `json:"tenBit,omitempty"`
}

// probes remembers what ffprobe said about a file. The track list, the
// subtitles and an audio switch all ask about the video that is playing, and
// each ffprobe is a new process reading the disk the movie is coming from.
// The key holds the size and modified time, so a replaced file is read again.
var probes = probeCache{items: map[string]probe{}}

const probeCacheSize = 64

type probeCache struct {
	mu    sync.Mutex
	items map[string]probe
	order []string
}

func (c *probeCache) get(key string) (probe, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	p, ok := c.items[key]
	return p, ok
}

func (c *probeCache) put(key string, p probe) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if _, ok := c.items[key]; ok {
		return
	}
	c.items[key] = p
	c.order = append(c.order, key)
	if len(c.order) > probeCacheSize {
		delete(c.items, c.order[0])
		c.order = c.order[1:]
	}
}

// probeFn is ffprobe. Tests replace it to count how often the disk is read.
var probeFn = probeFile

// probeCached is probeFile with the answer kept for the next caller.
func probeCached(ctx context.Context, full string) (probe, os.FileInfo, error) {
	info, err := os.Stat(full)
	if err != nil {
		return probe{}, nil, err
	}
	key := full + "\x00" + stampOf(info)
	if p, ok := probes.get(key); ok {
		return p, info, nil
	}
	p, err := probeFn(ctx, full)
	if err != nil {
		return probe{}, nil, err
	}
	probes.put(key, p)
	return p, info, nil
}

// Tracks lists the audio languages and text subtitles in a ready video.
func (l *Library) Tracks(ctx context.Context, virtual string) (mediaTracks, error) {
	full, err := l.Source(virtual)
	if err != nil {
		return mediaTracks{}, err
	}
	p, _, err := probeCached(ctx, full)
	if err != nil {
		return mediaTracks{}, err
	}
	out := mediaTracks{Audios: []MediaTrack{}, Subs: []MediaTrack{}, Duration: p.Duration}
	out.Repackage = HasFFmpeg() && repackableVideo(p.Video)
	if v := p.Video; v != nil {
		out.Video = &VideoTrack{Codec: v.Codec, Width: v.Width, Height: v.Height, TenBit: strings.Contains(v.PixFmt, "10")}
	}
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
//
// A player asks for the same file many times: once to start and again for
// every seek. Once the copy exists, each of those is two stat calls.
func (l *Library) Playable(ctx context.Context, virtual string, audio int) (string, error) {
	full, err := l.browserSource(virtual)
	if err != nil {
		return "", err
	}
	if audio <= 0 {
		return full, nil
	}
	info, err := os.Stat(full)
	if err != nil {
		return "", err
	}
	dest := filepath.Join(l.trackDir(), trackName(full, info, audio)+".mp4")
	if st, ok := builtTrack(dest); ok {
		keepTrack(dest, st)
		return dest, nil
	}
	p, _, err := probeCached(ctx, full)
	if err != nil {
		return "", err
	}
	if p.Video == nil || audio >= len(p.Audios) {
		return "", os.ErrNotExist
	}
	err = l.buildTrack(ctx, dest, true, "could not switch audio", func(tmp string) []string {
		return audioSwitchArgs(full, tmp, p, audio)
	})
	if err != nil {
		return "", err
	}
	return dest, nil
}

// SubtitleFile is a WebVTT copy of one text subtitle track.
// A video that has not been converted has its subtitles read from the file
// as it arrived: a browser that plays it directly shows them as WebVTT.
func (l *Library) SubtitleFile(ctx context.Context, virtual string, index int) (string, error) {
	full, err := l.Source(virtual)
	if err != nil {
		return "", err
	}
	if index < 0 {
		return "", os.ErrNotExist
	}
	info, err := os.Stat(full)
	if err != nil {
		return "", err
	}
	dest := filepath.Join(l.trackDir(), trackName(full, info, index)+".vtt")
	if _, ok := builtTrack(dest); ok {
		return dest, nil
	}
	p, _, err := probeCached(ctx, full)
	if err != nil {
		return "", err
	}
	subs := keptSubs(p)
	if index >= len(subs) {
		return "", os.ErrNotExist
	}
	err = l.buildTrack(ctx, dest, false, "could not read subtitles", func(tmp string) []string {
		return []string{
			"-hide_banner", "-nostdin", "-loglevel", "error", "-y",
			"-i", full,
			"-map", "0:" + strconv.Itoa(subs[index].Index),
			"-f", "webvtt", tmp,
		}
	})
	if err != nil {
		return "", err
	}
	return dest, nil
}

func builtTrack(dest string) (os.FileInfo, bool) {
	st, err := os.Stat(dest)
	return st, err == nil && st.Size() > 0
}

// keepTrack marks an audio copy as still in use, at most once a day, so
// pruneTracks leaves it alone.
func keepTrack(dest string, st os.FileInfo) {
	if time.Since(st.ModTime()) > 24*time.Hour {
		now := time.Now()
		_ = os.Chtimes(dest, now, now)
	}
}

// trackBuildLimit is the longest one ffmpeg run may take. An audio copy of a
// long movie on a slow disk needs minutes, not hours.
const trackBuildLimit = 45 * time.Minute

type trackBuild struct {
	done chan struct{}
	err  error
}

// builds holds the track files being written now, keyed by the finished
// file's path.
var builds = struct {
	mu      sync.Mutex
	running map[string]*trackBuild
}{running: map[string]*trackBuild{}}

// audioGate lets one audio copy be written at a time. Each one reads and
// writes a whole movie. Subtitles are small and do not wait behind it.
var audioGate = make(chan struct{}, 1)

// buildTrack writes dest with ffmpeg unless it is already being written, and
// waits for it. The work does not belong to the request that asked first. A
// browser gives up on a slow answer and asks again, and a build tied to the
// request would be killed and started over each time. Here the second
// request joins the build the first one began.
func (l *Library) buildTrack(ctx context.Context, dest string, heavy bool, what string, args func(tmp string) []string) error {
	builds.mu.Lock()
	b, ok := builds.running[dest]
	if !ok {
		b = &trackBuild{done: make(chan struct{})}
		builds.running[dest] = b
		go func() {
			b.err = l.runTrackBuild(dest, heavy, what, args)
			builds.mu.Lock()
			delete(builds.running, dest)
			builds.mu.Unlock()
			close(b.done)
		}()
	}
	builds.mu.Unlock()
	select {
	case <-b.done:
		return b.err
	case <-ctx.Done():
		return ctx.Err()
	}
}

func (l *Library) runTrackBuild(dest string, heavy bool, what string, args func(tmp string) []string) error {
	ctx, cancel := context.WithTimeout(l.lifetime(), trackBuildLimit)
	defer cancel()
	if heavy {
		select {
		case audioGate <- struct{}{}:
			defer func() { <-audioGate }()
		case <-ctx.Done():
			return ctx.Err()
		}
	}
	// Another build may have finished this file while this one waited.
	if _, ok := builtTrack(dest); ok {
		return nil
	}
	if err := os.MkdirAll(filepath.Dir(dest), 0o755); err != nil {
		return err
	}
	tmp := dest + ".part"
	defer os.Remove(tmp)
	started := time.Now()
	cmd := exec.CommandContext(ctx, "ffmpeg", args(tmp)...)
	if out, err := cmd.CombinedOutput(); err != nil {
		msg := strings.TrimSpace(string(out))
		if msg == "" {
			msg = err.Error()
		}
		return fmt.Errorf("%s: %s", what, msg)
	}
	if err := os.Rename(tmp, dest); err != nil {
		return err
	}
	if heavy {
		slog.Info("🎬 audio copy written", "file", filepath.Base(dest), "took", time.Since(started).Round(time.Second).String())
	}
	return nil
}

// lifetime ends when the server stops, so a build does not outlive it.
func (l *Library) lifetime() context.Context {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.life != nil {
		return l.life
	}
	return context.Background()
}

func (l *Library) trackDir() string {
	base := l.Cache
	if base == "" {
		base = os.TempDir()
	}
	return filepath.Join(filepath.Dir(base), "tracks")
}

// trackStem names every track file cut from one version of one video.
func trackStem(full string, modUnix int64) string {
	sum := sha1.Sum([]byte(full))
	return hex.EncodeToString(sum[:]) + "-" + strconv.FormatInt(modUnix, 10)
}

func trackName(full string, info os.FileInfo, index int) string {
	return trackStem(full, info.ModTime().Unix()) + "-" + strconv.Itoa(index)
}

// An audio copy is a second full-size movie. One that nobody has played for
// this long is deleted, and written again if it is ever asked for.
const audioCopyKeep = 30 * 24 * time.Hour

// trackFile is a name trackName made. Nothing else in the folder is touched.
var trackFile = regexp.MustCompile(`^[0-9a-f]{40}-\d+-\d+\.(mp4|vtt)(\.part)?$`)

// pruneTracks deletes subtitle and audio copies whose video is gone, renamed
// or replaced, and audio copies nobody plays any more. Without it every
// audio switch would leave a movie-sized file on the disk for good.
func (l *Library) pruneTracks() {
	l.mu.Lock()
	if time.Since(l.tracksPruned) < time.Hour {
		l.mu.Unlock()
		return
	}
	l.tracksPruned = time.Now()
	current := map[string]bool{}
	for _, e := range l.entries {
		if e.full == "" || e.Status != Ready {
			continue
		}
		if _, nanos, ok := strings.Cut(e.stamp, ":"); ok {
			if n, err := strconv.ParseInt(nanos, 10, 64); err == nil {
				current[trackStem(e.full, time.Unix(0, n).Unix())] = true
			}
		}
	}
	l.mu.Unlock()
	// An empty library is more likely a disk that is not mounted than a
	// library with no videos. Keep what is there.
	if len(current) == 0 {
		return
	}
	dir := l.trackDir()
	files, err := os.ReadDir(dir)
	if err != nil {
		return
	}
	builds.mu.Lock()
	busy := make(map[string]bool, len(builds.running))
	for dest := range builds.running {
		busy[filepath.Base(dest)] = true
	}
	builds.mu.Unlock()
	for _, f := range files {
		name := f.Name()
		if f.IsDir() || !trackFile.MatchString(name) || busy[name] || busy[strings.TrimSuffix(name, ".part")] {
			continue
		}
		info, err := f.Info()
		if err != nil {
			continue
		}
		stem := strings.TrimSuffix(name, ".part")
		stem = strings.TrimSuffix(stem, filepath.Ext(stem))
		if cut := strings.LastIndex(stem, "-"); cut > 0 {
			stem = stem[:cut]
		}
		reason := ""
		switch {
		case strings.HasSuffix(name, ".part"):
			reason = "unfinished"
		case !current[stem]:
			reason = "video changed or removed"
		case strings.HasSuffix(name, ".mp4") && time.Since(info.ModTime()) > audioCopyKeep:
			reason = "not played recently"
		default:
			continue
		}
		if err := os.Remove(filepath.Join(dir, name)); err == nil {
			slog.Info("🧹 removed track file", "file", name, "size", info.Size(), "reason", reason)
		}
	}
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
	args = append(args, copyVideoArgs(p.Video)...)
	args = append(args, "-sn", "-dn", "-map_chapters", "-1")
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
	args = append(args, copyVideoArgs(p.Video)...)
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
