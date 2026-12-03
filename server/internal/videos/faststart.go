package videos

import (
	"encoding/binary"
	"errors"
	"io"
	"log/slog"
	"os"
	"strconv"
	"sync"
)

// A browser cannot start or seek an MP4 until it has read the moov index.
// Files that were copied instead of converted often leave that index at the
// end, so the first play and the first seek each take an extra read of the
// tail. NewPlayReader presents those files with the index already at the
// front. The bytes on disk stay where they are.
const maxMoov = 32 << 20

var errSkipRelocate = errors.New("leave the video as stored")

var playHeaders = headerCache{items: map[string]*playHeader{}}

type playHeader struct {
	passthrough bool
	prefix      []byte
	dataOff     int64
	size        int64
}

type headerWait struct {
	done chan struct{}
	h    *playHeader
}

type headerCache struct {
	mu       sync.Mutex
	items    map[string]*playHeader
	order    []string
	inflight map[string]*headerWait
}

// headerBudget is how many bytes of moved indexes are kept in memory. One
// index is a few megabytes for a long movie and can be 32. A board with
// 512 MB cannot spare what a board with 8 GB can.
func headerBudget() int {
	if smallMachine() {
		return 24 << 20
	}
	return 96 << 20
}

// trim drops the oldest indexes until the rest fit the budget. The newest
// one always stays, even when it is over the budget on its own: the video
// that is playing needs it for every seek.
func (c *headerCache) trim(budget int) {
	total := 0
	for _, key := range c.order {
		total += len(c.items[key].prefix)
	}
	for len(c.order) > 1 && (len(c.order) > 8 || total > budget) {
		drop := c.order[0]
		total -= len(c.items[drop].prefix)
		c.order = c.order[1:]
		delete(c.items, drop)
	}
}

func (c *headerCache) get(key string, build func() *playHeader) *playHeader {
	c.mu.Lock()
	if h, ok := c.items[key]; ok {
		c.mu.Unlock()
		return h
	}
	if c.inflight == nil {
		c.inflight = map[string]*headerWait{}
	}
	if w, ok := c.inflight[key]; ok {
		c.mu.Unlock()
		<-w.done
		return w.h
	}
	w := &headerWait{done: make(chan struct{})}
	c.inflight[key] = w
	c.mu.Unlock()

	h := build()
	c.mu.Lock()
	w.h = h
	delete(c.inflight, key)
	if _, ok := c.items[key]; !ok {
		c.items[key] = h
		c.order = append(c.order, key)
		c.trim(headerBudget())
	}
	close(w.done)
	c.mu.Unlock()
	return h
}

// NewPlayReader serves f so a browser can start and seek without first
// downloading the index from the end of the file. The caller must not use f
// after this returns; closing the result closes f.
func NewPlayReader(f *os.File, st os.FileInfo) io.ReadSeekCloser {
	if f == nil || st == nil || st.Size() < 16 {
		return f
	}
	key := f.Name() + "\x00" + strconv.FormatInt(st.Size(), 10) + "\x00" + strconv.FormatInt(st.ModTime().UnixNano(), 10)
	h := playHeaders.get(key, func() *playHeader {
		return inspectPlayable(f, st.Size())
	})
	if h == nil || h.passthrough {
		return f
	}
	return &relocated{f: f, prefix: h.prefix, dataOff: h.dataOff, size: h.size}
}

type atom struct {
	off  int64
	size int64
	typ  string
}

func inspectPlayable(f *os.File, size int64) *playHeader {
	plain := &playHeader{passthrough: true}
	atoms, err := scanAtoms(f, size)
	if err != nil {
		return plain
	}
	var ftyp, moov, mdat *atom
	mdats := 0
	for i := range atoms {
		a := &atoms[i]
		switch a.typ {
		case "ftyp":
			if ftyp == nil {
				ftyp = a
			}
		case "moov":
			moov = a
		case "mdat":
			mdats++
			mdat = a
		case "free", "skip", "wide", "uuid":
		case "moof":
			return plain
		default:
			return plain
		}
	}
	if ftyp == nil || moov == nil || mdat == nil || mdats != 1 {
		return plain
	}
	// The index is already in front of the picture. Range requests can use
	// the file itself, which lets the kernel send the bytes.
	if moov.off <= mdat.off {
		return plain
	}
	if moov.size > maxMoov || moov.size < 8 {
		return plain
	}
	prefix := make([]byte, ftyp.size+moov.size)
	if _, err := f.ReadAt(prefix[:ftyp.size], ftyp.off); err != nil {
		return plain
	}
	if _, err := f.ReadAt(prefix[ftyp.size:], moov.off); err != nil {
		return plain
	}
	delta := int64(len(prefix)) - mdat.off
	moovHeader := int64(8)
	if binary.BigEndian.Uint32(prefix[ftyp.size:ftyp.size+4]) == 1 {
		moovHeader = 16
	}
	if err := patchOffsets(prefix[ftyp.size+moovHeader:], delta); err != nil {
		return plain
	}
	slog.Info("🎬 video index moved to the front", "file", stName(f), "bytes", len(prefix))
	return &playHeader{
		prefix:  prefix,
		dataOff: mdat.off,
		size:    int64(len(prefix)) + mdat.size,
	}
}

func stName(f *os.File) string {
	name := f.Name()
	for i := len(name) - 1; i >= 0; i-- {
		if name[i] == '/' {
			return name[i+1:]
		}
	}
	return name
}

func scanAtoms(r io.ReaderAt, size int64) ([]atom, error) {
	var out []atom
	var off int64
	for off+8 <= size {
		var hdr [16]byte
		if _, err := r.ReadAt(hdr[:8], off); err != nil {
			return nil, err
		}
		sz := int64(binary.BigEndian.Uint32(hdr[0:4]))
		typ := string(hdr[4:8])
		header := int64(8)
		if sz == 1 {
			if off+16 > size {
				return nil, errSkipRelocate
			}
			if _, err := r.ReadAt(hdr[8:], off+8); err != nil {
				return nil, err
			}
			sz = int64(binary.BigEndian.Uint64(hdr[8:16]))
			header = 16
		} else if sz == 0 {
			sz = size - off
		}
		if sz < header || off+sz > size {
			return nil, errSkipRelocate
		}
		out = append(out, atom{off: off, size: sz, typ: typ})
		off += sz
	}
	return out, nil
}

// patchOffsets adds delta to every chunk offset in a moov payload. The moov
// header is not included. A compressed index, or an offset that does not fit
// the atom that holds it, is left untouched by the caller.
func patchOffsets(b []byte, delta int64) error {
	if delta == 0 {
		return nil
	}
	return patchAtoms(b, delta)
}

func patchAtoms(b []byte, delta int64) error {
	for off := 0; off+8 <= len(b); {
		sz := int64(binary.BigEndian.Uint32(b[off:]))
		typ := string(b[off+4 : off+8])
		header := 8
		if sz == 1 {
			if off+16 > len(b) {
				return errSkipRelocate
			}
			sz = int64(binary.BigEndian.Uint64(b[off+8:]))
			header = 16
		} else if sz == 0 {
			sz = int64(len(b) - off)
		}
		if sz < int64(header) || off+int(sz) > len(b) {
			return errSkipRelocate
		}
		body := b[off+header : off+int(sz)]
		switch typ {
		case "moov", "trak", "mdia", "minf", "stbl", "edts", "dinf":
			if err := patchAtoms(body, delta); err != nil {
				return err
			}
		case "cmov":
			return errSkipRelocate
		case "stco":
			if err := patchStco(body, delta); err != nil {
				return err
			}
		case "co64":
			if err := patchCo64(body, delta); err != nil {
				return err
			}
		}
		off += int(sz)
	}
	return nil
}

func patchStco(body []byte, delta int64) error {
	if len(body) < 8 {
		return errSkipRelocate
	}
	n := int(binary.BigEndian.Uint32(body[4:8]))
	if n < 0 || n > (len(body)-8)/4 {
		return errSkipRelocate
	}
	for i := 0; i < n; i++ {
		pos := 8 + i*4
		next := int64(binary.BigEndian.Uint32(body[pos:])) + delta
		if next < 0 || next > 0xffffffff {
			return errSkipRelocate
		}
	}
	for i := 0; i < n; i++ {
		pos := 8 + i*4
		next := int64(binary.BigEndian.Uint32(body[pos:])) + delta
		binary.BigEndian.PutUint32(body[pos:], uint32(next))
	}
	return nil
}

func patchCo64(body []byte, delta int64) error {
	if len(body) < 8 {
		return errSkipRelocate
	}
	n := int(binary.BigEndian.Uint32(body[4:8]))
	if n < 0 || n > (len(body)-8)/8 {
		return errSkipRelocate
	}
	for i := 0; i < n; i++ {
		pos := 8 + i*8
		next := int64(binary.BigEndian.Uint64(body[pos:])) + delta
		if next < 0 {
			return errSkipRelocate
		}
	}
	for i := 0; i < n; i++ {
		pos := 8 + i*8
		next := int64(binary.BigEndian.Uint64(body[pos:])) + delta
		binary.BigEndian.PutUint64(body[pos:], uint64(next))
	}
	return nil
}

// relocated is a fast-start view of a file whose moov atom sits behind mdat.
type relocated struct {
	f       *os.File
	prefix  []byte
	dataOff int64
	size    int64
	pos     int64
}

func (r *relocated) Close() error { return r.f.Close() }

func (r *relocated) Seek(off int64, whence int) (int64, error) {
	switch whence {
	case io.SeekStart:
	case io.SeekCurrent:
		off += r.pos
	case io.SeekEnd:
		off += r.size
	default:
		return 0, errSkipRelocate
	}
	if off < 0 {
		return 0, errSkipRelocate
	}
	r.pos = off
	return off, nil
}

func (r *relocated) Read(p []byte) (int, error) {
	if r.pos >= r.size {
		return 0, io.EOF
	}
	n := 0
	if r.pos < int64(len(r.prefix)) {
		copied := copy(p, r.prefix[r.pos:])
		r.pos += int64(copied)
		n += copied
		p = p[copied:]
		if len(p) == 0 || r.pos >= r.size {
			return n, nil
		}
	}
	// One positioned read. The file's own offset is never moved, so a read
	// costs a single system call instead of a seek and a read.
	disk := r.dataOff + (r.pos - int64(len(r.prefix)))
	want := r.size - r.pos
	if int64(len(p)) > want {
		p = p[:want]
	}
	copied, err := r.f.ReadAt(p, disk)
	r.pos += int64(copied)
	n += copied
	if err == io.EOF && n > 0 {
		err = nil
	}
	return n, err
}
