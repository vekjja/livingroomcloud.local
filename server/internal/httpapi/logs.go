package httpapi

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"sync"
)

// logRotateBytes is the size at which the log file is copied aside and cleared.
// One previous copy is kept.
var logRotateBytes int64 = 8 << 20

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

// readLogTail returns the newest maxBytes, starting on a line boundary.
// The viewer uses this once when it opens, then reads forward from next.
func readLogTail(path string, maxBytes int64) (chunk []byte, start, next int64, eof bool, err error) {
	if maxBytes <= 0 {
		maxBytes = 256 * 1024
	}
	if maxBytes > 1<<20 {
		maxBytes = 1 << 20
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
	start = size - maxBytes
	if start < 0 {
		start = 0
	}
	buf := make([]byte, size-start)
	if len(buf) > 0 {
		n, err := f.ReadAt(buf, start)
		if err != nil && err != io.EOF {
			return nil, 0, 0, true, err
		}
		buf = buf[:n]
	}
	if start > 0 {
		if i := bytes.IndexByte(buf, '\n'); i >= 0 {
			start += int64(i) + 1
			buf = buf[i+1:]
		}
	}
	next = start + int64(len(buf))
	return buf, start, next, next >= size, nil
}

// readLogAt reads an absolute range. An offset past the end means the file
// was rolled over, and the caller receives a fresh tail with reset set.
func readLogAt(path string, offset, maxBytes int64) (chunk []byte, start, next int64, eof, reset bool, err error) {
	if maxBytes <= 0 {
		maxBytes = 64 * 1024
	}
	if maxBytes > 256*1024 {
		maxBytes = 256 * 1024
	}
	f, err := os.Open(path)
	if os.IsNotExist(err) {
		return []byte{}, 0, 0, true, false, nil
	}
	if err != nil {
		return nil, 0, 0, true, false, err
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		return nil, 0, 0, true, false, err
	}
	size := st.Size()
	if offset < 0 {
		offset = 0
	}
	if offset > size {
		chunk, start, next, eof, err = readLogTail(path, maxBytes)
		return chunk, start, next, eof, true, err
	}
	n := maxBytes
	if offset+n > size {
		n = size - offset
	}
	buf := make([]byte, n)
	if n > 0 {
		if _, err := f.ReadAt(buf, offset); err != nil && err != io.EOF {
			return nil, 0, 0, true, false, err
		}
	}
	next = offset + int64(len(buf))
	return buf, offset, next, next >= size, false, nil
}

func (s *Server) logs(w http.ResponseWriter, r *http.Request) {
	maxBytes := queryLimit(r, "max", 64*1024, 256*1024)
	var (
		chunk       []byte
		start, next int64
		eof, reset  bool
		err         error
	)
	if _, ok := r.URL.Query()["offset"]; ok {
		offset, _ := strconv.ParseInt(r.URL.Query().Get("offset"), 10, 64)
		chunk, start, next, eof, reset, err = readLogAt(s.LogFile, offset, maxBytes)
	} else {
		tail := queryLimit(r, "tail", 256*1024, 1<<20)
		chunk, start, next, eof, err = readLogTail(s.LogFile, tail)
	}
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]any{"ok": false, "error": "file_open_failed"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":     true,
		"logs":   string(chunk),
		"offset": start,
		"next":   next,
		"eof":    eof,
		"reset":  reset,
	})
}

func queryLimit(r *http.Request, key string, fallback, ceiling int64) int64 {
	n, err := strconv.ParseInt(r.URL.Query().Get(key), 10, 64)
	if err != nil || n <= 0 {
		return fallback
	}
	if n > ceiling {
		return ceiling
	}
	return n
}

func clientIP(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

func logQuery(u *url.URL) string {
	if u == nil || u.RawQuery == "" {
		return ""
	}
	q := u.Query()
	for _, key := range []string{"token", "password", "secret", "authorization"} {
		if _, ok := q[key]; ok {
			q.Set(key, "redacted")
		}
	}
	return q.Encode()
}

func newRequestID() string {
	var b [4]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "00000000"
	}
	return hex.EncodeToString(b[:])
}

// logFile rolls the on-disk log once it passes max. One previous copy is kept.
type logFile struct {
	mu   sync.Mutex
	path string
	max  int64
	f    *os.File
}

func (f *logFile) rotateLocked() {
	if f == nil || f.f == nil || f.max <= 0 {
		return
	}
	st, err := f.f.Stat()
	if err != nil || st.Size() < f.max {
		return
	}
	body, err := os.ReadFile(f.path)
	if err != nil {
		return
	}
	if err := os.WriteFile(f.path+".1", body, 0o644); err != nil {
		return
	}
	_ = f.f.Truncate(0)
}

// rotatingJSON writes JSON lines and rolls the file before it grows without a bound.
type rotatingJSON struct {
	file  *logFile
	inner slog.Handler
}

func (h rotatingJSON) Enabled(ctx context.Context, level slog.Level) bool {
	return h.inner.Enabled(ctx, level)
}

func (h rotatingJSON) Handle(ctx context.Context, r slog.Record) error {
	h.file.mu.Lock()
	defer h.file.mu.Unlock()
	h.file.rotateLocked()
	return h.inner.Handle(ctx, r)
}

func (h rotatingJSON) WithAttrs(attrs []slog.Attr) slog.Handler {
	return rotatingJSON{file: h.file, inner: h.inner.WithAttrs(attrs)}
}

func (h rotatingJSON) WithGroup(name string) slog.Handler {
	return rotatingJSON{file: h.file, inner: h.inner.WithGroup(name)}
}

// multiHandler writes one event to each handler. Records are cloned so a
// handler that edits the message cannot change the others.
type multiHandler []slog.Handler

func (h multiHandler) Enabled(ctx context.Context, level slog.Level) bool {
	for _, part := range h {
		if part.Enabled(ctx, level) {
			return true
		}
	}
	return false
}

func (h multiHandler) Handle(ctx context.Context, r slog.Record) error {
	var first error
	for _, part := range h {
		if err := part.Handle(ctx, r.Clone()); err != nil && first == nil {
			first = err
		}
	}
	return first
}

func (h multiHandler) WithAttrs(attrs []slog.Attr) slog.Handler {
	out := make(multiHandler, len(h))
	for i, part := range h {
		out[i] = part.WithAttrs(attrs)
	}
	return out
}

func (h multiHandler) WithGroup(name string) slog.Handler {
	out := make(multiHandler, len(h))
	for i, part := range h {
		out[i] = part.WithGroup(name)
	}
	return out
}
