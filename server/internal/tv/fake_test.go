package tv

import (
	"bufio"
	"encoding/json"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"slices"
	"sync"
	"testing"
	"time"
)

// fakeMPV is the part of mpv's control socket this package uses: a
// playlist, the properties it reads and sets, and the events it waits for.
type fakeMPV struct {
	t      *testing.T
	socket string
	ln     net.Listener

	mu       sync.Mutex
	clients  map[net.Conn]map[string]bool
	props    map[string]any
	playlist []string
	pos      int
	// broken files fail to open.
	broken map[string]bool
	// covers is the "cover-art-files" setting each file was opened with.
	// mpv shows such a picture in place of the file's own video.
	covers map[string]any
	// quits counts the times mpv was told to quit. Its service starts it
	// again, as new, unless stayDown says there is no screen to start on.
	quits    int
	stayDown bool
	// spawns counts the times it has been started again since.
	spawns int
	// cut is the files that were taken off while they were heard, and not
	// paused first.
	cut []string
}

// takeOff notes whether the file that goes away was still heard.
func (f *fakeMPV) takeOff() {
	if file := f.current(); file != "" && f.props["pause"] != true {
		f.cut = append(f.cut, file)
	}
}

// heardUntilCut reports whether a file was cut off.
func (f *fakeMPV) heardUntilCut(file string) bool {
	f.mu.Lock()
	defer f.mu.Unlock()
	return slices.Contains(f.cut, file)
}

// freshProps is what mpv starts with.
func freshProps() map[string]any {
	return map[string]any{
		"pause": false, "volume": 100.0, "mute": false, "speed": 1.0,
		"aid": false, "sid": false, "track-list": []any{},
		"audio-device": "auto", "audio-device-list": []any{},
		"start": "none", "loop-file": false, "loop-playlist": false,
		"display-width": 1920.0, "display-height": 1080.0,
	}
}

func (f *fakeMPV) quitCount() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.quits
}

// respawn is what the player's service does after mpv quits: a new mpv on
// the same socket, with nothing of the old one left.
func (f *fakeMPV) respawn() {
	f.stop()
	time.Sleep(20 * time.Millisecond)
	f.mu.Lock()
	down := f.stayDown
	f.playlist, f.pos = nil, -1
	f.props = freshProps()
	f.mu.Unlock()
	if !down {
		f.start()
		f.mu.Lock()
		f.spawns++
		f.mu.Unlock()
	}
}

func (f *fakeMPV) spawnCount() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.spawns
}

func newFakeMPV(t *testing.T) *fakeMPV {
	t.Helper()
	// A socket path has to be short, and the test's own folder is not.
	dir, err := os.MkdirTemp("", "tv")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { os.RemoveAll(dir) })
	f := &fakeMPV{
		t:       t,
		socket:  filepath.Join(dir, "mpv.sock"),
		clients: map[net.Conn]map[string]bool{},
		broken:  map[string]bool{},
		covers:  map[string]any{},
		pos:     -1,
		props:   freshProps(),
	}
	f.start()
	t.Cleanup(f.stop)
	return f
}

func (f *fakeMPV) start() {
	ln, err := net.Listen("unix", f.socket)
	if err != nil {
		f.t.Fatal(err)
	}
	f.ln = ln
	go func() {
		for {
			nc, err := ln.Accept()
			if err != nil {
				return
			}
			f.mu.Lock()
			f.clients[nc] = map[string]bool{}
			f.mu.Unlock()
			go f.serve(nc)
		}
	}()
}

// stop closes the socket and every connection, as mpv does when it quits.
func (f *fakeMPV) stop() {
	_ = f.ln.Close()
	_ = os.Remove(f.socket)
	f.mu.Lock()
	for nc := range f.clients {
		_ = nc.Close()
	}
	f.clients = map[net.Conn]map[string]bool{}
	f.mu.Unlock()
}

func (f *fakeMPV) serve(nc net.Conn) {
	scanner := bufio.NewScanner(nc)
	scanner.Buffer(make([]byte, 64<<10), 4<<20)
	for scanner.Scan() {
		var req struct {
			Command   []json.RawMessage `json:"command"`
			RequestID int64             `json:"request_id"`
		}
		if json.Unmarshal(scanner.Bytes(), &req) != nil || len(req.Command) == 0 {
			continue
		}
		args := make([]any, len(req.Command))
		for i, raw := range req.Command {
			_ = json.Unmarshal(raw, &args[i])
		}
		f.mu.Lock()
		data, errText := f.run(nc, args)
		reply := map[string]any{"error": errText, "request_id": req.RequestID}
		if data != nil {
			reply["data"] = data
		}
		f.write(nc, reply)
		f.mu.Unlock()
	}
}

func (f *fakeMPV) write(nc net.Conn, v any) {
	line, _ := json.Marshal(v)
	_, _ = nc.Write(append(line, '\n'))
}

// emit sends an event to every client. f.mu is held.
func (f *fakeMPV) emit(event map[string]any) {
	for nc := range f.clients {
		f.write(nc, event)
	}
}

// change sets a property and tells the clients that watch it. f.mu is held.
func (f *fakeMPV) change(name string, value any) {
	f.props[name] = value
	for nc, watched := range f.clients {
		if watched[name] {
			f.write(nc, map[string]any{"event": "property-change", "name": name, "data": value})
		}
	}
}

func (f *fakeMPV) current() string {
	if f.pos < 0 || f.pos >= len(f.playlist) {
		return ""
	}
	return f.playlist[f.pos]
}

// open starts the playlist entry at pos, or goes idle past the end.
// A file that cannot be opened is skipped, as mpv does. f.mu is held.
func (f *fakeMPV) open(pos int) {
	for {
		f.pos = pos
		f.change("playlist-pos", float64(pos))
		if pos < 0 || pos >= len(f.playlist) {
			f.pos = -1
			f.playlist = nil
			delete(f.props, "path")
			delete(f.props, "time-pos")
			f.change("playlist-pos", -1.0)
			f.change("playlist-count", 0.0)
			f.change("duration", nil)
			f.change("idle-active", true)
			return
		}
		file := f.playlist[pos]
		f.props["path"] = file
		f.covers[file] = f.props["cover-art-files"]
		f.change("idle-active", false)
		f.emit(map[string]any{"event": "start-file"})
		if f.broken[file] {
			f.emit(map[string]any{"event": "end-file", "reason": "error", "file_error": "loading failed"})
			pos++
			continue
		}
		start := 0.0
		if s, ok := f.props["start"].(string); ok && s != "none" {
			_, _ = fmt.Sscanf(s, "%f", &start)
		}
		f.props["time-pos"] = start
		f.emit(map[string]any{"event": "file-loaded"})
		f.change("duration", 600.0)
		return
	}
}

// finish plays the current file to its end and moves on.
func (f *fakeMPV) finish() {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.emit(map[string]any{"event": "end-file", "reason": "eof"})
	f.open(f.pos + 1)
}

func (f *fakeMPV) run(nc net.Conn, args []any) (any, string) {
	name, _ := args[0].(string)
	text := func(i int) string {
		if i < len(args) {
			s, _ := args[i].(string)
			return s
		}
		return ""
	}
	number := func(i int) int {
		if i < len(args) {
			n, _ := args[i].(float64)
			return int(n)
		}
		return 0
	}
	switch name {
	case "observe_property":
		prop := text(2)
		f.clients[nc][prop] = true
		value, ok := f.props[prop]
		if prop == "idle-active" && !ok {
			value = f.pos < 0
		}
		f.write(nc, map[string]any{"event": "property-change", "name": prop, "data": value})
	case "get_property":
		prop := text(1)
		if prop == "idle-active" {
			return f.pos < 0, "success"
		}
		if prop == "playlist" {
			list := []any{}
			for i, file := range f.playlist {
				item := map[string]any{"filename": file}
				if i == f.pos {
					item["current"] = true
				}
				list = append(list, item)
			}
			return list, "success"
		}
		value, ok := f.props[prop]
		if !ok {
			return nil, "property unavailable"
		}
		return value, "success"
	case "set_property":
		f.change(text(1), args[2])
	case "loadfile":
		if text(2) == "append" {
			f.playlist = append(f.playlist, text(1))
			f.change("playlist-count", float64(len(f.playlist)))
			break
		}
		f.takeOff()
		if f.current() != "" {
			f.emit(map[string]any{"event": "end-file", "reason": "stop"})
		}
		f.playlist = []string{text(1)}
		f.change("playlist-count", 1.0)
		f.open(0)
	case "playlist-move":
		from, to := number(1), number(2)
		if from < 0 || from >= len(f.playlist) || to < 0 || to > len(f.playlist) {
			return nil, "invalid parameter"
		}
		playing := f.current()
		entry := f.playlist[from]
		rest := append(append([]string{}, f.playlist[:from]...), f.playlist[from+1:]...)
		if to > from {
			to--
		}
		f.playlist = append(rest[:to:to], append([]string{entry}, rest[to:]...)...)
		for i, file := range f.playlist {
			if file == playing {
				f.pos = i
			}
		}
		f.change("playlist-pos", float64(f.pos))
	case "playlist-next":
		if f.pos+1 < len(f.playlist) {
			f.emit(map[string]any{"event": "end-file", "reason": "stop"})
			f.open(f.pos + 1)
		}
	case "playlist-prev":
		if f.pos > 0 {
			f.emit(map[string]any{"event": "end-file", "reason": "stop"})
			f.open(f.pos - 1)
		}
	case "playlist-shuffle", "playlist-unshuffle":
	case "seek":
		if f.current() == "" {
			return nil, "error running command"
		}
		f.props["time-pos"] = args[1]
	case "stop":
		f.takeOff()
		if f.current() != "" {
			f.emit(map[string]any{"event": "end-file", "reason": "stop"})
		}
		f.open(-1)
	case "quit":
		f.quits++
		f.takeOff()
		go f.respawn()
	case "vf":
		f.props["vf"] = text(2)
	default:
		return nil, "invalid parameter"
	}
	return nil, "success"
}

func (f *fakeMPV) prop(name string) any {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.props[name]
}

func (f *fakeMPV) setProp(name string, value any) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.change(name, value)
}

// cover is the pictures a file was opened with, as "cover-art-files" had
// them at that moment.
func (f *fakeMPV) cover(file string) []any {
	f.mu.Lock()
	defer f.mu.Unlock()
	list, _ := f.covers[file].([]any)
	return list
}

func (f *fakeMPV) queue() ([]string, int) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]string{}, f.playlist...), f.pos
}
