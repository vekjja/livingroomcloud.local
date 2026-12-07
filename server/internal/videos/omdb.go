package videos

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

// MovieInfo is what OMDb knows about a title. Poster is a temporary URL;
// the library downloads it next to the video. EpisodeTitle is set when the
// lookup was for one episode of a series.
type MovieInfo struct {
	Title        string
	EpisodeTitle string
	Year         int
	IMDbID       string
	Rating       string
	Poster       string
	ShowPoster   string
	Plot         string
	Genre        string
	Runtime      string
}

// omdbEndpoint is the OMDb URL. Tests point it at a local server.
var omdbEndpoint = "https://www.omdbapi.com/"

// Lookup finds cover art and the canonical title. Season and episode are
// zero for a movie. A false result means OMDb had nothing, which is not an
// error: the file keeps its cleaned name.
type Lookup func(ctx context.Context, title string, year, season, episode int) (MovieInfo, bool)

func omdbLookup(key string) Lookup {
	return func(ctx context.Context, title string, year, season, episode int) (MovieInfo, bool) {
		// A movie and a series can share a title. The file's season decides which
		// one this is, and the year retry stays on that same kind.
		kind := "movie"
		if season > 0 {
			kind = "series"
		}
		show, ok := omdbFetch(ctx, key, title, year, 0, 0, kind)
		// A file year is often the festival year. OMDb keeps the wide-release
		// year, and sending the wrong one hides the poster, plot, and IMDb page.
		if !ok && year > 0 {
			show, ok = omdbFetch(ctx, key, title, 0, 0, 0, kind)
		}
		// A cleaned filename can drop an apostrophe, which makes the show
		// lookup miss and leaves the main thumbnail blank. TVMaze only knows
		// series, so a movie with the same name keeps its own result.
		if kind == "series" && (!ok || show.Poster == "") {
			if name, image, found := tvmazeShow(ctx, title); found {
				if !ok && name != "" && !strings.EqualFold(name, title) {
					show, ok = omdbFetch(ctx, key, name, 0, 0, 0, kind)
				}
				if !ok && image != "" {
					show = MovieInfo{Title: name, Poster: image}
					ok = true
				} else if ok && show.Poster == "" {
					show.Poster = image
				}
			}
		}
		if !ok {
			return MovieInfo{}, false
		}
		show.ShowPoster = show.Poster
		lookupTitle := title
		if show.Title != "" {
			lookupTitle = show.Title
		}
		if season > 0 && episode > 0 {
			if ep, ok := omdbFetch(ctx, key, lookupTitle, 0, season, episode, ""); ok {
				if ep.Title != "" && !strings.EqualFold(ep.Title, show.Title) {
					show.EpisodeTitle = ep.Title
				}
				if ep.Plot != "" {
					show.Plot = ep.Plot
				}
				if ep.Runtime != "" {
					show.Runtime = ep.Runtime
				}
				if ep.IMDbID != "" {
					show.IMDbID = ep.IMDbID
				}
				if ep.Rating != "" {
					show.Rating = ep.Rating
				}
				if ep.Poster != "" {
					show.Poster = ep.Poster
				}
				if show.Year == 0 {
					show.Year = ep.Year
				}
			}
		}
		return show, true
	}
}

func omdbFetch(ctx context.Context, key, title string, year, season, episode int, kind string) (MovieInfo, bool) {
	if key == "" || title == "" {
		return MovieInfo{}, false
	}
	q := url.Values{}
	q.Set("apikey", key)
	q.Set("t", title)
	q.Set("plot", "short")
	if year > 0 {
		q.Set("y", strconv.Itoa(year))
	}
	if kind == "movie" || kind == "series" {
		q.Set("type", kind)
	}
	if season > 0 && episode > 0 {
		q.Set("Season", strconv.Itoa(season))
		q.Set("Episode", strconv.Itoa(episode))
	}
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, omdbEndpoint+"?"+q.Encode(), nil)
	if err != nil {
		return MovieInfo{}, false
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return MovieInfo{}, false
	}
	defer res.Body.Close()
	body, err := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	if err != nil || res.StatusCode != http.StatusOK {
		return MovieInfo{}, false
	}
	var parsed struct {
		Response string `json:"Response"`
		Title    string `json:"Title"`
		Year     string `json:"Year"`
		ImdbID   string `json:"imdbID"`
		Rating   string `json:"imdbRating"`
		Poster   string `json:"Poster"`
		Plot     string `json:"Plot"`
		Genre    string `json:"Genre"`
		Runtime  string `json:"Runtime"`
		Type     string `json:"Type"`
	}
	if json.Unmarshal(body, &parsed) != nil || !strings.EqualFold(parsed.Response, "true") || parsed.Title == "" {
		return MovieInfo{}, false
	}
	if kind != "" && parsed.Type != "" && !strings.EqualFold(parsed.Type, kind) {
		return MovieInfo{}, false
	}
	info := MovieInfo{
		Title: parsed.Title, IMDbID: parsed.ImdbID, Plot: parsed.Plot,
		Genre: parsed.Genre, Runtime: parsed.Runtime, Year: omdbYear(parsed.Year),
		Rating: omdbRating(parsed.Rating),
	}
	if strings.HasPrefix(parsed.Poster, "http") {
		info.Poster = parsed.Poster
	}
	return info, true
}

// omdbYear reads the first year in values like "1999" and "1999–2002".
func omdbYear(raw string) int {
	for i := 0; i+4 <= len(raw); i++ {
		y, err := strconv.Atoi(raw[i : i+4])
		if err == nil && y >= 1888 && y <= 2100 {
			return y
		}
	}
	return 0
}

func omdbRating(raw string) string {
	raw = strings.TrimSpace(raw)
	if raw == "" || strings.EqualFold(raw, "N/A") {
		return ""
	}
	return raw
}

// tvmazeEndpoint serves season posters. Tests point it at a local server.
var tvmazeEndpoint = "https://api.tvmaze.com"

// tvmazeShow returns the listing title and main image for a show. The title
// keeps punctuation a filename dropped, such as the apostrophe in Bob's Burgers.
func tvmazeShow(ctx context.Context, title string) (string, string, bool) {
	title = strings.TrimSpace(title)
	if title == "" {
		return "", "", false
	}
	var show struct {
		Name  string `json:"name"`
		Image *struct {
			Original string `json:"original"`
			Medium   string `json:"medium"`
		} `json:"image"`
	}
	status := getJSON(ctx, tvmazeEndpoint+"/singlesearch/shows?q="+url.QueryEscape(title), &show)
	if status != http.StatusOK || show.Name == "" {
		return "", "", false
	}
	image := ""
	if show.Image != nil {
		image = show.Image.Original
		if image == "" {
			image = show.Image.Medium
		}
	}
	return show.Name, image, true
}

// seasonImages lists the poster for each season of a show. A season with no
// picture is absent. The bool is false when the lookup itself failed.
func seasonImages(ctx context.Context, title string) (map[int]string, bool) {
	title = strings.TrimSpace(title)
	if title == "" {
		return nil, false
	}
	var show struct {
		ID int `json:"id"`
	}
	switch status := getJSON(ctx, tvmazeEndpoint+"/singlesearch/shows?q="+url.QueryEscape(title), &show); status {
	case http.StatusOK:
		if show.ID == 0 {
			return map[int]string{}, true
		}
	case http.StatusNotFound:
		return map[int]string{}, true
	default:
		return nil, false
	}
	var seasons []struct {
		Number int `json:"number"`
		Image  *struct {
			Original string `json:"original"`
			Medium   string `json:"medium"`
		} `json:"image"`
	}
	if status := getJSON(ctx, fmt.Sprintf("%s/shows/%d/seasons", tvmazeEndpoint, show.ID), &seasons); status != http.StatusOK {
		if status == http.StatusNotFound {
			return map[int]string{}, true
		}
		return nil, false
	}
	out := map[int]string{}
	for _, season := range seasons {
		if season.Number <= 0 || season.Image == nil {
			continue
		}
		picture := season.Image.Original
		if picture == "" {
			picture = season.Image.Medium
		}
		if picture != "" {
			out[season.Number] = picture
		}
	}
	return out, true
}

func getJSON(ctx context.Context, raw string, dest any) int {
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, raw, nil)
	if err != nil {
		return 0
	}
	req.Header.Set("User-Agent", "livingroom.cloud")
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return 0
	}
	defer res.Body.Close()
	body, err := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	if err != nil || json.Unmarshal(body, dest) != nil {
		if res.StatusCode == 0 {
			return http.StatusBadGateway
		}
		return res.StatusCode
	}
	return res.StatusCode
}

func downloadPoster(ctx context.Context, from, to string) error {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, from, nil)
	if err != nil {
		return err
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return fmt.Errorf("poster download returned %s", res.Status)
	}
	return writeFile(to, res.Body)
}

func writeFile(path string, r io.Reader) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	f, err := os.OpenFile(path, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o644)
	if err != nil {
		return err
	}
	_, copyErr := io.Copy(f, io.LimitReader(r, 20<<20))
	closeErr := f.Close()
	pictures.forget(path)
	if copyErr != nil {
		return copyErr
	}
	return closeErr
}
