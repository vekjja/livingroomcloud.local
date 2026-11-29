package httpapi

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"

	"github.com/coder/websocket"

	"livingroom.cloud/server/internal/fsys"
	"livingroom.cloud/server/internal/media"
)

type controlMsg struct {
	Cmd        string          `json:"cmd"`
	Config     json.RawMessage `json:"config"`
	FS         string          `json:"fs"`
	Path       string          `json:"path"`
	Name       string          `json:"name"`
	OldPath    string          `json:"oldPath"`
	NewName    string          `json:"newName"`
	Offset     int64           `json:"offset"`
	MaxBytes   int64           `json:"maxBytes"`
	TailBytes  int64           `json:"tailBytes"`
	Recursive  bool            `json:"recursive"`
	Extensions []string        `json:"extensions"`
}

func (s *Server) control(w http.ResponseWriter, r *http.Request) {
	if !originAllowed(r) {
		slog.Warn("🔌 control rejected", "reason", "origin", "origin", r.Header.Get("Origin"), "remote", r.RemoteAddr)
		http.Error(w, "origin not allowed", http.StatusForbidden)
		return
	}
	conn, err := websocket.Accept(w, r, &websocket.AcceptOptions{InsecureSkipVerify: true})
	if err != nil {
		slog.Warn("🔌 control accept failed", "remote", r.RemoteAddr, "err", err)
		return
	}
	conn.SetReadLimit(1 << 20)
	if !s.allowed(r) {
		slog.Warn("🔌 control rejected", "reason", "unauthorized", "remote", r.RemoteAddr)
		_ = conn.Close(websocket.StatusPolicyViolation, "unauthorized")
		return
	}
	slog.Info("🔌 control connected", "remote", r.RemoteAddr)
	defer conn.Close(websocket.StatusNormalClosure, "")
	sock := &socket{conn: conn}
	ctx := r.Context()
	for {
		_, data, err := conn.Read(ctx)
		if err != nil {
			logSocketEnd("control", r.RemoteAddr, err)
			return
		}
		if err := s.handleControl(ctx, sock, data); err != nil {
			slog.Warn("🔌 control write failed", "remote", r.RemoteAddr, "err", err)
			return
		}
	}
}

func (s *Server) handleControl(ctx context.Context, sock *socket, data []byte) error {
	var msg controlMsg
	if err := json.Unmarshal(data, &msg); err != nil {
		return sock.Text(ctx, map[string]any{"ok": false, "error": "unknown_cmd"})
	}
	switch msg.Cmd {
	case "ping":
		return sock.Text(ctx, map[string]any{"cmd": "ping", "ok": true})
	case "get_config":
		return sock.Text(ctx, map[string]any{"cmd": "get_config", "ok": true, "config": s.Config.Get()})
	case "set_config":
		return s.setConfig(ctx, sock, msg.Config)
	case "get_info":
		return sock.Text(ctx, map[string]any{"cmd": "get_info", "ok": true, "info": s.snapshot()})
	case "get_rssi":
		snap := s.snapshot()
		return sock.Text(ctx, map[string]any{"cmd": "get_rssi", "ok": true, "rssi": snap.RSSI})
	case "get_logs":
		return s.getLogs(ctx, sock, msg)
	case "get_storage":
		return s.wsStorage(ctx, sock, msg.FS, msg.Path)
	case "list_files":
		return s.wsList(ctx, sock, msg)
	case "mkdir":
		return s.wsCode(ctx, sock, "mkdir", s.Files.Mkdir(msg.FS, msg.Path, msg.Name))
	case "rename_file":
		return s.wsCode(ctx, sock, "rename_file", s.Files.Rename(msg.FS, msg.OldPath, msg.NewName))
	case "delete_file":
		return s.wsCode(ctx, sock, "delete_file", s.Files.Delete(msg.FS, msg.Path))
	case "set_gpio", "set_pwm":
		return sock.Text(ctx, map[string]any{"cmd": msg.Cmd, "ok": true})
	case "take_snapshot":
		return sock.Text(ctx, map[string]any{"cmd": msg.Cmd, "ok": false, "error": "camera_unavailable"})
	default:
		slog.Warn("🎛️ control unknown", "cmd", msg.Cmd)
		return sock.Text(ctx, map[string]any{"cmd": msg.Cmd, "ok": false, "error": "unknown_cmd"})
	}
}

func (s *Server) setConfig(ctx context.Context, sock *socket, raw json.RawMessage) error {
	if len(raw) == 0 {
		return sock.Text(ctx, map[string]any{"cmd": "set_config", "ok": false, "error": "invalid_path"})
	}
	var patch map[string]any
	if err := json.Unmarshal(raw, &patch); err != nil {
		return sock.Text(ctx, map[string]any{"cmd": "set_config", "ok": false, "error": "invalid_path"})
	}
	if err := s.Config.Merge(patch); err != nil {
		slog.Error("⚙️ save config failed", "err", err)
		return sock.Text(ctx, map[string]any{"cmd": "set_config", "ok": false, "error": "write_failed"})
	}
	slog.Info("⚙️ config saved", "keys", len(patch))
	return sock.Text(ctx, map[string]any{"cmd": "set_config", "ok": true})
}

func (s *Server) getLogs(ctx context.Context, sock *socket, msg controlMsg) error {
	chunk, start, next, eof, err := readLogSlice(s.LogFile, msg.Offset, msg.MaxBytes, msg.TailBytes)
	if err != nil {
		return sock.Text(ctx, map[string]any{"cmd": "get_logs", "ok": false, "error": "file_open_failed"})
	}
	return sock.Text(ctx, map[string]any{
		"cmd":    "get_logs",
		"ok":     true,
		"logs":   string(chunk),
		"offset": start,
		"next":   next,
		"eof":    eof,
	})
}

func (s *Server) wsStorage(ctx context.Context, sock *socket, fsName, virtual string) error {
	total, used, free, err := s.usage(fsName, virtual)
	if err != nil {
		return sock.Text(ctx, map[string]any{"cmd": "get_storage", "ok": false, "error": fsys.Code(err)})
	}
	return sock.Text(ctx, map[string]any{
		"cmd":   "get_storage",
		"ok":    true,
		"fs":    fsName,
		"total": total,
		"used":  used,
		"free":  free,
	})
}

func (s *Server) wsList(ctx context.Context, sock *socket, msg controlMsg) error {
	s.refreshDisks()
	var files []fsys.Entry
	var err error
	if msg.Recursive {
		files, err = s.Files.ListRecursive(msg.FS, msg.Path, msg.Extensions)
	} else {
		files, err = s.Files.List(msg.FS, msg.Path)
	}
	if err != nil {
		slog.Warn("📁 list files failed", "fs", msg.FS, "path", msg.Path, "err", fsys.Code(err))
		return sock.Text(ctx, map[string]any{"cmd": "list_files", "ok": false, "error": fsys.Code(err)})
	}
	slog.Info("📁 list files", "fs", msg.FS, "path", msg.Path, "count", len(files))
	return sock.Text(ctx, map[string]any{"cmd": "list_files", "ok": true, "files": files})
}

func (s *Server) wsCode(ctx context.Context, sock *socket, cmd string, err error) error {
	if err != nil {
		slog.Warn("📁 "+cmd+" failed", "err", fsys.Code(err))
		return sock.Text(ctx, map[string]any{"cmd": cmd, "ok": false, "error": fsys.Code(err)})
	}
	slog.Info("📁 " + cmd)
	return sock.Text(ctx, map[string]any{"cmd": cmd, "ok": true})
}

func (s *Server) media(w http.ResponseWriter, r *http.Request) {
	if !originAllowed(r) {
		slog.Warn("🔌 media rejected", "reason", "origin", "origin", r.Header.Get("Origin"), "remote", r.RemoteAddr)
		http.Error(w, "origin not allowed", http.StatusForbidden)
		return
	}
	conn, err := websocket.Accept(w, r, &websocket.AcceptOptions{InsecureSkipVerify: true})
	if err != nil {
		slog.Warn("🔌 media accept failed", "remote", r.RemoteAddr, "err", err)
		return
	}
	conn.SetReadLimit(32 << 20)
	if !s.allowed(r) {
		slog.Warn("🔌 media rejected", "reason", "unauthorized", "remote", r.RemoteAddr)
		_ = conn.Close(websocket.StatusPolicyViolation, "unauthorized")
		return
	}
	slog.Info("🔌 media connected", "remote", r.RemoteAddr)
	defer conn.Close(websocket.StatusNormalClosure, "")
	sock := &socket{conn: conn}
	session := media.NewSession(s.Files)
	defer session.Close()
	ctx := r.Context()
	for {
		kind, data, err := conn.Read(ctx)
		if err != nil {
			logSocketEnd("media", r.RemoteAddr, err)
			return
		}
		var call error
		if kind == websocket.MessageBinary {
			call = session.HandleBinary(ctx, sock, data)
		} else {
			call = session.HandleText(ctx, sock, data)
		}
		if call != nil {
			slog.Warn("🔌 media write failed", "remote", r.RemoteAddr, "err", call)
			return
		}
	}
}

func logSocketEnd(name, remote string, err error) {
	status := websocket.CloseStatus(err)
	if status == websocket.StatusNormalClosure || status == websocket.StatusGoingAway {
		slog.Info("🔌 "+name+" disconnected", "remote", remote)
		return
	}
	slog.Warn("🔌 "+name+" disconnected", "remote", remote, "status", status, "err", err)
}

func originAllowed(r *http.Request) bool {
	origin := r.Header.Get("Origin")
	if origin == "" {
		return true
	}
	return allowOrigin(origin)
}
