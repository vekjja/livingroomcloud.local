package httpapi

import (
	"bytes"
	"io"
	"os"
)

// readLogSlice returns the next log chunk.
// offset <= 0 starts at the tail. Later offsets are absolute file positions.
func readLogSlice(path string, offset, maxBytes, tailBytes int64) (chunk []byte, start, next int64, eof bool, err error) {
	if maxBytes <= 0 {
		maxBytes = 8 * 1024
	}
	if maxBytes > 64*1024 {
		maxBytes = 64 * 1024
	}
	if tailBytes <= 0 {
		tailBytes = 256 * 1024
	}
	if tailBytes > 1<<20 {
		tailBytes = 1 << 20
	}

	f, err := os.Open(path)
	if os.IsNotExist(err) {
		return []byte{}, 0, 0, true, nil
	}
	if err != nil {
		return nil, 0, 0, true, err
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		return nil, 0, 0, true, err
	}
	size := st.Size()

	start = offset
	if offset <= 0 {
		start = size - tailBytes
		if start < 0 {
			start = 0
		}
		window := size - start
		buf := make([]byte, window)
		if window > 0 {
			n, err := f.ReadAt(buf, start)
			if err != nil && err != io.EOF {
				return nil, 0, 0, true, err
			}
			buf = buf[:n]
		}
		if len(buf) > 0 {
			if i := bytes.IndexByte(buf, '\n'); i >= 0 && i+1 < len(buf) {
				start += int64(i) + 1
				buf = buf[i+1:]
			}
		}
		if int64(len(buf)) > maxBytes {
			buf = buf[:maxBytes]
		}
		next = start + int64(len(buf))
		return buf, start, next, next >= size, nil
	}

	if start > size {
		start = size
	}
	n := maxBytes
	if start+n > size {
		n = size - start
	}
	buf := make([]byte, n)
	if n > 0 {
		if _, err := f.ReadAt(buf, start); err != nil && err != io.EOF {
			return nil, 0, 0, true, err
		}
	}
	next = start + int64(len(buf))
	return buf, start, next, next >= size, nil
}
