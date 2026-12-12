package httpapi

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"strings"
	"time"
	"unicode/utf8"

	"livingroom.cloud/server/internal/auth"
	"livingroom.cloud/server/internal/music"
	"livingroom.cloud/server/internal/remote"
	"livingroom.cloud/server/internal/share"
	"livingroom.cloud/server/internal/videos"
)

// A link opens one video or song to somebody without an account. An admin
// makes it, under /api/shares. Whoever has it opens it, and everything they
// need is under /s/:
//
//	GET  /s/{token}          the page, which plays it
//	GET  /s/{token}/picture  the poster or cover, for a preview in a message
//	POST /s/api/open         the token, and the password if there is one, for a pass
//	GET  /s/api/stream       with a pass: the video or the song
//	GET  /s/api/repackage    and what else the dashboard's player asks for
//	GET  /s/api/tracks
//	GET  /s/api/subtitles
//	GET  /s/api/picture
//	POST /s/api/ended        it played to its end
//
// The token is in the address of the page and nowhere else, so that it is
// not in the log. The log leaves out the pass.
func (s *Server) shareRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/shares", s.admin(s.listShares))
	mux.HandleFunc("POST /api/shares", s.admin(s.makeShare))
	mux.HandleFunc("POST /api/shares/remove", s.admin(s.removeShare))

	mux.HandleFunc("GET /s/{token}", s.sharePage)
	mux.HandleFunc("GET /s/{token}/picture", s.sharePreview)
	mux.HandleFunc("POST /s/api/open", s.openShare)
	mux.HandleFunc("POST /s/api/ended", s.endShare)
	mux.HandleFunc("GET /s/api/stream", s.shared(sends, map[string]http.HandlerFunc{share.Video: s.streamVideo, share.Song: s.stream}))
	mux.HandleFunc("GET /s/api/repackage", s.shared(sends, map[string]http.HandlerFunc{share.Video: s.repackageVideo}))
	mux.HandleFunc("GET /s/api/tracks", s.shared(tells, map[string]http.HandlerFunc{share.Video: s.videoTracks}))
	mux.HandleFunc("GET /s/api/subtitles", s.shared(tells, map[string]http.HandlerFunc{share.Video: s.videoSubtitles}))
	mux.HandleFunc("GET /s/api/info", s.shared(tells, map[string]http.HandlerFunc{share.Song: s.audioInfo}))
	mux.HandleFunc("GET /s/api/picture", s.shared(tells, map[string]http.HandlerFunc{share.Video: s.sharePicture, share.Song: s.sharePicture}))
}

// visitorsOnly keeps whoever came by a link to what a link needs. The relay
// does too: this is for the day that one of the two has it wrong.
func visitorsOnly(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if remote.Visitor(r) && !forVisitors(r.URL.Path) {
			http.NotFound(w, r)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func forVisitors(p string) bool {
	if path.Clean(p) != p {
		return false
	}
	switch p {
	case "/favicon.ico", "/favicon.svg", "/apple-touch-icon.png":
		return true
	}
	return strings.HasPrefix(p, "/s/") || strings.HasPrefix(p, "/static/")
}

// The owner's side.

// remoteBase is the address links are under, or why there can be none: "off"
// while remote access is, "unlinked" for a device in no account, and
// "offline" when the relay has not said what the address is.
func (s *Server) remoteBase(ctx context.Context) (base, reason string) {
	status := s.Remote.Status(ctx)
	switch {
	case !status.Enabled:
		return "", "off"
	case status.URL == "":
		return "", "offline"
	case !status.Linked:
		return "", "unlinked"
	}
	return strings.TrimRight(status.URL, "/"), ""
}

type shareView struct {
	ID       string `json:"id"`
	URL      string `json:"url,omitempty"`
	Kind     string `json:"kind"`
	Path     string `json:"path"`
	Title    string `json:"title"`
	Subtitle string `json:"subtitle,omitempty"`
	Once     bool   `json:"once,omitempty"`
	Password bool   `json:"password,omitempty"`
	// Ends is in Unix milliseconds, and absent for one that does not end.
	Ends    int64 `json:"ends,omitempty"`
	Started int   `json:"started,omitempty"`
	// Watching is that a link that plays once is being watched, and Missing
	// that there is no such file now.
	Watching bool `json:"watching,omitempty"`
	Missing  bool `json:"missing,omitempty"`
}

func (s *Server) viewShare(link share.Link, about sharedItem, base string) shareView {
	view := shareView{
		ID: link.ID, Kind: link.Kind, Path: link.Path, Title: about.Title, Subtitle: about.Subtitle,
		Once: link.Once, Password: link.Hash != "", Started: link.Started, Watching: link.Claim != nil, Missing: !about.found,
	}
	if base != "" {
		view.URL = base + "/s/" + link.Token
	}
	if !link.Ends.IsZero() {
		view.Ends = link.Ends.UnixMilli()
	}
	return view
}

func (s *Server) listShares(w http.ResponseWriter, r *http.Request) {
	base, reason := s.shareBase(r.Context())
	find := s.finder()
	links := []shareView{}
	for _, link := range s.Shares.List() {
		links = append(links, s.viewShare(link, find(link), base))
	}
	writeJSON(w, http.StatusOK, map[string]any{"links": links, "reason": reason})
}

// shareTrouble is why no link can be made.
var shareTrouble = map[string]string{
	"off":      "Turn on remote access first, so there's a way in for the people you share with",
	"unlinked": "Link this device to your account first, under Remote access",
	"offline":  "livingroom.cloud can't be reached right now. Try again in a moment",
}

// The longest a link can be made to last, in days. Without days it lasts.
const longestShareDays = 366

func (s *Server) makeShare(w http.ResponseWriter, r *http.Request) {
	fail := func(status int, reason, message string) {
		writeJSON(w, status, map[string]string{"error": message, "reason": reason})
	}
	var body struct {
		Kind     string `json:"kind"`
		Path     string `json:"path"`
		Password string `json:"password"`
		Once     bool   `json:"once"`
		Days     int    `json:"days"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<16)).Decode(&body); err != nil {
		fail(http.StatusBadRequest, "", "Could not understand that")
		return
	}
	base, reason := s.shareBase(r.Context())
	if reason != "" {
		fail(http.StatusConflict, reason, shareTrouble[reason])
		return
	}
	if body.Password != "" && (utf8.RuneCountInString(body.Password) < share.ShortestPassword || len(body.Password) > 256) {
		fail(http.StatusBadRequest, "password", fmt.Sprintf("Make the password at least %d characters", share.ShortestPassword))
		return
	}
	if body.Days < 0 || body.Days > longestShareDays {
		fail(http.StatusBadRequest, "", "That is too long for a link")
		return
	}
	// Only what is in the library is shared, never any other file.
	about := s.finder()(share.Link{Kind: body.Kind, Path: body.Path})
	if !about.found {
		fail(http.StatusNotFound, "", "That isn't in the library any more")
		return
	}
	link, err := s.Shares.Make(share.Ask{
		Kind: body.Kind, Path: body.Path, Password: body.Password, Once: body.Once,
		Life: time.Duration(body.Days) * 24 * time.Hour,
	})
	if errors.Is(err, share.ErrFull) {
		fail(http.StatusConflict, "full", "That's a lot of links. Remove some in Settings, under Remote access")
		return
	}
	if err != nil {
		slog.Error("🔗 could not make a link", "err", err)
		fail(http.StatusInternalServerError, "", "The link could not be made")
		return
	}
	slog.Info("🔗 link made", "kind", link.Kind, "path", link.Path, "password", link.Hash != "", "once", link.Once, "days", body.Days, "client", clientIP(r))
	// The relay lets people through once it knows, so it is told before the
	// link is handed over.
	s.tellSharing(r.Context())
	writeJSON(w, http.StatusOK, s.viewShare(link, about, base))
}

func (s *Server) removeShare(w http.ResponseWriter, r *http.Request) {
	var body struct {
		ID string `json:"id"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<12)).Decode(&body); err != nil || !s.Shares.Remove(body.ID) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "That link is already gone"})
		return
	}
	slog.Info("🔗 link removed", "client", clientIP(r))
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) tellSharing(ctx context.Context) {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	if err := s.Remote.TellSharing(ctx); err != nil && ctx.Err() == nil {
		slog.Warn("🔗 could not tell the relay about the shared links", "err", err)
	}
}

func (s *Server) sharesChanged() { go s.tellSharing(s.life) }

// keepShares takes out the links that are over, and makes sure that the
// relay knows whether there are any.
func (s *Server) keepShares(ctx context.Context) {
	ticker := time.NewTicker(time.Minute)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			s.Shares.Sweep()
			s.tellSharing(ctx)
		}
	}
}

// sharedItem is what a link is for, as it is now.
type sharedItem struct {
	Title, Subtitle string
	found           bool
	video           videos.Item
	song            music.Song
}

// finder answers with what links are for. The libraries are read once, for
// as many links as it is asked about.
func (s *Server) finder() func(share.Link) sharedItem {
	var films map[string]videos.Item
	var songs map[string]music.Song
	return func(link share.Link) sharedItem {
		switch link.Kind {
		case share.Video:
			if films == nil && s.Videos != nil {
				films = map[string]videos.Item{}
				for _, item := range s.Videos.Items() {
					films[item.Path] = item
				}
			}
			item, ok := films[link.Path]
			ok = ok && (item.Status == videos.Ready || item.Convert)
			return videoItem(link.Path, item, ok)
		case share.Song:
			if songs == nil && s.Music != nil {
				songs = map[string]music.Song{}
				for _, song := range s.Music.Status().Songs {
					if song.Was != "" {
						songs[song.Was] = song
					}
					songs[song.Path] = song
				}
			}
			song, ok := songs[link.Path]
			if !ok {
				return sharedItem{Title: stem(link.Path)}
			}
			return sharedItem{Title: song.Title, Subtitle: song.Artist, found: true, song: song}
		}
		return sharedItem{}
	}
}

func videoItem(virtual string, item videos.Item, found bool) sharedItem {
	about := sharedItem{Title: item.Title, found: found, video: item}
	if about.Title == "" {
		about.Title = stem(virtual)
	}
	switch {
	case item.Season == videos.Specials:
		about.Subtitle = "Special"
		if item.EpisodeTitle != "" {
			about.Subtitle += " · " + item.EpisodeTitle
		}
	case item.Season > 0 && item.Episode > 0:
		about.Subtitle = fmt.Sprintf("S%d E%d", item.Season, item.Episode)
		if item.EpisodeTitle != "" {
			about.Subtitle += " · " + item.EpisodeTitle
		}
	case item.Year > 0:
		about.Subtitle = fmt.Sprint(item.Year)
	}
	return about
}

func stem(name string) string {
	base := path.Base(name)
	return strings.TrimSuffix(base, path.Ext(base))
}

// The visitor's side.

// sharePage is the page that plays what a link is for. It says what that is
// in its head, for the preview a message shows: but not when the link has a
// password, or does not open anything.
func (s *Server) sharePage(w http.ResponseWriter, r *http.Request) {
	body, err := os.ReadFile(filepath.Join(s.Dashboard, "share.html"))
	if err != nil {
		http.NotFound(w, r)
		return
	}
	title, tags := "Living Room Cloud", ""
	token := r.PathValue("token")
	if s.Shares.Locked(token) {
		// The password is asked for before anything else is seen.
		body = bytes.Replace(body, []byte("<html "), []byte("<html data-locked "), 1)
	}
	if link, ok := s.Shares.Peek(token); ok {
		if about := s.finder()(link); about.found {
			title = about.Title
			full := title
			if about.Subtitle != "" {
				full += " · " + about.Subtitle
			}
			meta := func(name, value string) {
				tags += fmt.Sprintf("<meta property=\"%s\" content=\"%s\" />\n    ", name, html.EscapeString(value))
			}
			here := pageAddress(r)
			meta("og:title", full)
			meta("og:site_name", "Living Room Cloud")
			meta("og:type", map[string]string{share.Video: "video.other", share.Song: "music.song"}[link.Kind])
			meta("og:url", here)
			if _, ok := s.pictureOf(about); ok {
				meta("og:image", here+"/picture")
			}
		}
	}
	page := strings.Replace(string(body), "<title>Living Room Cloud</title>", "<title>"+html.EscapeString(title)+"</title>\n    "+tags, 1)
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Referrer-Policy", "no-referrer")
	w.Header().Set("X-Robots-Tag", "noindex, nofollow")
	_, _ = io.WriteString(w, page)
}

// pageAddress is the address a page was opened at.
func pageAddress(r *http.Request) string {
	scheme := "http"
	if remote.Via(r) && r.Header.Get("X-Forwarded-Proto") == "https" {
		scheme = "https"
	}
	return scheme + "://" + r.Host + r.URL.Path
}

func (s *Server) sharePreview(w http.ResponseWriter, r *http.Request) {
	link, ok := s.Shares.Peek(r.PathValue("token"))
	if !ok {
		http.NotFound(w, r)
		return
	}
	s.sendPicture(w, r, s.finder()(link))
}

// pictureOf is the file with the poster or the cover.
func (s *Server) pictureOf(about sharedItem) (string, bool) {
	if !about.found {
		return "", false
	}
	if about.song.Path != "" {
		file, err := s.Music.Cover(about.song.Cover)
		return file, err == nil
	}
	for _, poster := range []string{about.video.Poster, about.video.SeasonPoster, about.video.ShowPoster} {
		if poster == "" {
			continue
		}
		if file, err := s.Videos.Poster(poster); err == nil {
			return file, true
		}
	}
	return "", false
}

func (s *Server) sendPicture(w http.ResponseWriter, r *http.Request, about sharedItem) {
	file, ok := s.pictureOf(about)
	if !ok {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Cache-Control", "private, max-age=3600")
	http.ServeFile(w, r, file)
}

// openShare takes a token, with the password if there is one, and answers
// with a pass and with what the link is for. The errors are words for the
// page, which has its own for people.
func (s *Server) openShare(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Token    string `json:"token"`
		Password string `json:"password"`
		Pass     string `json:"pass"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<12)).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "unreadable"})
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	pass, link, err := s.Shares.Enter(body.Token, body.Password, body.Pass, clientIP(r))
	var locked *auth.LockedError
	switch {
	case errors.As(err, &locked):
		slog.Warn("🔗 link locked", "client", clientIP(r), "wait_seconds", waitSeconds(locked))
		writeJSON(w, http.StatusTooManyRequests, map[string]any{"error": "locked", "wait": waitSeconds(locked)})
		return
	case errors.Is(err, share.ErrPassword):
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "password"})
		return
	case errors.Is(err, auth.ErrInvalid):
		slog.Warn("🔗 link password wrong", "client", clientIP(r))
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "wrong"})
		return
	case err != nil:
		writeJSON(w, http.StatusGone, map[string]string{"error": "gone"})
		return
	}
	about := s.finder()(link)
	if !about.found {
		// It may be on a drive that is not plugged in. The link stays.
		slog.Warn("🔗 what a link is for is not there", "kind", link.Kind, "path", link.Path)
		writeJSON(w, http.StatusGone, map[string]string{"error": "gone"})
		return
	}
	_, pictured := s.pictureOf(about)
	out := map[string]any{"pass": pass, "kind": link.Kind, "title": about.Title, "subtitle": about.Subtitle, "once": link.Once, "picture": pictured}
	if link.Kind == share.Video {
		out["video"] = map[string]any{"name": path.Base(link.Path), "size": about.video.Size, "convert": about.video.Convert}
	} else {
		out["song"] = map[string]any{"album": about.song.Album, "size": about.song.Size, "duration": float64(about.song.DurationMs) / 1000}
	}
	slog.Info("🔗 link opened", "kind", link.Kind, "path", link.Path, "client", clientIP(r))
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) endShare(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Pass string `json:"pass"`
	}
	_ = json.NewDecoder(io.LimitReader(r.Body, 1<<12)).Decode(&body)
	s.Shares.Ended(body.Pass)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

// Whether a request is for the video or the song itself, which a link that
// plays once is used by, or for something about it.
const (
	sends = true
	tells = false
)

// shared has a visitor's request answered as the dashboard's is, for what
// their link is for. What that is comes from the link: a path in the address
// is dropped, and so is everything else that the player does not send.
func (s *Server) shared(sending bool, handlers map[string]http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		asked := r.URL.Query()
		ctx, link, err := r.Context(), share.Link{}, error(nil)
		if sending {
			var done func()
			ctx, link, done, err = s.Shares.Visit(ctx, asked.Get("pass"))
			if err == nil {
				defer done()
				// A film that is being sent waits on the browser. When the
				// link is removed, it is not waited for.
				control := http.NewResponseController(w)
				release := context.AfterFunc(ctx, func() { _ = control.SetWriteDeadline(time.Now()) })
				defer release()
			}
		} else {
			link, err = s.Shares.Look(asked.Get("pass"))
		}
		switch {
		case errors.Is(err, share.ErrBusy):
			writeJSON(w, http.StatusTooManyRequests, map[string]string{"error": "busy"})
			return
		case err != nil:
			writeJSON(w, http.StatusGone, map[string]string{"error": "gone"})
			return
		}
		next := handlers[link.Kind]
		if next == nil {
			http.NotFound(w, r)
			return
		}
		where := link.Path
		if link.Kind == share.Song {
			if now := s.Music.Where(where); now != "" {
				where = now
			}
		}
		query := url.Values{"path": {where}}
		for _, name := range []string{"t", "audio", "index", "original", "v"} {
			if value := asked.Get(name); value != "" {
				query.Set(name, value)
			}
		}
		passed := r.Clone(ctx)
		passed.URL.RawQuery = query.Encode()
		next(w, passed)
	}
}

// sharePicture is a handler for shared.
func (s *Server) sharePicture(w http.ResponseWriter, r *http.Request) {
	virtual := r.URL.Query().Get("path")
	find := s.finder()
	about := find(share.Link{Kind: share.Video, Path: virtual})
	if !about.found {
		about = find(share.Link{Kind: share.Song, Path: virtual})
	}
	s.sendPicture(w, r, about)
}
