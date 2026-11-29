package videos

import (
	"fmt"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
)

var (
	yearRe     = regexp.MustCompile(`\b(19|20)\d{2}\b`)
	episodeRe  = regexp.MustCompile(`(?i)\bs(\d{1,2})\s*e(\d{1,2})(?:\s*e(\d{1,2}))?\b`)
	junkWord   = regexp.MustCompile(`(?i)^(1080p|720p|2160p|480p|576p|4k|uhd|x264|x265|h\.?264|h\.?265|hevc|avc|web|dl|webrip|bluray|blu|ray|bdrip|brrip|dvdrip|hdtv|amzn|nf|hulu|dsnp|atvp|proper|repack|extended|remux|hdr|hdr10|dv|10bit|8bit|aac|ac3|eac3|dts|truehd|atmos|ddp\d*|dd\d*|dc|galaxyrg\d*|tgx|eztvx?|jff|yify|rarbg|ettv|eztv|tigole|cmrg|ntb|flux|rcvr|readnfo|subs|multi|internal)$`)
	audioWord  = regexp.MustCompile(`(?i)^(ddp|dd|ac3|eac3|dts|truehd|atmos)`)
	channelBit = regexp.MustCompile(`^[1257]$`)
)

// release is the useful part of a torrent file or folder name.
type release struct {
	Title        string
	EpisodeTitle string
	Year         int
	Season       int
	Episode      int
	EpisodeTo    int
}

func parseRelease(name string) release {
	base := strings.TrimSuffix(name, filepath.Ext(name))
	base = strings.NewReplacer(
		".", " ", "_", " ", "-", " ",
		"(", " ", ")", " ", "[", " ", "]", " ", "{", " ", "}", " ",
	).Replace(base)
	var rel release
	if loc := episodeRe.FindStringSubmatchIndex(base); loc != nil {
		rel.Season, _ = strconv.Atoi(base[loc[2]:loc[3]])
		rel.Episode, _ = strconv.Atoi(base[loc[4]:loc[5]])
		if loc[6] >= 0 {
			rel.EpisodeTo, _ = strconv.Atoi(base[loc[6]:loc[7]])
		}
		rel.Title, rel.Year = cleanTitle(base[:loc[0]])
		var episodeYear int
		rel.EpisodeTitle, episodeYear = cleanTitle(base[loc[1]:])
		if rel.Year == 0 {
			rel.Year = episodeYear
		}
		return rel
	}
	rel.Title, rel.Year = cleanTitle(base)
	return rel
}

// cleanTitle drops a release year and words that only describe the encode.
func cleanTitle(base string) (string, int) {
	year := 0
	if m := yearRe.FindString(base); m != "" {
		year, _ = strconv.Atoi(m)
		base = strings.Replace(base, m, " ", 1)
	}
	var words []string
	skipChannel := false
	for _, word := range strings.Fields(base) {
		if junkWord.MatchString(word) || strings.EqualFold(word, "sample") {
			skipChannel = audioWord.MatchString(word)
			continue
		}
		if skipChannel && channelBit.MatchString(word) {
			skipChannel = false
			continue
		}
		skipChannel = false
		words = append(words, word)
	}
	return strings.Join(words, " "), year
}

// libraryName is the file name a browser library shows, without an extension.
func libraryName(rel release) string {
	name := rel.Title
	if name == "" {
		name = "video"
	}
	if rel.Year > 0 {
		name = fmt.Sprintf("%s (%d)", name, rel.Year)
	}
	if rel.EpisodeTitle != "" {
		return name + " - " + rel.EpisodeTitle
	}
	if rel.Season > 0 {
		return name + " " + episodeLabel(rel)
	}
	return name
}

func episodeLabel(rel release) string {
	if rel.EpisodeTo > rel.Episode {
		return fmt.Sprintf("S%02dE%02d-E%02d", rel.Season, rel.Episode, rel.EpisodeTo)
	}
	return fmt.Sprintf("S%02dE%02d", rel.Season, rel.Episode)
}

func folderName(component string) string {
	rel := parseRelease(component)
	if rel.Title == "" {
		return strings.TrimSpace(strings.NewReplacer(".", " ", "_", " ").Replace(component))
	}
	if rel.Year > 0 && rel.Season == 0 {
		return fmt.Sprintf("%s (%d)", rel.Title, rel.Year)
	}
	if rel.EpisodeTitle != "" {
		return rel.Title + " - " + rel.EpisodeTitle
	}
	return rel.Title
}

func isSample(name string) bool {
	base := strings.ToLower(strings.TrimSuffix(name, filepath.Ext(name)))
	return base == "sample" || strings.HasPrefix(base, "sample-") || strings.HasPrefix(base, "sample.")
}
