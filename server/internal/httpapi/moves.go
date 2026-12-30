package httpapi

// Moving videos and songs from the device to a USB drive. It takes a while,
// so it goes on in the background, one thing after the other, and the
// dashboard asks how far it is. What is asked for meanwhile goes to the end
// of the line.

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"path/filepath"
	"slices"
	"sync"
	"time"

	"livingroom.cloud/server/internal/carry"
	"livingroom.cloud/server/internal/system"
)

// spareRoom is left free on a drive.
const spareRoom = 100 << 20

// mostProblems is how many reasons are told when many things did not move.
const mostProblems = 20

// moveStatus is how far the moving is. Title is what is being moved now. The
// counts and sizes are of all that was asked for since nothing was moving.
type moveStatus struct {
	Moving bool   `json:"moving"`
	Drive  string `json:"drive,omitempty"`
	Title  string `json:"title,omitempty"`
	Count  int    `json:"count"`
	Done   int    `json:"done"`
	Size   int64  `json:"size"`
	Moved  int64  `json:"moved"`
	// Problems is why some of it is still on the device.
	Problems []string `json:"problems"`
	Stopped  bool     `json:"stopped,omitempty"`
	// Ended is when it was through, in milliseconds.
	Ended int64 `json:"ended,omitempty"`
}

// move is one thing to move: a video, or the songs of one folder.
type move struct {
	title string
	count int
	size  int64
	drive system.Disk
	act   func(ctx context.Context, copied func(int64)) error
}

// mover moves one thing at a time.
type mover struct {
	mu     sync.Mutex
	line   []move
	status moveStatus
	stop   context.CancelFunc
}

func (m *mover) now() moveStatus {
	m.mu.Lock()
	defer m.mu.Unlock()
	out := m.status
	out.Problems = append([]string{}, m.status.Problems...)
	return out
}

// promised is what is still to be written to a drive.
func (m *mover) promised(mount string) int64 {
	m.mu.Lock()
	defer m.mu.Unlock()
	n := int64(0)
	for _, one := range m.line {
		if samePath(one.drive.Mount, mount) {
			n += one.size
		}
	}
	return n
}

// add puts things at the end of the line, and starts when nothing is moving.
func (m *mover) add(ctx context.Context, things []move) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if !m.status.Moving {
		m.status = moveStatus{Moving: true}
	}
	for _, one := range things {
		m.status.Count += one.count
		m.status.Size += one.size
	}
	m.line = append(m.line, things...)
	if m.stop != nil {
		return
	}
	ctx, m.stop = context.WithCancel(ctx)
	go m.run(ctx)
}

func (m *mover) run(ctx context.Context) {
	for {
		m.mu.Lock()
		if len(m.line) == 0 || ctx.Err() != nil {
			m.status.Moving, m.status.Title = false, ""
			m.status.Stopped = ctx.Err() != nil
			m.status.Ended = time.Now().UnixMilli()
			m.line = nil
			m.stop()
			m.stop = nil
			slog.Info("💽 moving to a drive is done", "moved", m.status.Done, "of", m.status.Count, "problems", len(m.status.Problems))
			m.mu.Unlock()
			return
		}
		one := m.line[0]
		m.status.Title, m.status.Drive = one.title, one.drive.Name
		before := m.status.Moved
		m.mu.Unlock()

		err := one.act(ctx, func(n int64) {
			m.mu.Lock()
			m.status.Moved = min(m.status.Moved+n, before+one.size)
			m.mu.Unlock()
		})

		m.mu.Lock()
		m.line = m.line[1:]
		m.status.Moved = before + one.size
		switch {
		case err == nil:
			m.status.Done += one.count
		case ctx.Err() != nil:
			m.status.Moved = before
		default:
			m.failed(one, err)
		}
		m.mu.Unlock()
	}
}

// failed notes why something did not move. On a drive that is full or gone
// the rest has no chance either. m.mu is held.
func (m *mover) failed(one move, err error) {
	slog.Warn("💽 could not move to the drive", "what", one.title, "drive", one.drive.Name, "err", err)
	var problem carry.Problem
	if !errors.As(err, &problem) {
		problem = "It could not be copied"
	}
	if problem == carry.ErrFull || problem == carry.ErrGone {
		m.status.Problems = append(m.status.Problems, string(problem))
		m.line = slices.DeleteFunc(m.line, func(other move) bool { return samePath(other.drive.Mount, one.drive.Mount) })
		return
	}
	if len(m.status.Problems) < mostProblems {
		m.status.Problems = append(m.status.Problems, one.title+": "+string(problem))
	}
}

// halt stops after what is copied now is taken back.
func (m *mover) halt() {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.stop != nil {
		m.stop()
	}
}

func (s *Server) moveStatus(w http.ResponseWriter, r *http.Request) {
	writePolledJSON(w, r, s.moves.now())
}

func (s *Server) stopMoving(w http.ResponseWriter, _ *http.Request) {
	s.moves.halt()
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

// startMoving takes videos, by their paths in the library, or songs, and the
// drive they go to.
func (s *Server) startMoving(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Kind  string   `json:"kind"`
		Paths []string `json:"paths"`
		Drive string   `json:"drive"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 8<<20)).Decode(&req); err != nil || len(req.Paths) == 0 || (req.Kind != "videos" && req.Kind != "music") {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Could not understand that"})
		return
	}
	things, err := s.thingsToMove(r.Context(), req.Kind, req.Paths, req.Drive)
	if err != nil {
		writeJSON(w, http.StatusConflict, map[string]string{"error": err.Error()})
		return
	}
	s.moves.add(s.life, things)
	writeJSON(w, http.StatusAccepted, s.moves.now())
}

func (s *Server) thingsToMove(ctx context.Context, kind string, paths []string, mount string) ([]move, error) {
	drives := s.usbDrives()
	at := slices.IndexFunc(drives, func(d system.Disk) bool { return mount != "" && samePath(d.Mount, mount) })
	if at < 0 {
		return nil, errDriveGone
	}
	drive := drives[at]
	if !writable(drive.Mount) {
		return nil, errors.New("That drive is read-only, so nothing can be saved on it")
	}
	// mpv has the list it plays by the files there were.
	if s.TV != nil {
		listed := s.TV.Listed()
		for _, path := range paths {
			if listed[path] {
				return nil, errors.New("The TV is playing some of it. Stop that first")
			}
		}
	}
	// A device of the network fetches what it plays by the files there were.
	if s.Cast != nil {
		listed := s.Cast.Listed()
		for _, path := range paths {
			if listed[path] {
				return nil, errors.New("Some of it is playing on another device. Stop that first")
			}
		}
	}
	var things []move
	var err error
	if kind == "videos" {
		things, err = s.videosToMove(paths, drive)
	} else {
		things, err = s.musicToMove(ctx, paths, drive)
	}
	if err != nil {
		return nil, err
	}
	size := s.moves.promised(drive.Mount)
	for _, one := range things {
		size += one.size
	}
	if size+spareRoom > int64(drive.Free) {
		return nil, fmt.Errorf("%s has no room for that: it takes %s, and %s is free", drive.Name, inGB(size), inGB(int64(drive.Free)))
	}
	return things, nil
}

func inGB(size int64) string {
	if size < 1<<30 {
		return fmt.Sprintf("%d MB", (size+1<<20-1)>>20)
	}
	return fmt.Sprintf("%.1f GB", float64(size)/(1<<30))
}

// videosToMove leaves out what cannot be moved, unless that is everything.
func (s *Server) videosToMove(paths []string, drive system.Disk) ([]move, error) {
	shelf := filepath.Join(drive.Mount, driveFolder, driveVideos)
	var things []move
	var refused error
	for _, path := range paths {
		title, size, err := s.Videos.Movable(path)
		if err != nil {
			refused = err
			continue
		}
		things = append(things, move{title: title, count: 1, size: size, drive: drive, act: func(ctx context.Context, copied func(int64)) error {
			return s.Videos.Move(ctx, path, drive.Mount, shelf, copied)
		}})
	}
	if len(things) == 0 {
		return nil, refused
	}
	return things, nil
}

// musicToMove makes one thing of the songs of each folder.
func (s *Server) musicToMove(ctx context.Context, paths []string, drive system.Disk) ([]move, error) {
	var held []string
	if s.Torrents != nil {
		held, _ = s.Torrents.UnfinishedPaths(ctx)
	}
	to := filepath.Join(drive.Mount, driveFolder, driveMusic)
	folders := map[string][]string{}
	things := map[string]*move{}
	var order []string
	downloading := false
	for _, path := range paths {
		song, ok := s.Music.Movable(path)
		if !ok {
			continue
		}
		if slices.Contains(held, filepath.Clean(path)) {
			downloading = true
			continue
		}
		dir := filepath.Dir(path)
		if slices.Contains(folders[dir], path) {
			continue
		}
		if things[dir] == nil {
			title := song.Album
			if title == "" {
				title = song.Title
			}
			things[dir] = &move{title: title, drive: drive}
			order = append(order, dir)
		}
		folders[dir] = append(folders[dir], path)
		things[dir].count++
		things[dir].size += song.Size
	}
	if len(order) == 0 {
		if downloading {
			return nil, errors.New("That is still downloading. Move it once that is done")
		}
		return nil, errors.New("None of that is on the device")
	}
	out := make([]move, 0, len(order))
	for _, dir := range order {
		songs := folders[dir]
		things[dir].act = func(ctx context.Context, copied func(int64)) error {
			return s.Music.Move(ctx, songs, drive.Mount, to, copied)
		}
		out = append(out, *things[dir])
	}
	return out, nil
}

func (s *Server) moveRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/moves", s.authed(s.moveStatus))
	mux.HandleFunc("POST /api/moves", s.admin(s.startMoving))
	mux.HandleFunc("POST /api/moves/stop", s.admin(s.stopMoving))
}
