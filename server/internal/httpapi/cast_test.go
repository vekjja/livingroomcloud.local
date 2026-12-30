package httpapi

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"testing"
	"time"

	"livingroom.cloud/server/internal/cast"
	"livingroom.cloud/server/internal/videos"
)

// aRenderer is a DLNA device that takes what it is sent and says it plays.
type aRenderer struct {
	mu    sync.Mutex
	uri   string
	state string
}

func newRenderer(t *testing.T) (*aRenderer, cast.Device) {
	t.Helper()
	r := &aRenderer{state: "NO_MEDIA_PRESENT"}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		raw, _ := io.ReadAll(req.Body)
		action := strings.Trim(req.Header.Get("SOAPACTION"), `"`)
		action = action[strings.Index(action, "#")+1:]
		r.mu.Lock()
		defer r.mu.Unlock()
		reply := ""
		switch action {
		case "SetAVTransportURI":
			if found := regexp.MustCompile(`<CurrentURI>([^<]*)</CurrentURI>`).FindSubmatch(raw); found != nil {
				r.uri = strings.ReplaceAll(string(found[1]), "&amp;", "&")
			}
		case "Play":
			r.state = "PLAYING"
		case "Stop":
			r.state = "STOPPED"
		case "GetTransportInfo":
			reply = "<CurrentTransportState>" + r.state + "</CurrentTransportState>"
		case "GetPositionInfo":
			reply = "<TrackDuration>0:03:00</TrackDuration><RelTime>0:00:05</RelTime>"
		}
		fmt.Fprintf(w, `<s:Envelope><s:Body><u:%sResponse>%s</u:%sResponse></s:Body></s:Envelope>`, action, reply, action)
	}))
	t.Cleanup(server.Close)
	return r, cast.Renderer("dlna-test", "Den TV", server.URL+"/avt", "")
}

func (r *aRenderer) fetches() string {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.uri
}

func TestASongIsCastAndSteeredAsTheTVIs(t *testing.T) {
	s, base := testServer(t)
	at, _ := url.Parse(base)
	s.Addr = at.Host
	music := s.Files.Libraries[0].Path
	if err := os.WriteFile(filepath.Join(music, "song.mp3"), []byte("the song itself"), 0o644); err != nil {
		t.Fatal(err)
	}
	renderer, device := newRenderer(t)
	s.Cast.Remember(device)

	var found struct {
		Devices []struct {
			ID   string `json:"id"`
			Name string `json:"name"`
			Kind string `json:"kind"`
		} `json:"devices"`
	}
	getJSON(t, base+"/api/cast/devices", &found)
	if len(found.Devices) != 1 || found.Devices[0].ID != "dlna-test" || found.Devices[0].Name != "Den TV" || found.Devices[0].Kind != "dlna" {
		t.Fatalf("devices = %+v", found)
	}

	res, body := send(t, http.MethodPost, base+"/api/tv/play", "", `{"kind":"music","paths":["/Music/gone.mp3"],"device":"dlna-test"}`)
	if res.StatusCode != http.StatusConflict || !strings.Contains(fmt.Sprint(body["error"]), "not in the library") {
		t.Fatalf("a song that is gone = %d %v", res.StatusCode, body)
	}
	res, body = send(t, http.MethodPost, base+"/api/tv/play", "", `{"kind":"music","paths":["/Music/song.mp3"],"device":"dlna-nobody"}`)
	if res.StatusCode != http.StatusConflict {
		t.Fatalf("a device nobody found = %d %v", res.StatusCode, body)
	}

	res, body = send(t, http.MethodPost, base+"/api/tv/play", "", `{"kind":"music","paths":["/Music/song.mp3"],"device":"dlna-test"}`)
	if res.StatusCode != http.StatusOK {
		t.Fatalf("play = %d %v", res.StatusCode, body)
	}
	on, _ := body["device"].(map[string]any)
	if body["available"] != true || body["screen"] != false || body["kind"] != "music" || body["path"] != "/Music/song.mp3" || on["name"] != "Den TV" {
		t.Fatalf("status = %v", body)
	}
	deadline := time.Now().Add(5 * time.Second)
	for renderer.fetches() == "" && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	address := renderer.fetches()
	if !strings.HasPrefix(address, base+"/cast/") || !strings.HasSuffix(address, "/0/song.mp3") {
		t.Fatalf("the device was sent %q", address)
	}

	// The device fetches the song without signing in, with the headers a
	// DLNA device looks for, and can ask for a part of it.
	fetched, err := http.Get(address)
	if err != nil {
		t.Fatal(err)
	}
	song, _ := io.ReadAll(fetched.Body)
	fetched.Body.Close()
	if fetched.StatusCode != http.StatusOK || string(song) != "the song itself" || fetched.Header.Get("Content-Type") != "audio/mpeg" ||
		fetched.Header.Get("contentFeatures.dlna.org") == "" || fetched.Header.Get("Accept-Ranges") != "bytes" {
		t.Fatalf("fetch = %d %q %v", fetched.StatusCode, song, fetched.Header)
	}
	key := strings.Split(strings.TrimPrefix(address, base+"/cast/"), "/")[0]
	for _, other := range []string{"/cast/" + strings.Repeat("0", len(key)) + "/0/song.mp3", "/cast/" + key + "/1/song.mp3", "/cast/" + key + "/x/song.mp3", "/cast/" + key + "/0/art.jpg"} {
		if res := getJSON(t, base+other, nil); res.StatusCode != http.StatusNotFound {
			t.Fatalf("%s = %d", other, res.StatusCode)
		}
	}

	// What is picked next goes where the music is, without naming it.
	if err := os.WriteFile(filepath.Join(music, "next.mp3"), []byte("another"), 0o644); err != nil {
		t.Fatal(err)
	}
	res, body = send(t, http.MethodPost, base+"/api/tv/play", "", `{"kind":"music","paths":["/Music/next.mp3"]}`)
	on, _ = body["device"].(map[string]any)
	if res.StatusCode != http.StatusOK || body["path"] != "/Music/next.mp3" || on["name"] != "Den TV" {
		t.Fatalf("the next pick = %d %v", res.StatusCode, body)
	}

	// The buttons are the TV's, and stop gives the device back.
	res, body = send(t, http.MethodPost, base+"/api/tv/control", "", `{"action":"pause"}`)
	if res.StatusCode != http.StatusOK || body["paused"] != true {
		t.Fatalf("pause = %d %v", res.StatusCode, body)
	}
	res, body = send(t, http.MethodPost, base+"/api/tv/control", "", `{"action":"stop"}`)
	if res.StatusCode != http.StatusOK || body["device"] != nil || body["available"] != false || s.Cast.Live() {
		t.Fatalf("stop = %d %v", res.StatusCode, body)
	}
	if res := getJSON(t, address, nil); res.StatusCode != http.StatusNotFound {
		t.Fatalf("the address still opens the song after the stop: %d", res.StatusCode)
	}
}

func TestAVideoListedWithoutItsLengthIsMeasuredForACast(t *testing.T) {
	if _, err := exec.LookPath("ffmpeg"); err != nil {
		t.Skip("needs ffmpeg")
	}
	// A film in one of the owner's own folders, with Dolby sound: the
	// library lists it as it is, and a Chromecast gets it repackaged.
	folder := t.TempDir()
	film := filepath.Join(folder, "A Film (2020).mkv")
	out, err := exec.Command("ffmpeg", "-v", "error", "-y",
		"-f", "lavfi", "-i", "testsrc2=size=320x180:rate=24:duration=6",
		"-f", "lavfi", "-i", "sine=frequency=440:duration=6",
		"-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-g", "24",
		"-c:a", "eac3", "-ac", "6", film).CombinedOutput()
	if err != nil {
		t.Skipf("this ffmpeg cannot make the sample: %v %s", err, out)
	}
	old := time.Now().Add(-time.Hour)
	_ = os.Chtimes(film, old, old)
	lib := videos.New(t.TempDir(), "/Videos", filepath.Join(t.TempDir(), "converted"))
	lib.Shelf, lib.Art = t.TempDir(), t.TempDir()
	lib.InPlace, lib.OnDemand = true, true
	lib.Settle = 0
	lib.Drives = func() videos.Places { return videos.Places{Folders: []string{folder}} }
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		defer close(done)
		lib.Run(ctx)
	}()
	t.Cleanup(func() {
		cancel()
		<-done
	})
	s := &Server{Videos: lib}
	var media cast.Media
	deadline := time.Now().Add(10 * time.Second)
	for {
		items := lib.Items()
		if len(items) == 1 {
			if media, _, err = s.castPlan(ctx, cast.KindVideo, items[0].Path, cast.Chromecast, true); err == nil {
				t.Logf("listed with a length of %v", items[0].Duration)
				break
			}
		}
		if time.Now().After(deadline) {
			t.Fatalf("the film was not ready to cast: %+v, %v", items, err)
		}
		time.Sleep(20 * time.Millisecond)
	}
	if !media.Stream || media.Type != "video/mp4" || media.Duration < 5 || media.Duration > 7 {
		t.Fatalf("media = %+v, want a stream that is 6 seconds long", media)
	}
}

func TestCastingNeedsSigningIn(t *testing.T) {
	s, base := testServer(t)
	if err := s.Config.Merge(map[string]any{"auth": map[string]any{"enabled": true, "password": "the-admin-word"}}); err != nil {
		t.Fatal(err)
	}
	if res := getJSON(t, base+"/api/cast/devices", nil); res.StatusCode != http.StatusUnauthorized {
		t.Fatalf("the devices without signing in = %d", res.StatusCode)
	}
	res, _ := send(t, http.MethodPost, base+"/api/tv/play", "", `{"kind":"music","paths":["/Music/song.mp3"],"device":"dlna-test"}`)
	if res.StatusCode != http.StatusUnauthorized {
		t.Fatalf("casting without signing in = %d", res.StatusCode)
	}
}
