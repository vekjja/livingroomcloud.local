package torrents

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestSearchAndAdd(t *testing.T) {
	dir := t.TempDir()
	var added string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.URL.Path == "/api/v2/auth/login":
			http.SetCookie(w, &http.Cookie{Name: "SID", Value: "1"})
			_, _ = io.WriteString(w, "Ok.")
		case r.URL.Path == "/api/v2/search/plugins":
			_, _ = io.WriteString(w, `[{"name":"torrentscsv","enabled":true}]`)
		case r.URL.Path == "/api/v2/search/installPlugin" || r.URL.Path == "/api/v2/search/enablePlugin":
			_, _ = io.WriteString(w, "Ok.")
		case r.URL.Path == "/api/v2/search/start":
			_, _ = io.WriteString(w, `{"id":7}`)
		case r.URL.Path == "/api/v2/search/results":
			_, _ = io.WriteString(w, `{"status":"Running","results":[{"fileName":"Courage","fileUrl":"magnet:?xt=urn:btih:def","fileSize":10,"nbSeeders":4,"nbLeechers":1,"siteUrl":"https://example.test"},{"fileName":"Already","fileUrl":"magnet:?xt=urn:btih:abc","fileSize":8,"nbSeeders":1,"nbLeechers":0,"siteUrl":"https://example.test"}]}`)
		case r.URL.Path == "/api/v2/app/setPreferences":
			_, _ = io.WriteString(w, "Ok.")
		case r.URL.Path == "/api/v2/torrents/add":
			_ = r.ParseForm()
			added = r.PostForm.Get("savepath")
			if !strings.HasPrefix(r.PostForm.Get("urls"), "magnet:") {
				t.Errorf("urls = %q", r.PostForm.Get("urls"))
			}
			_, _ = io.WriteString(w, "Ok.")
		case r.URL.Path == "/api/v2/torrents/info":
			_, _ = io.WriteString(w, `[{"hash":"abc","name":"Courage","progress":0.4,"state":"downloading","size":10,"dlspeed":5,"eta":90,"save_path":"`+filepath.ToSlash(dir)+`"}]`)
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	c := New(srv.URL, "admin", "secret")
	found, err := c.StartSearch(context.Background(), "courage")
	if err != nil {
		t.Fatal(err)
	}
	if found.ID != 7 || found.Status != "Running" || len(found.Results) != 1 || found.Results[0].Seeders != 4 {
		t.Fatalf("search = %+v", found)
	}
	if err := c.Add(context.Background(), found.Results[0].URL, dir); err != nil {
		t.Fatal(err)
	}
	if added != dir {
		t.Fatalf("save path = %q", added)
	}
	items, err := c.Downloads(context.Background(), dir)
	if err != nil || len(items) != 1 || items[0].Name != "Courage" || items[0].Progress != 0.4 || items[0].Speed != 5 || items[0].ETA != 90 {
		t.Fatalf("downloads = %+v %v", items, err)
	}
	if err := c.Add(context.Background(), "file:///etc/passwd", dir); err == nil {
		t.Fatal("file url was accepted")
	}
}

func TestInstallsWebSearchPlugins(t *testing.T) {
	var sources string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/v2/auth/login":
			http.SetCookie(w, &http.Cookie{Name: "SID", Value: "1"})
			_, _ = io.WriteString(w, "Ok.")
		case "/api/v2/search/plugins":
			_, _ = io.WriteString(w, `[]`)
		case "/api/v2/search/installPlugin":
			_ = r.ParseForm()
			sources = r.PostForm.Get("sources")
			_, _ = io.WriteString(w, "Ok.")
		case "/api/v2/search/enablePlugin":
			_, _ = io.WriteString(w, "Ok.")
		case "/api/v2/search/start":
			_, _ = io.WriteString(w, `{"id":3}`)
		case "/api/v2/search/results":
			_, _ = io.WriteString(w, `{"status":"Running","results":[{"fileName":"Show","fileUrl":"magnet:?xt=urn:btih:abc","fileSize":10,"nbSeeders":2,"nbLeechers":0,"siteUrl":"https://torrents-csv.com"}]}`)
		case "/api/v2/torrents/info":
			_, _ = io.WriteString(w, `[]`)
		case "/api/v2/app/setPreferences":
			_, _ = io.WriteString(w, "Ok.")
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	found, err := New(srv.URL, "admin", "secret").StartSearch(context.Background(), "show")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(sources, "torrentscsv.py") || !strings.Contains(sources, searchPluginBase) {
		t.Fatalf("sources = %q", sources)
	}
	if found.ID != 3 || len(found.Results) != 1 || found.Results[0].URL == "" {
		t.Fatalf("search = %+v", found)
	}
}

func TestSearchRunsEachIndexOnItsOwn(t *testing.T) {
	var mu sync.Mutex
	var started []string
	nextID := 0
	pluginOf := map[int]string{}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/v2/auth/login":
			http.SetCookie(w, &http.Cookie{Name: "SID", Value: "1"})
			_, _ = io.WriteString(w, "Ok.")
		case "/api/v2/search/plugins":
			_, _ = io.WriteString(w, `[
				{"name":"torrentscsv","enabled":true},
				{"name":"limetorrents","enabled":false},
				{"name":"piratebay","enabled":true}
			]`)
		case "/api/v2/search/installPlugin", "/api/v2/search/enablePlugin":
			_, _ = io.WriteString(w, "Ok.")
		case "/api/v2/search/start":
			_ = r.ParseForm()
			plugin := r.PostForm.Get("plugins")
			mu.Lock()
			nextID++
			id := nextID
			started = append(started, plugin)
			pluginOf[id] = plugin
			mu.Unlock()
			fmt.Fprintf(w, `{"id":%d}`, id)
		case "/api/v2/search/results":
			id, _ := strconv.Atoi(r.URL.Query().Get("id"))
			mu.Lock()
			plugin := pluginOf[id]
			mu.Unlock()
			switch plugin {
			case "torrentscsv":
				_, _ = io.WriteString(w, `{"status":"Stopped","results":[{"fileName":"From CSV","fileUrl":"magnet:?xt=urn:btih:csv","fileSize":10,"nbSeeders":2,"nbLeechers":0,"siteUrl":"https://torrents-csv.com"}]}`)
			case "limetorrents":
				_, _ = io.WriteString(w, `{"status":"Stopped","results":[{"fileName":"From Lime","fileUrl":"magnet:?xt=urn:btih:lime","fileSize":10,"nbSeeders":9,"nbLeechers":0,"siteUrl":"https://www.limetorrents.lol"}]}`)
			default:
				_, _ = io.WriteString(w, `{"status":"Running","results":[]}`)
			}
		case "/api/v2/torrents/info":
			_, _ = io.WriteString(w, `[]`)
		case "/api/v2/app/setPreferences":
			_, _ = io.WriteString(w, "Ok.")
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	found, err := New(srv.URL, "admin", "secret").StartSearch(context.Background(), "show")
	if err != nil {
		t.Fatal(err)
	}
	for _, plugin := range started {
		if strings.Contains(plugin, "|") || plugin == "all" || plugin == "" {
			t.Fatalf("plugins = %q", plugin)
		}
	}
	joined := strings.Join(started, ",")
	if !strings.Contains(joined, "torrentscsv") || !strings.Contains(joined, "limetorrents") || !strings.Contains(joined, "piratebay") {
		t.Fatalf("started = %v", started)
	}
	names := map[string]bool{}
	for _, hit := range found.Results {
		names[hit.Name] = true
	}
	if !names["From CSV"] || !names["From Lime"] {
		t.Fatalf("search = %+v", found)
	}
}

func TestQueueRemovesFinishedAndKeepsOrder(t *testing.T) {
	dir := t.TempDir()
	var deleted []string
	var deleteFiles string
	var moved string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/v2/auth/login":
			http.SetCookie(w, &http.Cookie{Name: "SID", Value: "1"})
			_, _ = io.WriteString(w, "Ok.")
		case "/api/v2/app/setPreferences":
			_ = r.ParseForm()
			prefs := r.PostForm.Get("json")
			if !strings.Contains(prefs, `"max_active_downloads":1`) || !strings.Contains(prefs, `"max_ratio_enabled":false`) || !strings.Contains(prefs, `"incomplete_files_ext":false`) {
				t.Errorf("queue = %s", prefs)
			}
			_, _ = io.WriteString(w, "Ok.")
		case "/api/v2/torrents/delete":
			_ = r.ParseForm()
			deleted = strings.Split(r.PostForm.Get("hashes"), "|")
			deleteFiles = r.PostForm.Get("deleteFiles")
			_, _ = io.WriteString(w, "Ok.")
		case "/api/v2/torrents/topPrio":
			_ = r.ParseForm()
			moved = r.PostForm.Get("hashes")
			_, _ = io.WriteString(w, "Ok.")
		case "/api/v2/torrents/stop", "/api/v2/torrents/start", "/api/v2/torrents/addTags", "/api/v2/torrents/removeTags":
			_, _ = io.WriteString(w, "Ok.")
		case "/api/v2/torrents/info":
			_, _ = io.WriteString(w, `[
				{"hash":"done","name":"Finished","progress":1,"state":"uploading","priority":0,"save_path":"`+filepath.ToSlash(dir)+`"},
				{"hash":"later","name":"Later","progress":0,"state":"queuedDL","priority":2,"save_path":"`+filepath.ToSlash(dir)+`"},
				{"hash":"now","name":"Now","progress":0.2,"state":"downloading","priority":1,"save_path":"`+filepath.ToSlash(dir)+`"}
			]`)
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	c := New(srv.URL, "admin", "secret")
	items, err := c.Downloads(context.Background(), dir)
	if err != nil {
		t.Fatal(err)
	}
	if len(deleted) != 1 || deleted[0] != "done" || deleteFiles != "false" {
		t.Fatalf("deleted = %v files=%q", deleted, deleteFiles)
	}
	if len(items) != 2 || items[0].Name != "Now" || !items[0].Active || items[1].Name != "Later" || items[1].Active {
		t.Fatalf("queue = %+v", items)
	}
	if err := c.Prioritize(context.Background(), "later", "up"); err != nil {
		t.Fatal(err)
	}
	if moved != "later" {
		t.Fatalf("moved = %q", moved)
	}
}

func TestFinishedTorrentDropsTheIncompleteSuffix(t *testing.T) {
	dir := t.TempDir()
	folder := filepath.Join(dir, "Show")
	if err := os.Mkdir(folder, 0o755); err != nil {
		t.Fatal(err)
	}
	src := filepath.Join(folder, "Episode.mkv.!qB")
	dst := filepath.Join(folder, "Episode.mkv")
	if err := os.WriteFile(src, []byte("video"), 0o644); err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/v2/auth/login":
			http.SetCookie(w, &http.Cookie{Name: "SID", Value: "1"})
			_, _ = io.WriteString(w, "Ok.")
		case "/api/v2/app/setPreferences":
			_, _ = io.WriteString(w, "Ok.")
		case "/api/v2/torrents/info":
			_, _ = io.WriteString(w, `[{"hash":"done","name":"Show","progress":1,"state":"uploading","save_path":"`+filepath.ToSlash(dir)+`"}]`)
		case "/api/v2/torrents/files":
			_, _ = io.WriteString(w, `[{"name":"Show/Episode.mkv","progress":1}]`)
		case "/api/v2/torrents/delete":
			_, _ = io.WriteString(w, "Ok.")
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	if _, err := New(srv.URL, "admin", "secret").Downloads(context.Background(), dir); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(dst); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(src); !os.IsNotExist(err) {
		t.Fatal("incomplete name was kept")
	}
}

func TestSearchStopsWhenPluginsHang(t *testing.T) {
	searchWindow = 0
	t.Cleanup(func() { searchWindow = 45 * time.Second })
	var stopped string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/v2/auth/login":
			http.SetCookie(w, &http.Cookie{Name: "SID", Value: "1"})
			_, _ = io.WriteString(w, "Ok.")
		case "/api/v2/search/plugins":
			_, _ = io.WriteString(w, `[{"name":"torrentscsv","enabled":true}]`)
		case "/api/v2/search/installPlugin", "/api/v2/search/enablePlugin":
			_, _ = io.WriteString(w, "Ok.")
		case "/api/v2/app/setPreferences":
			_, _ = io.WriteString(w, "Ok.")
		case "/api/v2/torrents/info":
			_, _ = io.WriteString(w, `[]`)
		case "/api/v2/search/start":
			_, _ = io.WriteString(w, `{"id":4}`)
		case "/api/v2/search/stop":
			_ = r.ParseForm()
			stopped = r.PostForm.Get("id")
			_, _ = io.WriteString(w, "Ok.")
		case "/api/v2/search/results":
			_, _ = io.WriteString(w, `{"status":"Running","results":[{"fileName":"New","fileUrl":"magnet:?xt=urn:btih:fff","fileSize":10,"nbSeeders":9,"nbLeechers":0,"siteUrl":"https://example.test"}]}`)
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	found, err := New(srv.URL, "admin", "secret").StartSearch(context.Background(), "noah")
	if err != nil {
		t.Fatal(err)
	}
	if stopped != "4" || found.Status != "Stopped" || len(found.Results) != 1 {
		t.Fatalf("stopped=%q search=%+v", stopped, found)
	}
}

func TestStageListsFilesAndBeginsTheOnesChosen(t *testing.T) {
	dir := t.TempDir()
	const hash = "0123456789abcdef0123456789abcdef01234567"
	var skipped, location, started string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/v2/auth/login":
			http.SetCookie(w, &http.Cookie{Name: "SID", Value: "1"})
			_, _ = io.WriteString(w, "Ok.")
		case "/api/v2/app/setPreferences":
			_, _ = io.WriteString(w, "Ok.")
		case "/api/v2/torrents/info":
			_, _ = io.WriteString(w, `[{"hash":"`+hash+`","name":"Show"}]`)
		case "/api/v2/torrents/add":
			_ = r.ParseForm()
			if r.PostForm.Get("stopped") != "true" || r.PostForm.Get("tags") != "staged" {
				t.Errorf("stopped = %q tags = %q", r.PostForm.Get("stopped"), r.PostForm.Get("tags"))
			}
			_, _ = io.WriteString(w, "Ok.")
		case "/api/v2/torrents/files":
			_, _ = io.WriteString(w, `[{"index":0,"name":"Show/skip.mkv","size":10},{"index":1,"name":"Show/keep.mkv","size":20}]`)
		case "/api/v2/torrents/filePrio":
			_ = r.ParseForm()
			skipped = r.PostForm.Get("id") + ":" + r.PostForm.Get("priority")
			_, _ = io.WriteString(w, "Ok.")
		case "/api/v2/torrents/setLocation":
			_ = r.ParseForm()
			location = r.PostForm.Get("location")
			_, _ = io.WriteString(w, "Ok.")
		case "/api/v2/torrents/start":
			_ = r.ParseForm()
			started = r.PostForm.Get("hashes")
			_, _ = io.WriteString(w, "Ok.")
		case "/api/v2/torrents/removeTags":
			_, _ = io.WriteString(w, "Ok.")
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	c := New(srv.URL, "admin", "secret")
	staged, err := c.Stage(context.Background(), "magnet:?xt=urn:btih:"+hash, dir)
	if err != nil {
		t.Fatal(err)
	}
	if staged.Hash != hash || len(staged.Files) != 2 || staged.Files[1].Name != "Show/keep.mkv" {
		t.Fatalf("staged = %+v", staged)
	}
	queued, err := c.Downloads(context.Background(), dir)
	if err != nil || len(queued) != 0 {
		t.Fatalf("staged torrent listed: %+v %v", queued, err)
	}
	if err := c.Begin(context.Background(), hash, dir, []int{1}); err != nil {
		t.Fatal(err)
	}
	if skipped != "0:0" || location != dir || started != hash {
		t.Fatalf("skipped=%q location=%q started=%q", skipped, location, started)
	}
}

func TestStageReadsFilesAfterResume(t *testing.T) {
	dir := t.TempDir()
	const hash = "abcdefabcdefabcdefabcdefabcdefabcdefabcd"
	ready := false
	resumed := false
	paused := false
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/v2/auth/login":
			http.SetCookie(w, &http.Cookie{Name: "SID", Value: "1"})
			_, _ = io.WriteString(w, "Ok.")
		case "/api/v2/app/setPreferences":
			_, _ = io.WriteString(w, "Ok.")
		case "/api/v2/torrents/info":
			_, _ = io.WriteString(w, `[{"hash":"`+hash+`","name":"Show"}]`)
		case "/api/v2/torrents/add":
			_, _ = io.WriteString(w, "Ok.")
		case "/api/v2/torrents/files":
			if !ready {
				_, _ = io.WriteString(w, `[]`)
				return
			}
			_, _ = io.WriteString(w, `[{"index":0,"name":"episode.mkv","size":20}]`)
		case "/api/v2/torrents/setForceStart":
			_, _ = io.WriteString(w, "Ok.")
		case "/api/v2/torrents/start":
			http.NotFound(w, r)
		case "/api/v2/torrents/resume":
			ready = true
			resumed = true
			_, _ = io.WriteString(w, "Ok.")
		case "/api/v2/torrents/stop":
			http.NotFound(w, r)
		case "/api/v2/torrents/pause":
			paused = true
			_, _ = io.WriteString(w, "Ok.")
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	staged, err := New(srv.URL, "admin", "secret").Stage(context.Background(), "magnet:?xt=urn:btih:"+hash, dir)
	if err != nil {
		t.Fatal(err)
	}
	if !resumed || !paused || len(staged.Files) != 1 || staged.Files[0].Name != "episode.mkv" {
		t.Fatalf("resumed=%v paused=%v staged=%+v", resumed, paused, staged)
	}
}

func TestEnsureListenMovesOffLoopback(t *testing.T) {
	name, ip, ok := lanIPv4()
	if !ok {
		t.Skip("no LAN address")
	}
	var posted string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/v2/auth/login":
			http.SetCookie(w, &http.Cookie{Name: "SID", Value: "1"})
			_, _ = io.WriteString(w, "Ok.")
		case "/api/v2/app/preferences":
			_, _ = io.WriteString(w, `{"current_network_interface":"lo","current_interface_address":"127.0.0.1"}`)
		case "/api/v2/app/setPreferences":
			_ = r.ParseForm()
			if strings.Contains(r.PostForm.Get("json"), "current_network_interface") {
				posted = r.PostForm.Get("json")
			}
			_, _ = io.WriteString(w, "Ok.")
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	if _, err := New(srv.URL, "admin", "secret").session(context.Background()); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(posted, name) || !strings.Contains(posted, ip) {
		t.Fatalf("posted = %s", posted)
	}
}

func TestPauseResumeStopAndRemove(t *testing.T) {
	var got string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/v2/auth/login":
			http.SetCookie(w, &http.Cookie{Name: "SID", Value: "1"})
			_, _ = io.WriteString(w, "Ok.")
		case "/api/v2/app/setPreferences":
			_, _ = io.WriteString(w, "Ok.")
		case "/api/v2/app/preferences":
			_, _ = io.WriteString(w, `{"current_network_interface":"lo","current_interface_address":"127.0.0.1"}`)
		case "/api/v2/torrents/stop", "/api/v2/torrents/start":
			_ = r.ParseForm()
			got = r.URL.Path + ":" + r.PostForm.Get("hashes")
			_, _ = io.WriteString(w, "Ok.")
		case "/api/v2/torrents/delete":
			_ = r.ParseForm()
			got = "delete:" + r.PostForm.Get("deleteFiles")
			_, _ = io.WriteString(w, "Ok.")
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	c := New(srv.URL, "admin", "secret")
	if err := c.Pause(context.Background(), "AbC"); err != nil {
		t.Fatal(err)
	}
	if got != "/api/v2/torrents/stop:abc" {
		t.Fatalf("pause = %s", got)
	}
	if err := c.Resume(context.Background(), "abc"); err != nil {
		t.Fatal(err)
	}
	if got != "/api/v2/torrents/start:abc" {
		t.Fatalf("resume = %s", got)
	}
	if err := c.Remove(context.Background(), "abc"); err != nil {
		t.Fatal(err)
	}
	if got != "delete:true" {
		t.Fatalf("remove = %s", got)
	}
}

func TestStopDeletesFilesAndKeepsTheTorrent(t *testing.T) {
	dir := t.TempDir()
	folder := filepath.Join(dir, "Show")
	if err := os.Mkdir(folder, 0o755); err != nil {
		t.Fatal(err)
	}
	video := filepath.Join(folder, "episode.mkv")
	partial := video + ".!qB"
	if err := os.WriteFile(video, []byte("part"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(partial, []byte("part"), 0o644); err != nil {
		t.Fatal(err)
	}
	var actions []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/v2/auth/login":
			http.SetCookie(w, &http.Cookie{Name: "SID", Value: "1"})
			_, _ = io.WriteString(w, "Ok.")
		case "/api/v2/app/setPreferences":
			_, _ = io.WriteString(w, "Ok.")
		case "/api/v2/torrents/info":
			_, _ = io.WriteString(w, `[{"hash":"abc","name":"Show","progress":0.4,"state":"downloading","save_path":"`+filepath.ToSlash(dir)+`","content_path":"`+filepath.ToSlash(folder)+`"}]`)
		case "/api/v2/torrents/files":
			_, _ = io.WriteString(w, `[{"index":0,"name":"Show/episode.mkv","size":10}]`)
		case "/api/v2/torrents/addTags", "/api/v2/torrents/stop", "/api/v2/torrents/recheck", "/api/v2/torrents/delete":
			_ = r.ParseForm()
			actions = append(actions, r.URL.Path+":"+r.PostForm.Get("hashes")+r.PostForm.Get("tags"))
			_, _ = io.WriteString(w, "Ok.")
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	c := New(srv.URL, "admin", "secret")
	if err := c.Stop(context.Background(), "abc"); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(video); !os.IsNotExist(err) {
		t.Fatalf("downloaded file still present: %v", err)
	}
	if _, err := os.Stat(partial); !os.IsNotExist(err) {
		t.Fatalf("partial file still present: %v", err)
	}
	if _, err := os.Stat(folder); !os.IsNotExist(err) {
		t.Fatalf("download folder still present: %v", err)
	}
	if _, err := os.Stat(dir); err != nil {
		t.Fatalf("save folder was removed: %v", err)
	}
	joined := strings.Join(actions, ",")
	if !strings.Contains(joined, "/api/v2/torrents/stop:abc") || !strings.Contains(joined, "stopped") || strings.Contains(joined, "/api/v2/torrents/delete") {
		t.Fatalf("actions = %s", joined)
	}
	items, err := c.Downloads(context.Background(), dir)
	if err != nil {
		t.Fatal(err)
	}
	if len(items) != 1 || !items[0].Stopped || items[0].Paused || items[0].Hash != "abc" {
		t.Fatalf("queue = %+v", items)
	}
}

func TestPriorityMovesQueuedAheadOfPaused(t *testing.T) {
	var tops []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/v2/auth/login":
			http.SetCookie(w, &http.Cookie{Name: "SID", Value: "1"})
			_, _ = io.WriteString(w, "Ok.")
		case "/api/v2/app/setPreferences":
			_, _ = io.WriteString(w, "Ok.")
		case "/api/v2/torrents/info":
			_, _ = io.WriteString(w, `[
				{"hash":"paused","name":"Paused","progress":0.4,"state":"pausedDL","priority":0},
				{"hash":"queued","name":"Queued","progress":0,"state":"queuedDL","priority":1}
			]`)
		case "/api/v2/torrents/topPrio":
			_ = r.ParseForm()
			tops = append(tops, r.PostForm.Get("hashes"))
			_, _ = io.WriteString(w, "Ok.")
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	c := New(srv.URL, "admin", "secret")
	if err := c.Prioritize(context.Background(), "paused", "down"); err != nil {
		t.Fatal(err)
	}
	if strings.Join(tops, ",") != "paused,queued" {
		t.Fatalf("top = %v", tops)
	}
	items, err := c.Downloads(context.Background(), t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	if len(items) != 2 || items[0].Hash != "queued" || items[1].Hash != "paused" {
		t.Fatalf("queue = %+v", items)
	}
	tops = nil
	if err := c.Prioritize(context.Background(), "queued", "down"); err != nil {
		t.Fatal(err)
	}
	if strings.Join(tops, ",") != "queued,paused" {
		t.Fatalf("top after down = %v", tops)
	}
}

func TestMovingToTheTopStartsIt(t *testing.T) {
	var actions []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/v2/auth/login":
			http.SetCookie(w, &http.Cookie{Name: "SID", Value: "1"})
			_, _ = io.WriteString(w, "Ok.")
		case "/api/v2/app/setPreferences":
			_ = r.ParseForm()
			if strings.Contains(r.PostForm.Get("json"), `"max_active_downloads":0`) {
				t.Errorf("zero means unlimited in qBittorrent: %s", r.PostForm.Get("json"))
			}
			_, _ = io.WriteString(w, "Ok.")
		case "/api/v2/torrents/info":
			_, _ = io.WriteString(w, `[
				{"hash":"active","name":"Active","progress":0.4,"state":"downloading","priority":0},
				{"hash":"queued","name":"Queued","progress":0.3,"state":"queuedDL","priority":1},
				{"hash":"paused","name":"Paused","progress":0.2,"state":"pausedDL","priority":2}
			]`)
		case "/api/v2/torrents/topPrio", "/api/v2/torrents/stop", "/api/v2/torrents/start", "/api/v2/torrents/addTags", "/api/v2/torrents/removeTags":
			_ = r.ParseForm()
			actions = append(actions, r.URL.Path+":"+r.PostForm.Get("hashes")+r.PostForm.Get("tags"))
			_, _ = io.WriteString(w, "Ok.")
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	c := New(srv.URL, "admin", "secret")
	if err := c.Prioritize(context.Background(), "paused", "up"); err != nil {
		t.Fatal(err)
	}
	joined := strings.Join(actions, ",")
	if strings.Contains(joined, "/api/v2/torrents/start") || strings.Contains(joined, "/api/v2/torrents/stop") {
		t.Fatalf("a download that is not first was started: %s", joined)
	}
	actions = nil
	if err := c.Prioritize(context.Background(), "paused", "up"); err != nil {
		t.Fatal(err)
	}
	joined = strings.Join(actions, ",")
	if !strings.Contains(joined, "/api/v2/torrents/start:paused") {
		t.Fatalf("top download was not started: %s", joined)
	}
	if !strings.Contains(joined, "/api/v2/torrents/stop:active") || !strings.Contains(joined, "/api/v2/torrents/stop:queued") {
		t.Fatalf("the other downloads kept the slot: %s", joined)
	}
	if strings.Contains(joined, "/api/v2/torrents/stop:paused") || strings.Contains(joined, "/api/v2/torrents/start:active") || strings.Contains(joined, "/api/v2/torrents/start:queued") {
		t.Fatalf("start reached the wrong download: %s", joined)
	}
	actions = nil
	if _, err := c.Downloads(context.Background(), t.TempDir()); err != nil {
		t.Fatal(err)
	}
	joined = strings.Join(actions, ",")
	if strings.Contains(joined, "/api/v2/torrents/start") || strings.Contains(joined, "/api/v2/torrents/stop:paused") {
		t.Fatalf("refresh started another download: %s", joined)
	}
}

func TestMoveToTopStartsTheDownload(t *testing.T) {
	var actions []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/v2/auth/login":
			http.SetCookie(w, &http.Cookie{Name: "SID", Value: "1"})
			_, _ = io.WriteString(w, "Ok.")
		case "/api/v2/app/setPreferences":
			_, _ = io.WriteString(w, "Ok.")
		case "/api/v2/torrents/info":
			_, _ = io.WriteString(w, `[
				{"hash":"active","name":"Active","progress":0.4,"state":"downloading","priority":0},
				{"hash":"queued","name":"Queued","progress":0.3,"state":"queuedDL","priority":1},
				{"hash":"paused","name":"Paused","progress":0.2,"state":"pausedDL","priority":2}
			]`)
		case "/api/v2/torrents/topPrio", "/api/v2/torrents/stop", "/api/v2/torrents/start", "/api/v2/torrents/addTags", "/api/v2/torrents/removeTags":
			_ = r.ParseForm()
			actions = append(actions, r.URL.Path+":"+r.PostForm.Get("hashes")+r.PostForm.Get("tags"))
			_, _ = io.WriteString(w, "Ok.")
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	c := New(srv.URL, "admin", "secret")
	if err := c.Prioritize(context.Background(), "paused", "top"); err != nil {
		t.Fatal(err)
	}
	joined := strings.Join(actions, ",")
	if !strings.Contains(joined, "/api/v2/torrents/start:paused") {
		t.Fatalf("top download was not started: %s", joined)
	}
	if !strings.Contains(joined, "/api/v2/torrents/stop:active") || !strings.Contains(joined, "/api/v2/torrents/stop:queued") {
		t.Fatalf("the other downloads kept the slot: %s", joined)
	}
}

func TestPausedDownloadHoldsTheQueue(t *testing.T) {
	var prefs []string
	var actions []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/v2/auth/login":
			http.SetCookie(w, &http.Cookie{Name: "SID", Value: "1"})
			_, _ = io.WriteString(w, "Ok.")
		case "/api/v2/app/setPreferences":
			_ = r.ParseForm()
			prefs = append(prefs, r.PostForm.Get("json"))
			_, _ = io.WriteString(w, "Ok.")
		case "/api/v2/torrents/info":
			_, _ = io.WriteString(w, `[
				{"hash":"paused","name":"Paused","progress":0.2,"state":"pausedDL","priority":1},
				{"hash":"active","name":"Active","progress":0.4,"state":"downloading","priority":2},
				{"hash":"queued","name":"Queued","progress":0,"state":"queuedDL","priority":3}
			]`)
		case "/api/v2/torrents/stop", "/api/v2/torrents/start", "/api/v2/torrents/addTags":
			_ = r.ParseForm()
			actions = append(actions, r.URL.Path+":"+r.PostForm.Get("hashes")+r.PostForm.Get("tags"))
			_, _ = io.WriteString(w, "Ok.")
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	c := New(srv.URL, "admin", "secret")
	if err := c.Pause(context.Background(), "active"); err != nil {
		t.Fatal(err)
	}
	joined := strings.Join(actions, ",")
	if strings.Contains(joined, "/api/v2/torrents/start") {
		t.Fatalf("pause started another download: %s", joined)
	}
	if !strings.Contains(joined, "/api/v2/torrents/stop:queued") || !strings.Contains(joined, "/api/v2/torrents/stop:active") {
		t.Fatalf("actions = %s", joined)
	}
	if strings.Contains(joined, "/api/v2/torrents/stop:paused") {
		t.Fatalf("pause changed the other paused download: %s", joined)
	}
	for _, pref := range prefs {
		if strings.Contains(pref, `"max_active_downloads":0`) {
			t.Fatalf("zero means unlimited in qBittorrent: %s", pref)
		}
	}
	actions = nil
	if err := c.Resume(context.Background(), "active"); err != nil {
		t.Fatal(err)
	}
	if got := strings.Join(actions, ","); got != "/api/v2/torrents/addTags:activechosen,/api/v2/torrents/start:active" {
		t.Fatalf("resume actions = %s", got)
	}
}

// A download that was held back while another was paused carries a mark.
// Starting it by hand has to take that mark off, or the list goes on
// showing it as waiting while it downloads.
func TestStartingAHeldBackDownloadShowsItRunning(t *testing.T) {
	tags := map[string]string{"held": "parked"}
	state := map[string]string{"paused": "stoppedDL", "held": "stoppedDL"}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = r.ParseForm()
		hash, tag := r.PostForm.Get("hashes"), r.PostForm.Get("tags")
		switch r.URL.Path {
		case "/api/v2/auth/login":
			http.SetCookie(w, &http.Cookie{Name: "SID", Value: "1"})
		case "/api/v2/app/setPreferences":
		case "/api/v2/torrents/info":
			_, _ = fmt.Fprintf(w, `[
				{"hash":"paused","name":"Paused","progress":0.2,"state":%q,"priority":1,"tags":%q},
				{"hash":"held","name":"Held","progress":0.3,"state":%q,"priority":2,"tags":%q}
			]`, state["paused"], tags["paused"], state["held"], tags["held"])
			return
		case "/api/v2/torrents/addTags":
			tags[hash] = strings.Trim(tags[hash]+","+tag, ",")
		case "/api/v2/torrents/removeTags":
			for key := range tags {
				if hash != "all" && hash != key {
					continue
				}
				var kept []string
				for _, have := range strings.Split(tags[key], ",") {
					if have != "" && have != tag {
						kept = append(kept, have)
					}
				}
				tags[key] = strings.Join(kept, ",")
			}
		case "/api/v2/torrents/start":
			state[hash] = "downloading"
		case "/api/v2/torrents/stop":
			state[hash] = "stoppedDL"
		default:
			http.NotFound(w, r)
			return
		}
		_, _ = io.WriteString(w, "Ok.")
	}))
	defer srv.Close()

	running := func(c *Client) map[string]bool {
		t.Helper()
		list, err := c.Downloads(context.Background(), "")
		if err != nil {
			t.Fatal(err)
		}
		out := map[string]bool{}
		for _, item := range list {
			out[item.Hash] = item.Active
		}
		return out
	}

	c := New(srv.URL, "admin", "secret")
	if err := c.Resume(context.Background(), "held"); err != nil {
		t.Fatal(err)
	}
	if got := running(c); !got["held"] || got["paused"] {
		t.Fatalf("after starting it: running = %v, tags = %v, state = %v", got, tags, state)
	}

	// The server restarts and remembers nothing. The download the user
	// started is still the one that runs, though another is paused.
	again := New(srv.URL, "admin", "secret")
	if got := running(again); !got["held"] || state["held"] != "downloading" {
		t.Fatalf("after a restart: running = %v, tags = %v, state = %v", got, tags, state)
	}

	// Pausing it is the user's pause: it is not started again by itself.
	if err := again.Pause(context.Background(), "held"); err != nil {
		t.Fatal(err)
	}
	list, err := again.Downloads(context.Background(), "")
	if err != nil {
		t.Fatal(err)
	}
	for _, item := range list {
		if item.Active || !item.Paused {
			t.Fatalf("after pausing: %+v, tags = %v", item, tags)
		}
	}
}

func TestUnfinishedPathsKeepsPausedFiles(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/v2/auth/login":
			http.SetCookie(w, &http.Cookie{Name: "SID", Value: "1"})
			_, _ = io.WriteString(w, "Ok.")
		case "/api/v2/app/setPreferences":
			_, _ = io.WriteString(w, "Ok.")
		case "/api/v2/torrents/info":
			_, _ = io.WriteString(w, `[
				{"hash":"paused","name":"Show","progress":0.4,"state":"pausedDL","save_path":"/Videos","content_path":"/Videos/Show"},
				{"hash":"done","name":"Movie","progress":1,"state":"uploading","save_path":"/Videos","content_path":"/Videos/Movie.mkv"}
			]`)
		case "/api/v2/torrents/files":
			if r.URL.Query().Get("hash") != "paused" {
				t.Errorf("files hash = %s", r.URL.Query().Get("hash"))
			}
			_, _ = io.WriteString(w, `[{"index":0,"name":"Show/episode.mkv","size":10,"progress":0.4}]`)
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	paths, err := New(srv.URL, "admin", "secret").UnfinishedPaths(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	want := map[string]bool{
		filepath.Join("/Videos", "Show", "episode.mkv"): true,
		filepath.Clean("/Videos/Show"):                  true,
	}
	if len(paths) != len(want) {
		t.Fatalf("paths = %v", paths)
	}
	for _, path := range paths {
		if !want[path] {
			t.Fatalf("paths = %v", paths)
		}
	}
}

func TestTorrentPageUsesItsMagnet(t *testing.T) {
	const magnet = "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567&amp;dn=Bob"
	page := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html")
		if strings.HasSuffix(r.URL.Path, "empty.html") {
			_, _ = io.WriteString(w, `<html>nothing here</html>`)
			return
		}
		_, _ = io.WriteString(w, `<a href="`+magnet+`">download</a>`)
	}))
	defer page.Close()
	got, err := resolveTorrentURL(context.Background(), page.URL+"/Bob-s-Burgers-torrent-1.html")
	if err != nil {
		t.Fatal(err)
	}
	if got.url != "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567&dn=Bob" || len(got.file) != 0 {
		t.Fatalf("link = %+v", got)
	}
	if _, err := resolveTorrentURL(context.Background(), page.URL+"/empty.html"); err == nil {
		t.Fatal("a page without a magnet was accepted")
	}
}

func TestTorrentPagePrefersTheTorrentFile(t *testing.T) {
	const hash = "0123456789abcdef0123456789abcdef01234567"
	payload := []byte("d8:announce0:4:infod6:lengthi1eee")
	page := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasSuffix(r.URL.Path, ".torrent") {
			w.Header().Set("Content-Type", "application/x-bittorrent")
			_, _ = w.Write(payload)
			return
		}
		w.Header().Set("Content-Type", "text/html")
		_, _ = io.WriteString(w, `<a href="/`+hash+`.torrent">file</a><a href="magnet:?xt=urn:btih:`+hash+`">magnet</a>`)
	}))
	defer page.Close()
	got, err := resolveTorrentURL(context.Background(), page.URL+"/listing.html")
	if err != nil {
		t.Fatal(err)
	}
	if string(got.file) != string(payload) || got.find != "magnet:?xt=urn:btih:"+hash {
		t.Fatalf("source = %+v", got)
	}
}

func TestFinishedWaitsUntilTheDownloadIsComplete(t *testing.T) {
	if finished("stalledUP", 0) || finished("uploading", 0.4) || finished("downloading", 0.99) {
		t.Fatal("an unfinished torrent was treated as done")
	}
	if !finished("stalledUP", 1) || !finished("uploading", 1) {
		t.Fatal("a completed torrent was kept")
	}
}

func TestNotConfigured(t *testing.T) {
	c := New("", "", "")
	if c.Configured() {
		t.Fatal("empty client is configured")
	}
	if _, err := c.StartSearch(context.Background(), "courage"); err == nil {
		t.Fatal("search worked without qBittorrent")
	}
}

func TestMoveBeforePutsADownloadWhereItWasDropped(t *testing.T) {
	var tops []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/v2/auth/login":
			http.SetCookie(w, &http.Cookie{Name: "SID", Value: "1"})
			_, _ = io.WriteString(w, "Ok.")
		case "/api/v2/torrents/info":
			_, _ = io.WriteString(w, `[
				{"hash":"a","name":"A","progress":0.4,"state":"pausedDL","priority":0},
				{"hash":"b","name":"B","progress":0,"state":"pausedDL","priority":1},
				{"hash":"c","name":"C","progress":0,"state":"pausedDL","priority":2}
			]`)
		case "/api/v2/torrents/topPrio":
			_ = r.ParseForm()
			tops = append(tops, r.PostForm.Get("hashes"))
			_, _ = io.WriteString(w, "Ok.")
		default:
			_, _ = io.WriteString(w, "Ok.")
		}
	}))
	defer srv.Close()

	c := New(srv.URL, "admin", "secret")
	ctx := context.Background()
	queue := func() string {
		items, err := c.Downloads(ctx, t.TempDir())
		if err != nil {
			t.Fatal(err)
		}
		out := ""
		for _, item := range items {
			out += item.Hash
		}
		return out
	}
	// The last one, dropped between the first two.
	if err := c.MoveBefore(ctx, "c", "b"); err != nil {
		t.Fatal(err)
	}
	if got := queue(); got != "acb" {
		t.Fatalf("queue = %s, want acb", got)
	}
	// The first one, dropped at the end.
	if err := c.MoveBefore(ctx, "a", ""); err != nil {
		t.Fatal(err)
	}
	if got := queue(); got != "cba" {
		t.Fatalf("queue = %s, want cba", got)
	}
	// Dropped where it already is: nothing is sent.
	tops = nil
	if err := c.MoveBefore(ctx, "c", "b"); err != nil || len(tops) != 0 {
		t.Fatalf("a move to the same place: %v, sent %v", err, tops)
	}
	if err := c.MoveBefore(ctx, "nope", "a"); err == nil {
		t.Fatal("a move of a download not in the queue was accepted")
	}
}

func TestFilesListsEachFileWithItsProgress(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/v2/auth/login":
			http.SetCookie(w, &http.Cookie{Name: "SID", Value: "1"})
			_, _ = io.WriteString(w, "Ok.")
		case "/api/v2/app/setPreferences":
			_, _ = io.WriteString(w, "Ok.")
		case "/api/v2/torrents/files":
			if r.URL.Query().Get("hash") != "abc" {
				http.NotFound(w, r)
				return
			}
			_, _ = io.WriteString(w, `[
				{"index":0,"name":"Show S01/Show.S01E01.mkv","size":1000,"progress":1,"priority":1},
				{"index":1,"name":"Show S01/Show.S01E02.mkv","size":2000,"progress":0.25,"priority":1},
				{"index":2,"name":"Show S01/notes.txt","size":10,"progress":0,"priority":0}
			]`)
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	files, err := New(srv.URL, "admin", "secret").Files(context.Background(), "ABC")
	if err != nil {
		t.Fatal(err)
	}
	if len(files) != 3 {
		t.Fatalf("files = %+v", files)
	}
	if files[0].Progress != 1 || files[1].Progress != 0.25 || files[1].Size != 2000 || files[1].Skipped {
		t.Fatalf("files = %+v", files)
	}
	if !files[2].Skipped {
		t.Fatalf("a file left out of the download is not marked: %+v", files[2])
	}
}
