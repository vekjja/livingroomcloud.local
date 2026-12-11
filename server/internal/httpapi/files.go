package httpapi

import (
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"mime"
	"net/http"
	"os"
	"path/filepath"
	"strings"

	"livingroom.cloud/server/internal/auth"
	"livingroom.cloud/server/internal/fsys"
	"livingroom.cloud/server/internal/media"
	"livingroom.cloud/server/internal/remote"
	"livingroom.cloud/server/internal/system"
)

// refreshDisks looks for disks again. A USB drive can arrive at any time.
func (s *Server) refreshDisks() {
	disks := s.Disks()
	vols := make([]fsys.Volume, 0, len(disks))
	for _, disk := range disks {
		vols = append(vols, fsys.Volume{Name: disk.Name, Path: disk.Path, Home: disk.Home})
	}
	s.Files.SetVolumes(vols)
}

// files is the disks as this request may use them. hidden=1 adds the names
// that start with ".", for whoever may have them: anybody else who asks gets
// what everybody gets.
func (s *Server) files(r *http.Request) fsys.Access {
	if r.URL.Query().Get("hidden") == "" || s.hiddenBar(r) != "" {
		return s.Files.Plain()
	}
	return s.Files.WithHidden()
}

// hiddenBar is why a request does not get hidden names: "role" for anybody
// but an admin. Through the relay it takes the terminal's password as well,
// which is "password" until it is given, and "home" while there is none: the
// shell's own files, such as .bashrc, are among those names, and whoever
// writes them has what the password guards. Empty is no reason.
func (s *Server) hiddenBar(r *http.Request) string {
	if role, ok := s.role(r); !ok || role != auth.Admin {
		return "role"
	}
	if !remote.Via(r) {
		return ""
	}
	if !s.TerminalGate.Closed() {
		return "home"
	}
	if !s.TerminalGate.Valid(terminalPass(r)) {
		return "password"
	}
	return ""
}

// resolve turns a path from the dashboard into a real one. A player asks
// for the same file many times while it plays, so the disks are only looked
// for again when the path does not fit the ones already known.
func (s *Server) resolve(p string) (string, error) {
	return s.resolveAs(s.Files.Plain(), p)
}

func (s *Server) resolveAs(files fsys.Access, p string) (string, error) {
	full, err := files.Resolve(p)
	if err == nil {
		return full, nil
	}
	s.refreshDisks()
	return files.Resolve(p)
}

func fileError(w http.ResponseWriter, err error) {
	writeJSON(w, http.StatusBadRequest, map[string]string{"error": fsys.Code(err)})
}

// storage reports the space on the disk that holds path. Without a path it
// is the disk with the home folder.
func (s *Server) storage(w http.ResponseWriter, r *http.Request) {
	s.refreshDisks()
	p := r.URL.Query().Get("path")
	var full string
	if p == "" || p == "/" {
		for _, vol := range s.Files.Volumes() {
			if vol.Home {
				full = vol.Path
			}
		}
	}
	if full == "" {
		var err error
		if full, err = s.files(r).Resolve(p); err != nil {
			slog.Warn("💾 storage failed", "path", p, "err", fsys.Code(err))
			fileError(w, err)
			return
		}
	}
	total, used, free := system.DiskUsage(full)
	writeJSON(w, http.StatusOK, map[string]any{"total": total, "used": used, "free": free})
}

// listFiles lists one folder, or with recursive=1 every file below it.
// ext narrows a recursive listing to the given extensions, comma separated.
// path in the answer is the real folder, which matters when the request
// named a library by its short name. hidden=1 lists hidden names too, and the
// answer says when it does not: see hiddenBar.
func (s *Server) listFiles(w http.ResponseWriter, r *http.Request) {
	s.refreshDisks()
	q := r.URL.Query()
	p := q.Get("path")
	access := s.files(r)
	var (
		files []fsys.Entry
		err   error
	)
	if q.Get("recursive") != "" {
		var exts []string
		if list := q.Get("ext"); list != "" {
			exts = strings.Split(list, ",")
		}
		files, err = s.Files.ListRecursive(p, exts)
	} else {
		files, err = access.List(p)
	}
	if err != nil {
		slog.Warn("📁 list files failed", "path", p, "err", fsys.Code(err))
		fileError(w, err)
		return
	}
	dir := "/"
	if full, err := access.Resolve(p); err == nil {
		dir = full
	}
	slog.Debug("📁 list files", "path", dir, "count", len(files))
	answer := map[string]any{"path": dir, "files": files}
	if q.Get("hidden") != "" && !access.Hidden {
		answer["hiddenBar"] = s.hiddenBar(r)
	}
	writePolledJSON(w, r, answer)
}

type fileRequest struct {
	Path string `json:"path"`
	Name string `json:"name"`
	// To is the folder a file is moved into.
	To string `json:"to"`
}

func readFileRequest(w http.ResponseWriter, r *http.Request) (fileRequest, bool) {
	var body fileRequest
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid_path"})
		return body, false
	}
	return body, true
}

func (s *Server) mkdir(w http.ResponseWriter, r *http.Request) {
	body, ok := readFileRequest(w, r)
	if !ok {
		return
	}
	s.refreshDisks()
	s.fileResult(w, "mkdir", s.files(r).Mkdir(body.Path, body.Name), "path", body.Path, "name", body.Name)
}

func (s *Server) rename(w http.ResponseWriter, r *http.Request) {
	body, ok := readFileRequest(w, r)
	if !ok {
		return
	}
	s.refreshDisks()
	s.fileResult(w, "rename", s.files(r).Rename(body.Path, body.Name), "path", body.Path, "name", body.Name)
}

// move puts a file or folder into another folder on the same disk.
func (s *Server) move(w http.ResponseWriter, r *http.Request) {
	body, ok := readFileRequest(w, r)
	if !ok {
		return
	}
	s.refreshDisks()
	s.fileResult(w, "move", s.files(r).Move(body.Path, body.To), "path", body.Path, "to", body.To)
}

func (s *Server) delete(w http.ResponseWriter, r *http.Request) {
	body, ok := readFileRequest(w, r)
	if !ok {
		return
	}
	s.refreshDisks()
	s.fileResult(w, "delete", s.files(r).Delete(body.Path), "path", body.Path)
}

func (s *Server) fileResult(w http.ResponseWriter, op string, err error, attrs ...any) {
	if err != nil {
		slog.Warn("📁 "+op+" failed", append(attrs, "err", fsys.Code(err))...)
		fileError(w, err)
		return
	}
	slog.Info("📁 "+op, attrs...)
	s.filesChanged()
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

// filesChanged tells the libraries that a folder changed in Files. The videos
// are looked at now rather than at the next scan, so a film that was deleted
// leaves the library at once, and the songs the next time the music is asked
// for.
func (s *Server) filesChanged() {
	if s.Videos != nil {
		s.Videos.Wake()
	}
	if s.Music != nil {
		s.Music.Changed()
	}
}

// upload stores the request body as the file name in the folder path.
//
// The bytes go to a hidden file next to the target and take its name only
// once all of them have arrived. A transfer that stops halfway leaves
// nothing behind, and a file being replaced stays whole until then.
func (s *Server) upload(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	name := q.Get("name")
	access := s.files(r)
	if !access.ValidName(name) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid_name"})
		return
	}
	s.refreshDisks()
	dir, err := access.Resolve(q.Get("path"))
	if err != nil {
		fileError(w, err)
		return
	}
	if st, err := os.Stat(dir); err != nil || !st.IsDir() {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid_path"})
		return
	}
	if r.ContentLength > 0 {
		if _, _, free := system.DiskUsage(dir); free > 0 && uint64(r.ContentLength) > free {
			writeJSON(w, http.StatusInsufficientStorage, map[string]string{"error": "no_space"})
			return
		}
	}
	tmp, err := os.CreateTemp(dir, ".upload-*")
	if err != nil {
		slog.Warn("📁 upload failed", "path", dir, "name", name, "err", err)
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "write_failed"})
		return
	}
	kept := false
	defer func() {
		tmp.Close()
		if !kept {
			os.Remove(tmp.Name())
		}
	}()
	// A plain writer and a large buffer: the default copy moves 32 KB at a
	// time, which is slow for a film on an SD card.
	n, err := io.CopyBuffer(struct{ io.Writer }{tmp}, r.Body, make([]byte, 512<<10))
	if err == nil && r.ContentLength >= 0 && n != r.ContentLength {
		err = io.ErrUnexpectedEOF
	}
	if err == nil {
		err = tmp.Chmod(0o644)
	}
	if err == nil {
		err = tmp.Close()
	}
	target := filepath.Join(dir, name)
	if err == nil {
		err = os.Rename(tmp.Name(), target)
	}
	if err != nil {
		slog.Warn("📁 upload failed", "path", target, "received", n, "err", err)
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "write_failed"})
		return
	}
	kept = true
	slog.Info("📁 upload", "path", target, "size", n)
	s.filesChanged()
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "path": target, "size": n})
}

// stream sends one file. It answers Range requests, which is how a browser
// seeks in a song or a film and how it resumes a download. download=1 asks
// the browser to save the file instead of showing it.
func (s *Server) stream(w http.ResponseWriter, r *http.Request) {
	p := r.URL.Query().Get("path")
	// A player may be in the middle of a song that has moved to a drive.
	if now := s.Music.Where(p); now != "" {
		p = now
	}
	full, err := s.resolveAs(s.files(r), p)
	if err != nil {
		slog.Warn("📁 serve file failed", "path", p, "err", fsys.Code(err))
		fileError(w, err)
		return
	}
	f, err := os.Open(full)
	if err != nil {
		slog.Warn("📁 serve file failed", "path", full, "err", err)
		http.NotFound(w, r)
		return
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		http.NotFound(w, r)
		return
	}
	if st.IsDir() {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "is_directory"})
		return
	}
	if r.URL.Query().Get("download") != "" {
		w.Header().Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": st.Name()}))
	}
	http.ServeContent(w, r, st.Name(), st.ModTime(), f)
}

// audioInfo reports the length and encoding of one song, so the player can
// show them before the song has loaded.
func (s *Server) audioInfo(w http.ResponseWriter, r *http.Request) {
	full, err := s.resolve(r.URL.Query().Get("path"))
	if err != nil {
		fileError(w, err)
		return
	}
	info, err := media.Probe(full)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			http.NotFound(w, r)
			return
		}
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "file_open_failed"})
		return
	}
	w.Header().Set("Cache-Control", "private, max-age=300")
	writeJSON(w, http.StatusOK, info)
}
