package httpapi

import (
	"net/http"
	"os"
	"path"
	"path/filepath"
	"strings"
)

// dashboard serves the built UI. Unknown paths return index.html so the
// client router can load, while real files are served as themselves.
func (s *Server) dashboard() http.Handler {
	root := s.Dashboard
	files := http.FileServer(http.Dir(root))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		clean := path.Clean("/" + r.URL.Path)
		if clean == "/" {
			serveIndex(w, r, root)
			return
		}
		rel := strings.TrimPrefix(clean, "/")
		full := filepath.Join(root, filepath.FromSlash(rel))
		if st, err := os.Stat(full); err == nil && !st.IsDir() {
			// The build puts a hash of each file's contents in its name
			// under static/. A changed file has a new name, so a browser
			// never needs to ask whether the one it holds is current.
			if strings.HasPrefix(rel, "static/") {
				w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
			}
			files.ServeHTTP(w, r)
			return
		}
		serveIndex(w, r, root)
	})
}

func serveIndex(w http.ResponseWriter, r *http.Request, root string) {
	// The script names change on every build. Don't let the browser keep
	// an old index.html or playback fixes never show up.
	w.Header().Set("Cache-Control", "no-cache")
	http.ServeFile(w, r, filepath.Join(root, "index.html"))
}
