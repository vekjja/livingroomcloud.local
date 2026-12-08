package music

import (
	"bytes"
	"context"
	"crypto/sha1"
	"encoding/hex"
	"fmt"
	"image"
	"image/draw"
	"image/jpeg"
	_ "image/png"
	"os"
	"path/filepath"
	"strings"
)

// A cover is kept as a small copy of the picture, which is what a phone on
// a slow link wants of it. coverSide is how many pixels its longer side has.
// A list shows a cover no bigger than a thumb, and gets one of thumbSide.
const (
	coverSide = 600
	thumbSide = 128
)

// A picture with more pixels than this is not opened: it would take more
// memory than a small Pi can spare.
const mostPixels = 40 << 20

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
	small, err := shrink(whole, coverSide)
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
	small, err := shrink(whole, thumbSide)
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
			return lyingPicture(filepath.Dir(from.Path), name)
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

// shrink answers with the picture as a JPEG whose longer side is no more
// than side.
func shrink(picture []byte, side int) ([]byte, error) {
	facts, _, err := image.DecodeConfig(bytes.NewReader(picture))
	if err != nil {
		return nil, err
	}
	if facts.Width <= 0 || facts.Height <= 0 || facts.Width*facts.Height > mostPixels {
		return nil, fmt.Errorf("a picture of %d by %d is not opened", facts.Width, facts.Height)
	}
	decoded, _, err := image.Decode(bytes.NewReader(picture))
	if err != nil {
		return nil, err
	}
	bounds := decoded.Bounds()
	whole := image.NewRGBA(image.Rect(0, 0, bounds.Dx(), bounds.Dy()))
	// On white, for a picture that is see-through in places.
	draw.Draw(whole, whole.Bounds(), image.White, image.Point{}, draw.Src)
	draw.Draw(whole, whole.Bounds(), decoded, bounds.Min, draw.Over)
	decoded = nil

	var out bytes.Buffer
	if err := jpeg.Encode(&out, smaller(whole, side), &jpeg.Options{Quality: 85}); err != nil {
		return nil, err
	}
	return out.Bytes(), nil
}

// smaller scales a picture down until its longer side is side. Every pixel
// of the result is the average of the ones it stands for, which keeps the
// lettering of a cover readable.
func smaller(from *image.RGBA, side int) *image.RGBA {
	w, h := from.Bounds().Dx(), from.Bounds().Dy()
	if w <= side && h <= side {
		return from
	}
	tw, th := side, side
	if w > h {
		th = max(1, h*side/w)
	} else {
		tw = max(1, w*side/h)
	}
	to := image.NewRGBA(image.Rect(0, 0, tw, th))
	for y := 0; y < th; y++ {
		top, bottom := y*h/th, max((y+1)*h/th, y*h/th+1)
		for x := 0; x < tw; x++ {
			left, right := x*w/tw, max((x+1)*w/tw, x*w/tw+1)
			var r, g, b, n uint32
			for sy := top; sy < bottom; sy++ {
				row := from.Pix[sy*from.Stride+left*4 : sy*from.Stride+right*4]
				for i := 0; i < len(row); i += 4 {
					r, g, b = r+uint32(row[i]), g+uint32(row[i+1]), b+uint32(row[i+2])
					n++
				}
			}
			at := to.Pix[y*to.Stride+x*4:]
			at[0], at[1], at[2], at[3] = uint8(r/n), uint8(g/n), uint8(b/n), 255
		}
	}
	return to
}
