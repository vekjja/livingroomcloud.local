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
		case r.URL.Path == "/api/v2/search/start":
			_, _ = io.WriteString(w, `{"id":7}`)
		case r.URL.Path == "/api/v2/search/results":
			_, _ = io.WriteString(w, `{"status":"Running","results":[{"fileName":"Courage","fileUrl":"magnet:?xt=urn:btih:abc","fileSize":10,"nbSeeders":4,"nbLeechers":1,"siteUrl":"https://example.test"}]}`)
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

func TestNotConfigured(t *testing.T) {
	c := New("", "", "")
	if c.Configured() {
		t.Fatal("empty client is configured")
	}
	if _, err := c.StartSearch(context.Background(), "courage"); err == nil {
		t.Fatal("search worked without qBittorrent")
	}
}
