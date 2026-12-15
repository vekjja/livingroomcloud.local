package music

import (
	"context"
	"crypto/sha1"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
)

// The words of a song. They are looked for where they are nearest: in a file
// beside the song, "Song.lrc" or "Song.txt", then inside the song, and then,
// where the store may be asked about music (Lookup), at LRCLIB, which is
// free and asks for no account. Only the song's name, its artist, its album
// and its length are sent. An answer is kept on the device, so each song is
// asked about once.

// lyricsEndpoint is LRCLIB. Tests put their own in its place.
var lyricsEndpoint = "https://lrclib.net/api"

// lyricsAgain is how long "nobody has the words" is believed.
const lyricsAgain = 30 * 24 * time.Hour

// ErrLyricsAway means the words could not be asked for now. It is not the
// same as there being none.
var ErrLyricsAway = errors.New("the lyrics could not be asked for")

// LyricLine is one line and when it is sung, in milliseconds.
type LyricLine struct {
	At   int    `json:"at"`
	Text string `json:"text"`
}

// Lyrics is the words of a song. Lines has them with their times, when
// those are known, and Text without.
type Lyrics struct {
	Text  string      `json:"text,omitempty"`
	Lines []LyricLine `json:"lines,omitempty"`
	// Instrumental says the song has no words.
	Instrumental bool `json:"instrumental,omitempty"`
	// From is where they are from: "file", "song" or "web".
	From string `json:"from,omitempty"`
}

// keptLyrics is an answer from the web as it is kept.
type keptLyrics struct {
	Asked int64 `json:"asked"`
	Lyrics
}

var (
	// lineTime is the time at the start of a line with times: "[01:23.45]".
	lineTime = regexp.MustCompile(`^\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]`)
	// lineNote is what a file with times says about itself: "[ar:Artist]".
	lineNote = regexp.MustCompile(`^\[[a-zA-Z#]+:[^\]]*\]\s*$`)
)

// readLyrics reads words as they are written down: with a time before each
// line, as an .lrc file has them, or plain.
func readLyrics(written string) Lyrics {
	var lyrics Lyrics
	var plain []string
	for _, line := range strings.Split(strings.ReplaceAll(written, "\r", ""), "\n") {
		line = strings.TrimSpace(strings.TrimPrefix(line, "\ufeff"))
		if lineNote.MatchString(line) {
			continue
		}
		// One line may be sung at several times, and has them all in front.
		var times []int
		for {
			m := lineTime.FindStringSubmatch(line)
			if m == nil {
				break
			}
			minutes, _ := strconv.Atoi(m[1])
			seconds, _ := strconv.Atoi(m[2])
			part := 0
			if m[3] != "" {
				// "5" is half a second, "45" 450 ms, and "450" the same.
				part, _ = strconv.Atoi((m[3] + "00")[:3])
			}
			times = append(times, (minutes*60+seconds)*1000+part)
			line = strings.TrimSpace(line[len(m[0]):])
		}
		for _, at := range times {
			lyrics.Lines = append(lyrics.Lines, LyricLine{At: at, Text: line})
		}
		plain = append(plain, line)
	}
	sort.SliceStable(lyrics.Lines, func(a, b int) bool { return lyrics.Lines[a].At < lyrics.Lines[b].At })
	if len(lyrics.Lines) > 0 {
		// The words in the order they are sung.
		plain = plain[:0]
		for _, line := range lyrics.Lines {
			plain = append(plain, line.Text)
		}
	}
	lyrics.Text = strings.TrimSpace(strings.Join(plain, "\n"))
	return lyrics
}

// has reports whether there is anything to show.
func (l Lyrics) has() bool { return l.Text != "" || l.Instrumental }

// lyricsBeside reads the words from a file beside the song.
func lyricsBeside(path string) Lyrics {
	stem := strings.TrimSuffix(path, filepath.Ext(path))
	for _, ext := range []string{".lrc", ".LRC", ".txt"} {
		info, err := os.Stat(stem + ext)
		if err != nil || info.IsDir() || info.Size() > 256<<10 {
			continue
		}
		body, err := os.ReadFile(stem + ext)
		if err != nil {
			continue
		}
		if lyrics := readLyrics(string(body)); lyrics.has() {
			lyrics.From = "file"
			return lyrics
		}
	}
	return Lyrics{}
}

// Lyrics answers with the words of the song at path, which is one of the
// library's. No words is an answer too: nothing in it, and no error.
func (l *Library) Lyrics(ctx context.Context, path string) (Lyrics, error) {
	l.mu.Lock()
	song, ok := l.songs[path]
	if ok {
		song = l.named(song)
	}
	lookup := l.Lookup
	l.mu.Unlock()
	if !ok {
		return Lyrics{}, os.ErrNotExist
	}
	if lyrics := lyricsBeside(path); lyrics.has() {
		return lyrics, nil
	}
	if tags := readTags(path); tags != nil {
		if lyrics := readLyrics(tags.Lyrics()); lyrics.has() {
			lyrics.From = "song"
			return lyrics, nil
		}
	}
	if song.Title == "" || song.Artist == "" {
		return Lyrics{}, nil
	}
	sum := sha1.Sum([]byte(Plain(song.Artist) + "\x00" + Plain(song.Title)))
	file := filepath.Join(l.data, "lyrics", hex.EncodeToString(sum[:10])+".json")
	var kept keptLyrics
	if body, err := os.ReadFile(file); err == nil && json.Unmarshal(body, &kept) == nil {
		if kept.has() || time.Since(time.UnixMilli(kept.Asked)) < lyricsAgain {
			return kept.Lyrics, nil
		}
	}
	if !lookup {
		return Lyrics{}, nil
	}
	found, err := askLyrics(ctx, song)
	if err != nil {
		return Lyrics{}, err
	}
	if found.has() {
		found.From = "web"
	}
	// Kept, so that the song is asked about once. Without that the words are
	// still shown, and are asked for again the next time.
	if err := writeJSON(file, keptLyrics{Asked: time.Now().UnixMilli(), Lyrics: found}); err != nil {
		slog.Warn("🎤 could not keep the lyrics", "err", err)
	}
	return found, nil
}

// webLyrics is one answer from LRCLIB.
type webLyrics struct {
	Duration     float64 `json:"duration"`
	Instrumental bool    `json:"instrumental"`
	Plain        string  `json:"plainLyrics"`
	Synced       string  `json:"syncedLyrics"`
}

func (w webLyrics) lyrics() Lyrics {
	if w.Synced != "" {
		if lyrics := readLyrics(w.Synced); lyrics.has() {
			return lyrics
		}
	}
	lyrics := readLyrics(w.Plain)
	lyrics.Instrumental = w.Instrumental && lyrics.Text == ""
	return lyrics
}

// askLyrics asks LRCLIB for the words of a song: first for just this song,
// by its length too, and then for any it has under that name by that artist.
func askLyrics(ctx context.Context, song Song) (Lyrics, error) {
	q := url.Values{}
	q.Set("artist_name", song.Artist)
	q.Set("track_name", clean(featuring.ReplaceAllString(song.Title, "")))
	exact := url.Values{}
	for name, value := range q {
		exact[name] = value
	}
	if song.Album != "" {
		exact.Set("album_name", song.Album)
	}
	seconds := float64(song.DurationMs) / 1000
	if seconds > 0 {
		exact.Set("duration", strconv.Itoa(int(seconds+0.5)))
		var one webLyrics
		switch status, err := getLyrics(ctx, "/get?"+exact.Encode(), &one); {
		case err != nil:
			return Lyrics{}, err
		case status == http.StatusOK:
			if lyrics := one.lyrics(); lyrics.has() {
				return lyrics, nil
			}
		}
	}
	var many []webLyrics
	if status, err := getLyrics(ctx, "/search?"+q.Encode(), &many); err != nil {
		return Lyrics{}, err
	} else if status != http.StatusOK {
		return Lyrics{}, nil
	}
	// The one that is as long as the song is the same recording. Without
	// one, any has the words, and may not have the times.
	var best *webLyrics
	for i := range many {
		one := &many[i]
		if !one.lyrics().has() {
			continue
		}
		near := seconds > 0 && one.Duration > 0 && abs(one.Duration-seconds) <= 3
		if near {
			best = one
			break
		}
		if best == nil {
			best = one
		}
	}
	if best == nil {
		return Lyrics{}, nil
	}
	lyrics := best.lyrics()
	if seconds > 0 && best.Duration > 0 && abs(best.Duration-seconds) > 3 {
		// Another recording is sung at other times.
		lyrics.Lines = nil
	}
	return lyrics, nil
}

func abs(n float64) float64 {
	if n < 0 {
		return -n
	}
	return n
}

// getLyrics asks LRCLIB one question. It answers with the status, and reads
// the answer into `into` when that is 200.
func getLyrics(ctx context.Context, question string, into any) (int, error) {
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, lyricsEndpoint+question, nil)
	if err != nil {
		return 0, err
	}
	req.Header.Set("User-Agent", "LivingRoomCloud")
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return 0, ErrLyricsAway
	}
	defer res.Body.Close()
	body, err := io.ReadAll(io.LimitReader(res.Body, 2<<20))
	if err != nil || res.StatusCode >= 500 || res.StatusCode == http.StatusTooManyRequests {
		return 0, ErrLyricsAway
	}
	if res.StatusCode == http.StatusOK && json.Unmarshal(body, into) != nil {
		return 0, ErrLyricsAway
	}
	return res.StatusCode, nil
}
