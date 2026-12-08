package suggest

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"livingroom.cloud/server/internal/music"
)

// Where the questions go. Tests point them at a local server.
var (
	wikipedia = "https://en.wikipedia.org/w/api.php"
	wikidata  = "https://www.wikidata.org/w/api.php"
	tvmaze    = "https://api.tvmaze.com"
	deezer    = "https://api.deezer.com"
)

// The services ask programs to say who they are.
const userAgent = "LivingRoomCloud (+https://livingroom.cloud)"

// mostPatience is how long a service that says to wait is waited for.
const mostPatience = 30 * time.Second

// rest waits, or until nobody wants the answer any more.
func rest(ctx context.Context, long time.Duration) {
	timer := time.NewTimer(long)
	defer timer.Stop()
	select {
	case <-ctx.Done():
	case <-timer.C:
	}
}

// get asks one question. That there is no such thing is an answer, and
// leaves `into` as it was. Anything else that goes wrong is errAway.
func get(ctx context.Context, address string, query url.Values, into any) error {
	if len(query) > 0 {
		address += "?" + query.Encode()
	}
	for again := false; ; again = true {
		status, wait, err := getOnce(ctx, address, into)
		if status != http.StatusTooManyRequests || again || wait > mostPatience {
			return err
		}
		rest(ctx, max(wait, 5*pace))
	}
}

func getOnce(ctx context.Context, address string, into any) (status int, wait time.Duration, err error) {
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, address, nil)
	if err != nil {
		return 0, 0, err
	}
	req.Header.Set("User-Agent", userAgent)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return 0, 0, errAway
	}
	defer res.Body.Close()
	if res.StatusCode == http.StatusNotFound {
		return res.StatusCode, 0, nil
	}
	body, err := io.ReadAll(io.LimitReader(res.Body, 4<<20))
	if err != nil || res.StatusCode != http.StatusOK {
		seconds, _ := strconv.Atoi(res.Header.Get("Retry-After"))
		return res.StatusCode, time.Duration(seconds) * time.Second, fmt.Errorf("%w: it answered %d", errAway, res.StatusCode)
	}
	if json.Unmarshal(body, into) != nil {
		return res.StatusCode, 0, errAway
	}
	return res.StatusCode, 0, nil
}

// wiki asks Wikipedia or Wikidata. It takes a few questions to find out about
// one thing, so there is a pause before each.
func wiki(ctx context.Context, address string, query map[string]string, into any) error {
	rest(ctx, pace)
	q := url.Values{"format": {"json"}, "formatversion": {"2"}}
	for key, value := range query {
		q.Set(key, value)
	}
	return get(ctx, address, q, into)
}

// page is one article, as Wikipedia describes it.
type page struct {
	Title       string `json:"title"`
	Index       int    `json:"index"`
	Description string `json:"description"`
	Extract     string `json:"extract"`
	Thumbnail   struct {
		Source string `json:"source"`
		Width  int    `json:"width"`
		Height int    `json:"height"`
	} `json:"thumbnail"`
	// Views is how often it was read on each of the last days.
	Views map[string]*int `json:"pageviews"`
}

// The kinds of article there are on films and on shows, by the box that
// every article of the kind has.
var boxes = map[string]string{Movie: "Infobox film", Show: "Infobox television"}

var (
	bracket = regexp.MustCompile(`\s*\(([^)]*)\)\s*$`)
	year    = regexp.MustCompile(`\b(1[89]\d\d|20\d\d)\b`)
	// Articles that are on more than one film, or on none.
	several = regexp.MustCompile(`(?i)^lists? of |\((film series|franchise|film trilogy|trilogy|soundtrack)\)$|\bfilm series$`)
)

// The words a genre goes by in the first sentence of an article, and in the
// list OMDb gives for a film.
var genres = map[string]string{
	"science fiction": "scifi", "sci-fi": "scifi", "horror": "horror", "slasher": "horror", "comedy": "comedy", "sitcom": "comedy",
	"mockumentary": "comedy", "satir": "comedy", "drama": "drama", "thriller": "thriller", "action": "action", "adventure": "adventure",
	"animat": "animation", "anime": "animation", "roman": "romance", "crime": "crime", "heist": "crime", "gangster": "crime",
	"fantasy": "fantasy", "musical": "musical", "war film": "war", "war drama": "war", "war epic": "war", "western": "western",
	"documentary": "documentary", "superhero": "superhero", "mystery": "mystery", "detective": "mystery", "spy": "spy", "legal": "legal",
	"medical": "medical", "family": "family", "children": "family", "sports": "sports", "historical": "history", "biographical": "history",
	"reality": "reality", "talk show": "talk", "aftershow": "talk", "game show": "game",
}

// genresIn is the genres a text names.
func genresIn(text string) map[string]bool {
	text = strings.ToLower(text)
	if end := strings.Index(text, ". "); end > 40 {
		text = text[:end]
	}
	out := map[string]bool{}
	for word, genre := range genres {
		if strings.Contains(text, word) {
			out[genre] = true
		}
	}
	return out
}

// alike is how well the genres of two things go together: 1 when nothing is
// known about one of them, more for each they share, and less for none.
func alike(a, b map[string]bool) float64 {
	if len(a) == 0 || len(b) == 0 {
		return 0.8
	}
	shared := 0
	for genre := range a {
		if b[genre] {
			shared++
		}
	}
	if shared == 0 {
		return 0.25
	}
	return 1 + 0.35*float64(shared-1)
}

// year is when it came out. A year in the name itself, as in "Blade Runner
// 2049", is not that, and one in the brackets behind it is. The text on a
// film starts with it. The one on a show may first say when it is set.
func (p page) year(kind string) int {
	behind := ""
	if found := bracket.FindStringSubmatch(p.Title); found != nil {
		behind = found[1]
	}
	texts := []string{behind, p.Description}
	if kind == Movie {
		texts = append(texts, strings.ReplaceAll(p.Extract, bracket.ReplaceAllString(p.Title, ""), ""))
	}
	for _, text := range texts {
		if found := year.FindString(text); found != "" {
			n, _ := strconv.Atoi(found)
			return n
		}
	}
	return 0
}

// renown is how well known it is, from how often the article is read: about
// 1 for a film few have heard of, and 3 or 4 for one that everybody has. It
// is 0 for what hardly anybody looks up.
func (p page) renown() float64 {
	views := 0
	for _, day := range p.Views {
		if day != nil {
			views += *day
		}
	}
	if views < 900 {
		return 0
	}
	return math.Pow(math.Log10(float64(views))-2.6, 1.3)
}

// about is the first words of the article, without the sentence that was cut
// off.
func (p page) about() string {
	text := strings.Join(strings.Fields(p.Extract), " ")
	if len(text) > 320 {
		text = text[:320]
		if end := strings.LastIndex(text, ". "); end > 80 {
			return text[:end+1]
		}
		return strings.ToValidUTF8(text[:strings.LastIndex(text, " ")], "") + "…"
	}
	return text
}

func (p page) found(kind string, fit float64) Found {
	art := p.Thumbnail.Source
	if at := strings.IndexByte(art, '?'); at >= 0 {
		art = art[:at]
	}
	return Found{
		Title: bracket.ReplaceAllString(p.Title, ""), Year: p.year(kind), About: p.about(), Art: art, Fit: fit,
		Link: "https://en.wikipedia.org/wiki/" + url.PathEscape(strings.ReplaceAll(p.Title, " ", "_")),
	}
}

// What is asked for each article.
var details = map[string]string{
	"action": "query", "prop": "description|extracts|pageimages|pageviews",
	"exintro": "1", "explaintext": "1", "exsentences": "2", "exlimit": "20",
	"piprop": "thumbnail", "pithumbsize": "400", "pilicense": "any", "pilimit": "20",
	"pvipdays": "30",
}

func pages(ctx context.Context, query map[string]string) ([]page, error) {
	full := map[string]string{}
	for key, value := range details {
		full[key] = value
	}
	for key, value := range query {
		full[key] = value
	}
	var got struct {
		Query struct {
			Pages []page `json:"pages"`
		} `json:"query"`
	}
	if err := wiki(ctx, wikipedia, full, &got); err != nil {
		return nil, err
	}
	slices.SortFunc(got.Query.Pages, func(a, b page) int { return a.Index - b.Index })
	return got.Query.Pages, nil
}

// quoted is a name as a search takes it, in quotes.
func quoted(text string) string {
	return `"` + strings.NewReplacer(`"`, " ", "|", " ", `\`, " ").Replace(text) + `"`
}

// articleByIMDb finds the article on what IMDb has under a number, through
// Wikidata, which knows both. It is "" when there is none.
func articleByIMDb(ctx context.Context, number string) (string, error) {
	if !strings.HasPrefix(number, "tt") {
		return "", nil
	}
	var hits struct {
		Query struct {
			Search []struct {
				Title string `json:"title"`
			} `json:"search"`
		} `json:"query"`
	}
	err := wiki(ctx, wikidata, map[string]string{"action": "query", "list": "search", "srlimit": "1", "srsearch": "haswbstatement:P345=" + number}, &hits)
	if err != nil || len(hits.Query.Search) == 0 {
		return "", err
	}
	id := hits.Query.Search[0].Title
	var got struct {
		Entities map[string]struct {
			Sitelinks map[string]struct {
				Title string `json:"title"`
			} `json:"sitelinks"`
		} `json:"entities"`
	}
	err = wiki(ctx, wikidata, map[string]string{"action": "wbgetentities", "props": "sitelinks", "sitefilter": "enwiki", "ids": id}, &got)
	return got.Entities[id].Sitelinks["enwiki"].Title, err
}

// articleByName finds the article on a film or a show by what it is called.
func articleByName(ctx context.Context, about About) (string, error) {
	search := "intitle:" + quoted(about.Title) + " hastemplate:" + quoted(boxes[about.Kind])
	if about.Kind == Movie && about.Year > 0 {
		search += " " + strconv.Itoa(about.Year)
	}
	found, err := pages(ctx, map[string]string{"generator": "search", "gsrlimit": "10", "gsrsearch": search})
	if err != nil {
		return "", err
	}
	best, most := "", 0.0
	for _, p := range found {
		if music.Plain(bracket.ReplaceAllString(p.Title, "")) != music.Plain(about.Title) {
			continue
		}
		if made := p.year(about.Kind); about.Kind == Movie && about.Year > 0 && made > 0 && (made < about.Year-1 || made > about.Year+1) {
			continue
		}
		// Of several with the name, the one everybody means.
		if score := 1 + p.renown(); score > most {
			best, most = p.Title, score
		}
	}
	return best, nil
}

// likeArticle finds the films like a film, or the shows like a show.
func likeArticle(ctx context.Context, kind, article string) ([]Found, page, error) {
	var self page
	own, err := pages(ctx, map[string]string{"titles": article})
	if err != nil {
		return nil, self, err
	}
	if len(own) > 0 {
		self = own[0]
	}
	taste := genresIn(self.Description + " " + self.Extract)
	var out []Found
	// The search gives twenty with all that is asked about each.
	for _, from := range []string{"0", "20"} {
		found, err := pages(ctx, map[string]string{
			"generator": "search", "gsrlimit": "20", "gsroffset": from,
			"gsrsearch": "morelikethis:" + quoted(article) + " hastemplate:" + quoted(boxes[kind]),
		})
		if err != nil {
			return nil, self, err
		}
		for _, p := range found {
			if p.Title == article || several.MatchString(p.Title) {
				continue
			}
			if fit := p.renown() * alike(taste, genresIn(p.Description+" "+p.Extract)); fit > 0 {
				out = append(out, p.found(kind, fit))
			}
		}
	}
	return out, self, nil
}

func likeMovie(ctx context.Context, about About) (answer, error) {
	article, err := articleByIMDb(ctx, about.IMDb)
	if err == nil && article == "" {
		article, err = articleByName(ctx, about)
	}
	if err != nil || article == "" {
		return answer{}, err
	}
	like, self, err := likeArticle(ctx, Movie, article)
	return answer{Like: like, Art: self.found(Movie, 0).Art}, err
}

func likeShow(ctx context.Context, about About) (answer, error) {
	var show struct {
		Image struct {
			Medium   string `json:"medium"`
			Original string `json:"original"`
		} `json:"image"`
		Externals struct {
			IMDb string `json:"imdb"`
		} `json:"externals"`
		Embedded struct {
			Seasons []struct {
				Number int    `json:"number"`
				Starts string `json:"premiereDate"`
			} `json:"seasons"`
		} `json:"_embedded"`
	}
	if err := get(ctx, tvmaze+"/singlesearch/shows", url.Values{"q": {about.Title}, "embed": {"seasons"}}, &show); err != nil {
		return answer{}, err
	}
	out := answer{Art: show.Image.Original}
	if out.Art == "" {
		out.Art = show.Image.Medium
	}
	today := time.Now().Format(time.DateOnly)
	for _, season := range show.Embedded.Seasons {
		if season.Starts != "" && season.Starts <= today && season.Number > out.Seasons && season.Number < 1000 {
			out.Seasons = season.Number
		}
	}
	article, err := articleByIMDb(ctx, show.Externals.IMDb)
	if err == nil && article == "" {
		article, err = articleByName(ctx, about)
	}
	if err != nil || article == "" {
		return out, err
	}
	out.Like, _, err = likeArticle(ctx, Show, article)
	return out, err
}

// What Deezer says about an artist and an album.
type deezerArtist struct {
	ID      int64  `json:"id"`
	Name    string `json:"name"`
	Link    string `json:"link"`
	Picture string `json:"picture_medium"`
	Fans    int    `json:"nb_fan"`
}

type deezerAlbum struct {
	Title    string `json:"title"`
	Link     string `json:"link"`
	Cover    string `json:"cover_medium"`
	Fans     int    `json:"fans"`
	Released string `json:"release_date"`
	Kind     string `json:"record_type"`
}

// askDeezer reads a list from Deezer, which says that something went wrong
// with a 200 and an error.
func askDeezer[T any](ctx context.Context, path string, query url.Values) ([]T, error) {
	var got struct {
		Data  []T `json:"data"`
		Error struct {
			Code int `json:"code"`
		} `json:"error"`
	}
	if err := get(ctx, deezer+path, query, &got); err != nil {
		return nil, err
	}
	// 800 is that there is no such thing.
	if got.Error.Code != 0 && got.Error.Code != 800 {
		return nil, fmt.Errorf("%w: Deezer says %d", errAway, got.Error.Code)
	}
	return got.Data, nil
}

// An edition of an album is the album: "OK Computer (Remastered)", "Abbey
// Road - Super Deluxe Edition".
var edition = regexp.MustCompile(`(?i)\s*[-–(\[][^-–(\[]*\b(deluxe|remaster(ed)?|edition|version|anniversary|expanded|bonus|reissue|explicit)\b.*$`)

// Not the albums to start with.
var besides = regexp.MustCompile(`(?i)\b(live|greatest hits|best of|remix(es|ed)?|karaoke|instrumentals?|acoustic|sessions?|demos?|b-?sides|rarities|soundtrack|collection|anthology|essential)\b`)

// albumsOf is the albums of an artist, the best known first, each once.
func albumsOf(ctx context.Context, artist deezerArtist) ([]Found, error) {
	albums, err := askDeezer[deezerAlbum](ctx, fmt.Sprintf("/artist/%d/albums", artist.ID), url.Values{"limit": {"100"}})
	if err != nil {
		return nil, err
	}
	slices.SortStableFunc(albums, func(a, b deezerAlbum) int { return b.Fans - a.Fans })
	var out []Found
	had := map[string]int{}
	for _, album := range albums {
		title := strings.TrimSpace(edition.ReplaceAllString(album.Title, ""))
		if album.Kind != "album" || title == "" || besides.MatchString(title) {
			continue
		}
		released, _ := strconv.Atoi(album.Released[:min(4, len(album.Released))])
		if at, ok := had[music.Plain(title)]; ok {
			// The year it came out, not the year of the edition.
			if released > 0 && (out[at].Year == 0 || released < out[at].Year) {
				out[at].Year = released
			}
			continue
		}
		had[music.Plain(title)] = len(out)
		out = append(out, Found{Title: title, Year: released, Art: album.Cover, Link: album.Link, Fit: math.Max(0.2, math.Log10(float64(album.Fans+10))/4)})
	}
	return out, nil
}

// How many of the artists like one are looked at for an album to start with,
// and how many albums of the artist are kept.
const (
	withAlbum = 12
	ownAlbums = 12
)

func likeArtist(ctx context.Context, about About) (answer, error) {
	named, err := askDeezer[deezerArtist](ctx, "/search/artist", url.Values{"q": {about.Title}, "limit": {"10"}})
	if err != nil {
		return answer{}, err
	}
	var artist deezerArtist
	for _, one := range named {
		if music.Plain(one.Name) == music.Plain(about.Title) && (artist.ID == 0 || one.Fans > artist.Fans) {
			artist = one
		}
	}
	if artist.ID == 0 {
		return answer{}, nil
	}
	out := answer{Art: artist.Picture}
	if out.Own, err = albumsOf(ctx, artist); err != nil {
		return answer{}, err
	}
	out.Own = out.Own[:min(ownAlbums, len(out.Own))]
	related, err := askDeezer[deezerArtist](ctx, fmt.Sprintf("/artist/%d/related", artist.ID), url.Values{"limit": {"30"}})
	if err != nil {
		return answer{}, err
	}
	for i, other := range related {
		found := Found{Title: other.Name, Art: other.Picture, Link: other.Link, Fit: math.Max(0.3, math.Log10(float64(other.Fans+10))/5)}
		if i < withAlbum {
			rest(ctx, pace/4)
			albums, err := albumsOf(ctx, other)
			if err != nil {
				return answer{}, err
			}
			if len(albums) > 0 {
				found.Album = &albums[0]
			}
		}
		out.Like = append(out.Like, found)
	}
	return out, nil
}
