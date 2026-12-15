package music

import (
	"context"
	"crypto/sha1"
	"encoding/hex"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"livingroom.cloud/server/internal/media"
)

// A cover is kept as a small copy of the picture, which is what a phone on
// a slow link wants of it. coverSide is how many pixels its longer side has.
// A list shows a cover no bigger than a thumb, and gets one of thumbSide.
const (
	coverSide = 600
	thumbSide = 128
)

// folderPicture says whether a file is the cover of the folder it is in.
func folderPicture(name string) bool {
	lower := strings.ToLower(name)
	ext := filepath.Ext(lower)
	if ext != ".jpg" && ext != ".jpeg" && ext != ".png" {
		return false
	}
	switch strings.TrimSuffix(lower, ext) {
	case "cover", "folder", "front", "album", "albumart":
		return true
	}
	return false
}

// lyingCover names the cover made of the picture at path. A picture that is
// replaced gets another name, so nobody is shown the old one.
func lyingCover(path string) string {
	if path == "" {
		return ""
	}
	info, err := os.Stat(path)
	if err != nil {
		return ""
	}
	sum := sha1.Sum([]byte(fmt.Sprintf("%s\x00%d\x00%d", path, info.Size(), info.ModTime().UnixNano())))
	return hex.EncodeToString(sum[:10])
}

func (l *Library) coverFile(name string) string {
	return filepath.Join(l.data, "covers", name+".jpg")
}

// keepCover makes the small copy of a cover unless there is one. picture is
// asked for the whole picture only when it is needed.
func (l *Library) keepCover(name string, picture func() ([]byte, error)) error {
	file := l.coverFile(name)
	if _, err := os.Stat(file); err == nil {
		return nil
	}
	l.drawing.Lock()
	defer l.drawing.Unlock()
	if _, err := os.Stat(file); err == nil {
		return nil
	}
	whole, err := picture()
	if err != nil {
		return err
	}
	small, err := media.Shrink(whole, coverSide)
	if err != nil {
		return err
	}
	return replaceFile(file, small)
}

// replaceFile writes a file in one step, so that nobody is sent half of it.
func replaceFile(file string, body []byte) error {
	if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
		return err
	}
	tmp := file + ".tmp"
	if err := os.WriteFile(tmp, body, 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, file)
}

// Thumb answers with the file that holds the cover called name at the size
// a list shows it. It is made of the cover the first time it is asked for.
func (l *Library) Thumb(name string) (string, error) {
	cover, err := l.Cover(name)
	if err != nil {
		return "", err
	}
	thumb := l.coverFile(name + "-thumb")
	if _, err := os.Stat(thumb); err == nil {
		return thumb, nil
	}
	l.drawing.Lock()
	defer l.drawing.Unlock()
	whole, err := os.ReadFile(cover)
	if err != nil {
		return "", err
	}
	small, err := media.Shrink(whole, thumbSide)
	if err != nil {
		return "", err
	}
	return thumb, replaceFile(thumb, small)
}

// Cover answers with the file that holds the cover called name. One that
// was not made yet, or was cleared away, is made from a song that has it.
func (l *Library) Cover(name string) (string, error) {
	if len(name) != 20 || strings.Trim(name, "0123456789abcdef") != "" {
		return "", os.ErrNotExist
	}
	file := l.coverFile(name)
	if _, err := os.Stat(file); err == nil {
		return file, nil
	}
	l.mu.Lock()
	var from Song
	for _, song := range l.songs {
		if song.Cover == name {
			from = song
			break
		}
	}
	// It may be one the store had.
	art := ""
	for _, answer := range l.answers {
		if answer.Cover == name {
			art = answer.Art
			break
		}
	}
	l.mu.Unlock()
	if from.Path == "" && art == "" {
		return "", os.ErrNotExist
	}
	err := l.keepCover(name, func() ([]byte, error) {
		if from.Path == "" {
			return fetchArt(context.Background(), art)
		}
		if !from.Own {
			// It lies beside the song, or beside the discs of its album.
			picture, err := lyingPicture(filepath.Dir(from.Path), name)
			if err != nil {
				picture, err = lyingPicture(albumFolder(from.Path), name)
			}
			return picture, err
		}
		if tags := readTags(from.Path); tags != nil && tags.Picture() != nil {
			return tags.Picture().Data, nil
		}
		return nil, os.ErrNotExist
	})
	if err != nil {
		return "", err
	}
	return file, nil
}

// lyingPicture reads the picture in dir whose cover is called name.
func lyingPicture(dir, name string) ([]byte, error) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil, err
	}
	for _, entry := range entries {
		path := filepath.Join(dir, entry.Name())
		if entry.Type().IsRegular() && folderPicture(entry.Name()) && lyingCover(path) == name {
			return os.ReadFile(path)
		}
	}
	return nil, os.ErrNotExist
}
