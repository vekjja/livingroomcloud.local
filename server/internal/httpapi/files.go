package httpapi

import (
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"os"
	"strconv"
	"strings"

	"livingroom.cloud/server/internal/fsys"
	"livingroom.cloud/server/internal/system"
)

func (s *Server) storage(w http.ResponseWriter, r *http.Request) {
	fsName := r.URL.Query().Get("fs")
	s.refreshDisks()
	total, used, free, err := s.usage(fsName, r.URL.Query().Get("path"))
	if err != nil {
		slog.Warn("💾 storage failed", "fs", fsName, "err", fsys.Code(err))
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": fsys.Code(err)})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"total": total, "used": used, "free": free})
}

func (s *Server) usage(fsName, virtual string) (total, used, free uint64, err error) {
	if fsName == "disk" {
		s.refreshDisks()
		if virtual == "" || virtual == "/" {
			for _, vol := range s.Files.VolumeSnapshot() {
				if vol.Home {
					total, used, free = disk(vol.Path)
					return total, used, free, nil
				}
			}
		}
		full, err := s.Files.Resolve("disk", virtual)
		if err != nil {
			return 0, 0, 0, err
		}
		total, used, free = disk(full)
		return total, used, free, nil
	}
	if fsName == "sd" || fsName == "media" {
		if _, err = s.Files.Base(fsName); err != nil {
			return 0, 0, 0, err
		}
		total, used, free = system.MediaUsage(s.Files.Paths())
		return total, used, free, nil
	}
	base, err := s.Files.Base(fsName)
	if err != nil {
		return 0, 0, 0, err
	}
	total, used, free = disk(base)
	return total, used, free, nil
}

func (s *Server) refreshDisks() {
	disks := system.Discover(system.Home())
	vols := make([]fsys.Volume, 0, len(disks))
	for _, disk := range disks {
		vols = append(vols, fsys.Volume{Name: disk.Name, Path: disk.Path, Home: disk.Home})
	}
	s.Files.SetVolumes(vols)
}

func (s *Server) listFiles(w http.ResponseWriter, r *http.Request) {
	s.refreshDisks()
	fsName, virtual := r.URL.Query().Get("fs"), r.URL.Query().Get("path")
	files, err := s.Files.List(fsName, virtual)
	if err != nil {
		slog.Warn("📁 list files failed", "fs", fsName, "path", virtual, "err", fsys.Code(err))
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": fsys.Code(err)})
		return
	}
	slog.Info("📁 list files", "fs", fsName, "path", virtual, "count", len(files))
	writeJSON(w, http.StatusOK, map[string]any{"files": files})
}

func (s *Server) mkdir(w http.ResponseWriter, r *http.Request) {
	var body struct {
		FS   string `json:"fs"`
		Path string `json:"path"`
		Name string `json:"name"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&body); err != nil {
		slog.Warn("📁 mkdir failed", "err", "invalid_body")
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid_path"})
		return
	}
	s.fileResult(w, "mkdir", s.Files.Mkdir(body.FS, body.Path, body.Name), "fs", body.FS, "path", body.Path, "name", body.Name)
}

func (s *Server) rename(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	s.fileResult(w, "rename", s.Files.Rename(q.Get("fs"), q.Get("oldPath"), q.Get("newName")),
		"fs", q.Get("fs"), "path", q.Get("oldPath"), "name", q.Get("newName"))
}

func (s *Server) delete(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	s.fileResult(w, "delete", s.Files.Delete(q.Get("fs"), q.Get("path")), "fs", q.Get("fs"), "path", q.Get("path"))
}

func (s *Server) fileResult(w http.ResponseWriter, op string, err error, attrs ...any) {
	if err != nil {
		slog.Warn("📁 "+op+" failed", append(attrs, "err", fsys.Code(err))...)
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": fsys.Code(err)})
		return
	}
	slog.Info("📁 "+op, attrs...)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) stream(w http.ResponseWriter, r *http.Request) {
	fsName := r.URL.Query().Get("fs")
	if fsName == "" {
		fsName = "sd"
	}
	s.serveResolved(w, r, fsName, r.URL.Query().Get("path"))
}

func (s *Server) serveDisk(fsName, prefix string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		virtual := strings.TrimPrefix(r.URL.Path, prefix)
		if virtual == "" {
			virtual = "/"
		}
		if !strings.HasPrefix(virtual, "/") {
			virtual = "/" + virtual
		}
		s.serveResolved(w, r, fsName, virtual)
	}
}

func (s *Server) serveResolved(w http.ResponseWriter, r *http.Request, fsName, virtual string) {
	if tail := r.URL.Query().Get("tail"); tail != "" {
		s.serveTail(w, r, fsName, virtual, tail)
		return
	}
	full, err := s.Files.Resolve(fsName, virtual)
	if err != nil {
		slog.Warn("📁 serve file failed", "fs", fsName, "path", virtual, "err", fsys.Code(err))
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": fsys.Code(err)})
		return
	}
	f, err := os.Open(full)
	if err != nil {
		slog.Warn("📁 serve file failed", "fs", fsName, "path", virtual, "err", err)
		http.NotFound(w, r)
		return
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		slog.Warn("📁 serve file failed", "fs", fsName, "path", virtual, "err", err)
		http.NotFound(w, r)
		return
	}
	if st.IsDir() {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "is_directory"})
		return
	}
	// ServeContent answers Range requests, which is how a browser seeks a movie.
	http.ServeContent(w, r, st.Name(), st.ModTime(), f)
}

func (s *Server) serveTail(w http.ResponseWriter, r *http.Request, fsName, virtual, tail string) {
	n, err := strconv.ParseInt(tail, 10, 64)
	if err != nil || n <= 0 {
		n = 256 * 1024
	}
	if n > 1<<20 {
		n = 1 << 20
	}
	full, err := s.Files.Resolve(fsName, virtual)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": fsys.Code(err)})
		return
	}
	f, err := os.Open(full)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil || st.IsDir() {
		http.NotFound(w, r)
		return
	}
	start := st.Size() - n
	if start < 0 {
		start = 0
	}
	if _, err := f.Seek(start, io.SeekStart); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "file_open_failed"})
		return
	}
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	_, _ = io.Copy(w, io.LimitReader(f, n))
}

func disk(path string) (total, used, free uint64) {
	return systemDisk(path)
}
