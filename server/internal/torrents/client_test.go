package torrents

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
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
			_, _ = io.WriteString(w, `[{"hash":"abc","name":"Courage","progress":0.4,"state":"downloading","size":10,"dlspeed":5,"save_path":"`+filepath.ToSlash(dir)+`"}]`)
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
	if err != nil || len(items) != 1 || items[0].Name != "Courage" || items[0].Progress != 0.4 {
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
			if !strings.Contains(r.PostForm.Get("json"), `"max_active_downloads":1`) {
				t.Errorf("queue = %s", r.PostForm.Get("json"))
			}
			_, _ = io.WriteString(w, "Ok.")
		case "/api/v2/torrents/delete":
			_ = r.ParseForm()
			deleted = strings.Split(r.PostForm.Get("hashes"), "|")
			deleteFiles = r.PostForm.Get("deleteFiles")
			_, _ = io.WriteString(w, "Ok.")
		case "/api/v2/torrents/increasePrio":
			_ = r.ParseForm()
			moved = r.PostForm.Get("hashes")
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

func TestNotConfigured(t *testing.T) {
	c := New("", "", "")
	if c.Configured() {
		t.Fatal("empty client is configured")
	}
	if _, err := c.StartSearch(context.Background(), "courage"); err == nil {
		t.Fatal("search worked without qBittorrent")
	}
}
