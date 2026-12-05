package tv

import (
	"bytes"
	_ "embed"
	"os"
	"path/filepath"
	"strings"
)

// splashImage is the picture on the screen while nothing plays: the logo on
// a dark background, 1920 by 1080.
//
//go:embed splash.jpg
var splashImage []byte

// WriteSplash puts the idle picture in dir, where mpv can open it, and
// answers with its path. A copy that is already there is left alone.
func WriteSplash(dir string) (string, error) {
	path := filepath.Join(dir, "splash.jpg")
	if have, err := os.ReadFile(path); err == nil && bytes.Equal(have, splashImage) {
		return path, nil
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", err
	}
	if err := os.WriteFile(path, splashImage, 0o644); err != nil {
		return "", err
	}
	return path, nil
}

var videoTypes = map[string]bool{
	".mp4": true, ".m4v": true, ".mov": true, ".mkv": true, ".webm": true,
	".avi": true, ".wmv": true, ".flv": true, ".ts": true, ".m2ts": true,
	".mpg": true, ".mpeg": true, ".3gp": true,
}

var musicTypes = map[string]bool{
	".mp3": true, ".flac": true, ".m4a": true, ".aac": true, ".ogg": true,
	".opus": true, ".wav": true,
}

// Plays reports whether file is something the TV should be handed. mpv opens
// far more than media: a playlist or a script file would make it read other
// files and addresses, so only the library's own kinds go through.
func Plays(kind, file string) bool {
	ext := strings.ToLower(filepath.Ext(file))
	switch kind {
	case KindVideo:
		return videoTypes[ext]
	case KindMusic:
		return musicTypes[ext]
	}
	return false
}
