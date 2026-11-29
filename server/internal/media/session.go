// Package media speaks the dashboard's media-socket protocol:
// sequential music chunks, random-access movie reads, and file transfer.
package media

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"os"
	"path"
	"sync"

	"livingroom.cloud/server/internal/fsys"
	"livingroom.cloud/server/internal/system"
)

// Sender writes one websocket message at a time.
type Sender interface {
	Text(ctx context.Context, v any) error
	Binary(ctx context.Context, b []byte) error
}

type command struct {
	Cmd       string `json:"cmd"`
	FS        string `json:"fs"`
	Path      string `json:"path"`
	Name      string `json:"name"`
	Size      int64  `json:"size"`
	Offset    int64  `json:"offset"`
	MaxBytes  int64  `json:"maxBytes"`
	ChunkSize int    `json:"chunkSize"`
	Mime      string `json:"mime"`
	Ms        int64  `json:"ms"`
}

// Session is the file currently open on one media socket.
type Session struct {
	roots *fsys.Roots
	mu    sync.Mutex

	mode    string
	f       *os.File
	path    string
	size    int64
	offset  int64
	chunk   int
	info    trackInfo
	mod     int64
	upGot   int64
	upSize  int64
	upChunk int
	noted   bool
}

// NewSession starts with no file open.
func NewSession(roots *fsys.Roots) *Session {
	return &Session{roots: roots}
}

// Close releases the open file. It is safe to call more than once.
func (s *Session) Close() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.reset()
}

// HandleText runs one JSON command from the dashboard.
func (s *Session) HandleText(ctx context.Context, send Sender, data []byte) error {
	var cmd command
	if err := json.Unmarshal(data, &cmd); err != nil {
		return send.Text(ctx, fail("unknown_cmd"))
	}
	switch cmd.Cmd {
	case "media_start":
		return s.mediaStart(ctx, send, cmd)
	case "media_next":
		return s.mediaNext(ctx, send)
	case "media_read":
		return s.mediaRead(ctx, send, cmd)
	case "media_seek":
		return s.mediaSeek(ctx, send, cmd)
	case "media_stop":
		s.Close()
		return send.Text(ctx, map[string]any{"type": "media_stop", "ok": true})
	case "file_down_start":
		return s.downStart(ctx, send, cmd)
	case "file_down_next":
		return s.downNext(ctx, send)
	case "file_up_start":
		return s.upStart(ctx, send, cmd)
	case "camera_start", "camera_stop", "take_snapshot":
		return send.Text(ctx, map[string]any{"cmd": cmd.Cmd, "ok": false, "error": "camera_unavailable"})
	default:
		return send.Text(ctx, map[string]any{"cmd": cmd.Cmd, "ok": false, "error": "unknown_cmd"})
	}
}

// HandleBinary accepts the next upload slice.
func (s *Session) HandleBinary(ctx context.Context, send Sender, data []byte) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.mode != "up" || s.f == nil {
		return send.Text(ctx, fail("no_active_upload"))
	}
	if _, err := s.f.Write(data); err != nil {
		s.reset()
		return send.Text(ctx, fail("write_failed"))
	}
	s.upGot += int64(len(data))
	if s.upSize > 0 && s.upGot > s.upSize {
		s.reset()
		return send.Text(ctx, fail("write_failed"))
	}
	if s.upGot >= s.upSize {
		_ = s.f.Sync()
		s.reset()
		return send.Text(ctx, map[string]any{"type": "file_up_done", "ok": true})
	}
	return send.Text(ctx, map[string]any{
		"type":      "file_up_ack",
		"ok":        true,
		"offset":    s.upGot,
		"chunkSize": s.upChunk,
	})
}

func (s *Session) mediaStart(ctx context.Context, send Sender, cmd command) error {
	f, st, err := s.roots.Open(cmd.FS, cmd.Path)
	if err != nil {
		slog.Warn("🎵 stream open failed", "fs", cmd.FS, "path", cmd.Path, "err", fsys.Code(err))
		return send.Text(ctx, typed("media_start", fsys.Code(err)))
	}
	head := make([]byte, 64*1024)
	n, _ := f.ReadAt(head, 0)
	info := probePath(cmd.Path, head[:n], st.Size(), st.ModTime().UnixNano())

	s.mu.Lock()
	s.reset()
	s.mode = "play"
	s.f = f
	s.path = cmd.Path
	s.size = st.Size()
	s.offset = 0
	s.chunk = clamp(cmd.ChunkSize, 16*1024, 256*1024)
	s.info = info
	s.mod = st.ModTime().UnixNano()
	s.noted = false
	s.mu.Unlock()
	slog.Info("🎵 stream open", "path", cmd.Path, "size", st.Size(), "duration_ms", info.DurationMs, "mime", cmd.Mime, "chunk", clamp(cmd.ChunkSize, 16*1024, 256*1024))

	return send.Text(ctx, map[string]any{
		"type":       "media_start",
		"ok":         true,
		"size":       st.Size(),
		"durationMs": info.DurationMs,
		"bitrate":    info.Bitrate,
		"sampleRate": info.SampleRate,
		"mime":       cmd.Mime,
	})
}

func (s *Session) mediaNext(ctx context.Context, send Sender) error {
	s.mu.Lock()
	if s.mode != "play" || s.f == nil {
		s.mu.Unlock()
		slog.Warn("🎵 stream read failed", "err", "no_active_download")
		return send.Text(ctx, typed("media_chunk", "no_active_download"))
	}
	if s.offset >= s.size {
		path, sent := s.path, s.offset
		s.mu.Unlock()
		slog.Info("🎵 stream ended", "path", path, "sent", sent)
		return send.Text(ctx, map[string]any{"type": "media_chunk", "len": 0, "eof": true})
	}
	buf := make([]byte, s.chunk)
	n, err := s.f.ReadAt(buf, s.offset)
	if n > 0 {
		s.offset += int64(n)
	}
	path, sent := s.path, s.offset
	first := !s.noted && n > 0
	if first {
		s.noted = true
	}
	s.mu.Unlock()
	if first {
		slog.Info("🎵 stream sending", "path", path, "bytes", n)
	}
	if n == 0 {
		if err != nil && err != io.EOF {
			slog.Warn("🎵 stream read failed", "path", path, "err", err)
			return send.Text(ctx, typed("media_chunk", "file_open_failed"))
		}
		slog.Info("🎵 stream ended", "path", path, "sent", sent)
		return send.Text(ctx, map[string]any{"type": "media_chunk", "len": 0, "eof": true})
	}
	// The player treats eof as "do not wait for bytes", so the last
	// data chunk stays eof:false. The following media_next reports the end.
	if err := send.Text(ctx, map[string]any{"type": "media_chunk", "len": n, "eof": false}); err != nil {
		return err
	}
	return send.Binary(ctx, buf[:n])
}

func (s *Session) mediaRead(ctx context.Context, send Sender, cmd command) error {
	want := cmd.MaxBytes
	if want <= 0 {
		want = 32 * 1024
	}
	if want > 256*1024 {
		want = 256 * 1024
	}
	s.mu.Lock()
	if s.mode != "play" || s.f == nil {
		s.mu.Unlock()
		slog.Warn("🎵 stream read failed", "err", "no_active_download", "offset", cmd.Offset)
		return send.Text(ctx, typed("media_chunk", "no_active_download"))
	}
	if cmd.Offset < 0 || cmd.Offset > s.size {
		path := s.path
		s.mu.Unlock()
		slog.Warn("🎵 stream read failed", "path", path, "err", "invalid_path", "offset", cmd.Offset)
		return send.Text(ctx, typed("media_chunk", "invalid_path"))
	}
	if cmd.Offset+want > s.size {
		want = s.size - cmd.Offset
	}
	buf := make([]byte, want)
	n, err := s.f.ReadAt(buf, cmd.Offset)
	s.offset = cmd.Offset + int64(n)
	path := s.path
	first := !s.noted && n > 0
	if first {
		s.noted = true
	}
	s.mu.Unlock()
	if first {
		slog.Info("🎵 stream sending", "path", path, "offset", cmd.Offset, "bytes", n)
	}
	if n == 0 {
		if err != nil && err != io.EOF {
			slog.Warn("🎵 stream read failed", "path", path, "offset", cmd.Offset, "err", err)
			return send.Text(ctx, typed("media_chunk", "file_open_failed"))
		}
		return send.Text(ctx, map[string]any{"type": "media_chunk", "len": 0})
	}
	if err := send.Text(ctx, map[string]any{"type": "media_chunk", "len": n}); err != nil {
		return err
	}
	return send.Binary(ctx, buf[:n])
}

func (s *Session) mediaSeek(ctx context.Context, send Sender, cmd command) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.mode != "play" || s.f == nil {
		slog.Warn("🎵 stream seek failed", "err", "no_active_download", "ms", cmd.Ms)
		return send.Text(ctx, typed("media_seek", "no_active_download"))
	}
	ms := cmd.Ms
	if ms < 0 {
		ms = 0
	}
	var off int64
	switch {
	case s.info.ByteRate > 0:
		off = s.info.DataStart + s.info.ByteRate*ms/1000
	case s.info.DurationMs > 0 && s.size > 0:
		off = s.size * ms / s.info.DurationMs
	default:
		off = 0
	}
	if off < 0 {
		off = 0
	}
	if off > s.size {
		off = s.size
	}
	s.offset = off
	s.noted = false
	slog.Info("🎵 stream seek", "path", s.path, "ms", ms, "offset", off)
	return send.Text(ctx, map[string]any{"type": "media_seek", "ok": true, "offset": off})
}

func (s *Session) downStart(ctx context.Context, send Sender, cmd command) error {
	f, st, err := s.roots.Open(cmd.FS, cmd.Path)
	if err != nil {
		slog.Warn("⬇️ download open failed", "fs", cmd.FS, "path", cmd.Path, "err", fsys.Code(err))
		return send.Text(ctx, fail(fsys.Code(err)))
	}
	s.mu.Lock()
	s.reset()
	s.mode = "down"
	s.f = f
	s.path = cmd.Path
	s.size = st.Size()
	s.offset = 0
	s.chunk = 32 * 1024
	s.mu.Unlock()
	slog.Info("⬇️ download open", "path", cmd.Path, "size", st.Size())
	return send.Text(ctx, map[string]any{
		"type": "file_down_start",
		"ok":   true,
		"size": st.Size(),
	})
}

func (s *Session) downNext(ctx context.Context, send Sender) error {
	s.mu.Lock()
	if s.mode != "down" || s.f == nil {
		s.mu.Unlock()
		return send.Text(ctx, fail("no_active_download"))
	}
	if s.offset >= s.size {
		s.mu.Unlock()
		return send.Text(ctx, map[string]any{"type": "file_chunk", "len": 0, "eof": true})
	}
	buf := make([]byte, s.chunk)
	n, err := s.f.ReadAt(buf, s.offset)
	last := false
	if n > 0 {
		s.offset += int64(n)
		last = s.offset >= s.size
	}
	s.mu.Unlock()
	if n == 0 {
		if err != nil && err != io.EOF {
			return send.Text(ctx, fail("file_open_failed"))
		}
		return send.Text(ctx, map[string]any{"type": "file_chunk", "len": 0, "eof": true})
	}
	if err := send.Text(ctx, map[string]any{"type": "file_chunk", "len": n, "eof": last}); err != nil {
		return err
	}
	return send.Binary(ctx, buf[:n])
}

func (s *Session) upStart(ctx context.Context, send Sender, cmd command) error {
	if cmd.Name == "" {
		return send.Text(ctx, fail("invalid_name"))
	}
	if cmd.Size < 0 {
		return send.Text(ctx, fail("invalid_path"))
	}
	virtual := joinVirtual(cmd.Path, cmd.Name)
	full, err := s.roots.Resolve(cmd.FS, virtual)
	if err != nil {
		slog.Warn("⬆️ upload open failed", "path", virtual, "err", fsys.Code(err))
		return send.Text(ctx, fail(fsys.Code(err)))
	}
	_, _, free := system.DiskUsage(full)
	if cmd.Size > 0 && uint64(cmd.Size) > free {
		return send.Text(ctx, fail("write_failed"))
	}
	f, err := s.roots.Create(cmd.FS, virtual)
	if err != nil {
		slog.Warn("⬆️ upload open failed", "path", virtual, "err", fsys.Code(err))
		return send.Text(ctx, fail(fsys.Code(err)))
	}
	chunk := 32 * 1024
	s.mu.Lock()
	s.reset()
	s.mode = "up"
	s.f = f
	s.path = virtual
	s.upGot = 0
	s.upSize = cmd.Size
	s.upChunk = chunk
	empty := cmd.Size == 0
	if empty {
		s.reset()
	}
	s.mu.Unlock()
	slog.Info("⬆️ upload open", "path", virtual, "size", cmd.Size)
	if err := send.Text(ctx, map[string]any{"type": "file_up_start", "ok": true, "chunkSize": chunk}); err != nil {
		return err
	}
	if empty {
		return send.Text(ctx, map[string]any{"type": "file_up_done", "ok": true})
	}
	return nil
}

func (s *Session) reset() {
	if s.f != nil {
		_ = s.f.Close()
		s.f = nil
	}
	s.mode = ""
	s.path = ""
	s.size = 0
	s.offset = 0
	s.upGot = 0
	s.upSize = 0
}

func fail(code string) map[string]any {
	return map[string]any{"ok": false, "error": code}
}

func typed(kind, code string) map[string]any {
	return map[string]any{"type": kind, "ok": false, "error": code}
}

func clamp(n, def, max int) int {
	if n <= 0 {
		return def
	}
	if n > max {
		return max
	}
	return n
}

func joinVirtual(dir, name string) string {
	if dir == "" || dir == "/" {
		return path.Join("/", name)
	}
	return path.Join(dir, name)
}
