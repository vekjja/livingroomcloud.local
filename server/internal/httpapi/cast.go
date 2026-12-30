package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"mime"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"livingroom.cloud/server/internal/cast"
	"livingroom.cloud/server/internal/remote"
	"livingroom.cloud/server/internal/share"
	"livingroom.cloud/server/internal/tv"
	"livingroom.cloud/server/internal/videos"
)

// Casting plays on the devices of the home network: a Chromecast, or a TV or
// speaker that speaks DLNA. The dashboard steers one as it steers the screen
// plugged into this device, with the same requests under /api/tv. A play
// request that names a device goes there, and whatever plays on a device is
// what /api/tv reports and its buttons steer.
//
//	GET /api/cast/devices          what was found on the network
//	GET /cast/{key}/{index}/{name}  what a device fetches to play
//
// A cast device cannot sign in. What it fetches is under a key that is made
// for one sitting and ends with it, and is only answered at home.

// newCast prepares the look around the network and the remote for what is
// found there.
func (s *Server) newCast() *cast.Hub {
	hub := cast.New()
	hub.Port = s.port
	hub.Resolve = func(kind, path, device string) (cast.Media, error) {
		media, _, err := s.castPlan(context.Background(), kind, path, device, true)
		return media, err
	}
	hub.Progress = s.tvProgress
	hub.Heard = func(path string) {
		if err := s.Music.NotePlayed(path); err != nil {
			slog.Debug("📡 could not record the song the device played", "path", path, "err", err)
		}
	}
	return hub
}

// port is the port this server answers on.
func (s *Server) port() int {
	_, port, err := net.SplitHostPort(s.Addr)
	if err != nil {
		return 0
	}
	n, _ := strconv.Atoi(port)
	return n
}

func (s *Server) castDevices(w http.ResponseWriter, r *http.Request) {
	devices, scanning := s.Cast.Devices()
	writePolledJSON(w, r, map[string]any{"devices": devices, "scanning": scanning})
}

// castPlan is what a kind of device is given for a path, and how it is
// sent. A DLNA device gets a video as it arrived, as the TV does: it plays
// about everything. A Chromecast plays what a browser plays, so it gets the
// MP4, or the video repackaged as it is sent.
//
// With `measured`, a video the library lists without its length is looked at
// for it. The remote needs the length: a device does not know how long a
// video is that it is sent as it is made, and says how much of it has come.
func (s *Server) castPlan(ctx context.Context, kind, path, device string, measured bool) (cast.Media, http.HandlerFunc, error) {
	path = strings.TrimSpace(path)
	as := func(next http.HandlerFunc, query url.Values, keep ...string) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			asked := r.URL.Query()
			passed := r.Clone(r.Context())
			sent := url.Values{}
			for name, values := range query {
				sent[name] = values
			}
			for _, name := range keep {
				if value := asked.Get(name); value != "" {
					sent.Set(name, value)
				}
			}
			passed.URL.RawQuery = sent.Encode()
			next(w, passed)
		}
	}
	switch kind {
	case cast.KindVideo:
		if s.Videos == nil {
			break
		}
		about := s.finder()(share.Link{Kind: share.Video, Path: path})
		if !about.found {
			return cast.Media{}, nil, cast.Problem("That video is not in the library any more")
		}
		media := cast.Media{Title: about.Title, Subtitle: about.Subtitle, Duration: about.video.Duration}
		_, media.Art = s.pictureOf(about)
		// A video in one of the owner's own folders is listed as it is,
		// without its length.
		if measured && media.Duration <= 0 {
			if tracks, err := s.Videos.Tracks(ctx, path); err == nil {
				media.Duration = tracks.Duration
			}
		}
		if device == cast.DLNA {
			full, err := s.Videos.TVSource(path)
			if err != nil || !tv.Plays(tv.KindVideo, full) {
				return media, nil, cast.Problem("That video is not ready to play yet")
			}
			media.Type, media.Name = videoType(full), "video"+strings.ToLower(filepath.Ext(full))
			return media, as(s.streamVideo, url.Values{"path": {path}, "original": {"1"}}), nil
		}
		full, err := s.Videos.Playable(ctx, path, 0)
		switch {
		case err == nil:
			media.Type, media.Name = videoType(full), "video"+strings.ToLower(filepath.Ext(full))
			return media, as(s.streamVideo, url.Values{"path": {path}}), nil
		case errors.Is(err, videos.ErrNeedsConvert) && s.Videos.CanRepackage(ctx, path):
			media.Type, media.Name, media.Stream = "video/mp4", "video.mp4", true
			return media, as(s.repackageVideo, url.Values{"path": {path}, "zero": {"1"}}, "t"), nil
		case errors.Is(err, videos.ErrNeedsConvert):
			return media, nil, cast.Problem("A Chromecast cannot play this one as it is. Convert it first, and it will")
		}
		return media, nil, cast.Problem("That video is not ready to play yet")
	case cast.KindMusic:
		about := s.finder()(share.Link{Kind: share.Song, Path: path})
		where := path
		if now := s.Music.Where(where); now != "" {
			where = now
		}
		full, err := s.resolve(where)
		if err == nil {
			var info os.FileInfo
			if info, err = os.Stat(full); err == nil && !info.Mode().IsRegular() {
				err = os.ErrNotExist
			}
		}
		if err != nil || !tv.Plays(tv.KindMusic, full) {
			return cast.Media{}, nil, cast.Problem("That song is not in the library any more")
		}
		ext := strings.ToLower(filepath.Ext(full))
		media := cast.Media{Title: about.Title, Subtitle: about.Subtitle, Duration: float64(about.song.DurationMs) / 1000, Name: "song" + ext}
		_, media.Art = s.pictureOf(about)
		if media.Type, _, _ = mime.ParseMediaType(mime.TypeByExtension(ext)); media.Type == "" {
			media.Type = "audio/mpeg"
		}
		return media, as(s.stream, url.Values{"path": {where}}), nil
	}
	return cast.Media{}, nil, cast.Problem("Only videos and music can be cast")
}

// castFetch answers a device that fetches what it was told to play, or the
// picture that goes with it.
func (s *Server) castFetch(w http.ResponseWriter, r *http.Request) {
	// The devices are at home. Nobody outside has any use for this.
	if remote.Via(r) {
		http.NotFound(w, r)
		return
	}
	index, err := strconv.Atoi(r.PathValue("index"))
	if err != nil {
		http.NotFound(w, r)
		return
	}
	item, ok := s.Cast.Item(r.PathValue("key"), index)
	if !ok {
		http.NotFound(w, r)
		return
	}
	if r.PathValue("name") == "art.jpg" {
		kind := share.Video
		if item.Kind == cast.KindMusic {
			kind = share.Song
		}
		s.sendPicture(w, r, s.finder()(share.Link{Kind: kind, Path: item.Path}))
		return
	}
	_, send, err := s.castPlan(r.Context(), item.Kind, item.Path, item.Device, false)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	if item.Device == cast.DLNA {
		w.Header().Set("transferMode.dlna.org", "Streaming")
		w.Header().Set("contentFeatures.dlna.org", cast.ContentFeatures)
	}
	send(w, r)
}

// screenStatus is what plays where: on the screen plugged into the device,
// or on a device of the network. The dashboard has one remote for both.
type screenStatus struct {
	tv.Status
	// Screen says the TV plugged into the device is there, whatever plays
	// where. Available is also true while something is cast.
	Screen bool `json:"screen"`
	// Device is the device of the network that plays, while one does.
	Device *cast.Device `json:"device,omitempty"`
	// ErrorOn is the name of the device the Error is about, when it is not
	// the TV.
	ErrorOn string `json:"errorOn,omitempty"`
}

func (s *Server) screen(ctx context.Context) screenStatus {
	out := screenStatus{Status: s.TV.Status(ctx)}
	out.Screen = out.Available
	now, live := s.Cast.Status()
	if !live {
		if problem, on := s.Cast.Problem(); problem != "" && out.Error == "" {
			out.Error, out.ErrorOn = problem, on
		}
		return out
	}
	device := now.Device
	out.Device = &device
	out.Available = true
	out.Kind, out.Path = now.Kind, now.Path
	out.Index, out.Count = now.Index, now.Count
	out.Loading, out.Paused = now.Loading, now.Paused
	out.Position, out.Duration = now.Position, now.Duration
	out.Volume, out.Muted = now.Volume, now.Muted
	out.Speed = 1
	out.Shuffle, out.Repeat = now.Shuffle, now.Repeat
	// The sound and the subtitles of a film are picked on the device.
	out.Audio, out.Subtitle = 0, 0
	out.Audios, out.Subtitles = []tv.Track{}, []tv.Track{}
	out.Error = ""
	return out
}

// castPlay has a device of the network play what was asked for. What the TV
// plays makes way: one thing plays at a time.
func (s *Server) castPlay(ctx context.Context, device string, req tv.PlayRequest) error {
	if now := s.TV.Status(ctx); now.Available && now.Kind != "" {
		if err := s.TV.Stop(ctx); err != nil {
			slog.Debug("📡 the TV did not stop for a cast", "err", err)
		}
	}
	return s.Cast.Play(ctx, device, cast.Request{
		Kind:     req.Kind,
		Paths:    req.Paths,
		Index:    req.Index,
		Position: req.Position,
		Shuffle:  req.Shuffle,
		Repeat:   req.Repeat,
	})
}

// readJSON reads a small request.
func readJSON(r *http.Request, limit int64, into any) error {
	return json.NewDecoder(io.LimitReader(r.Body, limit)).Decode(into)
}
