package media

import (
	"bytes"
	"fmt"
	"image"
	"image/draw"
	"image/jpeg"
	_ "image/png"
)

// Small copies of pictures: the covers of albums, and the posters of videos
// as a list shows them. A phone has neither the link nor the memory for a
// list of pictures at their full size.

// A picture with more pixels than this is not opened: it would take more
// memory than a small Pi can spare.
const mostPixels = 40 << 20

// Shrink makes a JPEG of a picture whose longer side is no more than side
// pixels. A picture that is no bigger is only made a JPEG.
func Shrink(picture []byte, side int) ([]byte, error) {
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
