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

	"livingroom.cloud/server/internal/remote"
)

// logRotateBytes is the size at which the log file is copied aside and cleared.
// One previous copy is kept.
var logRotateBytes int64 = 8 << 20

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
	// A request that came through the relay has the relay as its peer. The
	// browser's own address is what a sign-in lockout has to count.
	if ip := remote.ClientIP(r); ip != "" {
		return ip
	}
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
	for _, key := range []string{"token", "pass", "password", "secret", "authorization"} {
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
	// size is how long the file is. It is asked of the disk once and then
	// counted as lines are written, so a line does not cost a look at the
	// file before it.
	size  int64
	sized bool
}

// Write is called with mu held, by the handler that writes each line.
func (f *logFile) Write(p []byte) (int, error) {
	n, err := f.f.Write(p)
	f.size += int64(n)
	return n, err
}

func (f *logFile) rotateLocked() {
	if f == nil || f.f == nil || f.max <= 0 {
		return
	}
	if !f.sized {
		st, err := f.f.Stat()
		if err != nil {
			return
		}
		f.size, f.sized = st.Size(), true
	}
	if f.size < f.max {
		return
	}
	if err := copyLog(f.path, f.path+".1"); err != nil {
		return
	}
	if f.f.Truncate(0) == nil {
		f.size = 0
	}
}

// copyLog copies the log aside from one file to the other, without holding
// the megabytes of it in memory on the way.
func copyLog(from, to string) error {
	in, err := os.Open(from)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.OpenFile(to, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o644)
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		out.Close()
		return err
	}
	return out.Close()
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
