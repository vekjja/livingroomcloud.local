package videos

import (
	"crypto/sha1"
	"encoding/hex"
	"fmt"
	"image"
	_ "image/jpeg"
	"io"
	"os"
	"sync"
)

// The library looks at its pictures again on every pass, to find an
// episode that shows the series poster or a wide frame where a poster
// belongs. Pictures rarely change, so what was read from a file is kept
// until the file's size or modified time does. A pass then costs one look
// at each file instead of reading and decoding every one of them.

// pictureCacheSize is how many files are remembered: more than a big
// library has pictures, at about half a kilobyte each. A list that is too
// small for the library is worse than none: every pass would read every
// picture again, and the library would get to little else. Past it a
// quarter of the list goes, which only costs reading those files once more.
const pictureCacheSize = 32768

type pictureFacts struct {
	stamp string

	summed bool
	sum    string

	sampled   bool
	sample    [144]byte
	sampleErr error

	measured bool
	wide     bool
}

type pictureCache struct {
	mu sync.Mutex
	m  map[string]pictureFacts
}

var pictures = pictureCache{m: map[string]pictureFacts{}}

// look returns what is known about the file as it is on disk now. A file
// that changed since it was read starts with nothing known. ok is false
// for a file that is not there.
func (c *pictureCache) look(path string) (facts pictureFacts, ok bool) {
	info, err := os.Stat(path)
	if err != nil {
		c.forget(path)
		return pictureFacts{}, false
	}
	stamp := stampOf(info)
	c.mu.Lock()
	defer c.mu.Unlock()
	if known, found := c.m[path]; found && known.stamp == stamp {
		return known, true
	}
	return pictureFacts{stamp: stamp}, true
}

func (c *pictureCache) keep(path string, facts pictureFacts) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if _, found := c.m[path]; !found && len(c.m) >= pictureCacheSize {
		drop := len(c.m) / 4
		for other := range c.m {
			if drop--; drop < 0 {
				break
			}
			delete(c.m, other)
		}
	}
	c.m[path] = facts
}

// forget drops what is known about a file. It is called for a picture this
// package has just written, so the next look reads it even on a disk whose
// modified times are too coarse to show the change.
func (c *pictureCache) forget(path string) {
	c.mu.Lock()
	delete(c.m, path)
	c.mu.Unlock()
}

// hashFile is the SHA-1 of a file's bytes, or "" when it cannot be read.
func hashFile(path string) string {
	facts, ok := pictures.look(path)
	if !ok {
		return ""
	}
	if !facts.summed {
		facts.sum, facts.summed = readHash(path), true
		pictures.keep(path, facts)
	}
	return facts.sum
}

func readHash(path string) string {
	f, err := os.Open(path)
	if err != nil {
		return ""
	}
	defer f.Close()
	sum := sha1.New()
	if _, err := io.Copy(sum, f); err != nil {
		return ""
	}
	return hex.EncodeToString(sum.Sum(nil))
}

// wideImage reports a picture that is wider than it is tall.
func wideImage(path string) bool {
	facts, ok := pictures.look(path)
	if !ok {
		return false
	}
	if !facts.measured {
		facts.wide, facts.measured = readWide(path), true
		pictures.keep(path, facts)
	}
	return facts.wide
}

func readWide(path string) bool {
	f, err := os.Open(path)
	if err != nil {
		return false
	}
	defer f.Close()
	cfg, _, err := image.DecodeConfig(f)
	if err != nil {
		return false
	}
	return cfg.Width > cfg.Height
}

// samePicture reports whether two images are the same picture. Byte hashes
// miss a poster that was saved again at a different size.
func samePicture(a, b string) bool {
	if a == "" || b == "" || samePath(a, b) {
		return false
	}
	left, err := samplePicture(a)
	if err != nil {
		return false
	}
	right, err := samplePicture(b)
	if err != nil {
		return false
	}
	diff := 0
	for i := range left {
		d := int(left[i]) - int(right[i])
		if d < 0 {
			d = -d
		}
		diff += d
	}
	return diff/len(left) < 24
}

// samplePicture is the brightness of a picture at 144 points across it.
func samplePicture(path string) ([144]byte, error) {
	facts, ok := pictures.look(path)
	if !ok {
		return readSample(path)
	}
	if !facts.sampled {
		facts.sample, facts.sampleErr = readSample(path)
		facts.sampled = true
		pictures.keep(path, facts)
	}
	return facts.sample, facts.sampleErr
}

func readSample(path string) ([144]byte, error) {
	var out [144]byte
	f, err := os.Open(path)
	if err != nil {
		return out, err
	}
	defer f.Close()
	img, _, err := image.Decode(f)
	if err != nil {
		return out, err
	}
	bounds := img.Bounds()
	width, height := bounds.Dx(), bounds.Dy()
	if width < 1 || height < 1 {
		return out, fmt.Errorf("empty image")
	}
	n := 0
	for y := 0; y < 12; y++ {
		for x := 0; x < 12; x++ {
			r, g, b, _ := img.At(bounds.Min.X+x*width/12, bounds.Min.Y+y*height/12).RGBA()
			out[n] = byte((r + g + b) / 3 >> 8)
			n++
		}
	}
	return out, nil
}
