package update

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"strings"
	"time"
)

// DefaultRepo is where releases are published.
const DefaultRepo = "vekjja/livingroomcloud.local"

// SumsName is the release file listing a SHA-256 for every bundle.
const SumsName = "SHA256SUMS"

// ErrNoRelease means the repository has not published a release yet.
var ErrNoRelease = errors.New("no release has been published")

// Asset is one file attached to a release.
type Asset struct {
	Name string `json:"name"`
	URL  string `json:"url"`
	Size int64  `json:"size"`
}

// Release is a published version. Bundle is the build for this machine and
// is nil when the release has none.
type Release struct {
	Version     string    `json:"version"`
	Tag         string    `json:"tag"`
	Name        string    `json:"name"`
	Notes       string    `json:"notes"`
	URL         string    `json:"url"`
	PublishedAt time.Time `json:"publishedAt"`
	Bundle      *Asset    `json:"bundle,omitempty"`
	Sums        *Asset    `json:"sums,omitempty"`
	// System is the release whose system this one was made for. It is empty
	// when the release does not say.
	System string `json:"system,omitempty"`
}

// systemMark is the line in the notes that says which system a release was
// made for. The release workflow adds it, as a comment nobody gets to see. It
// only serves to say beforehand that an update will take longer: what decides
// is the server that was installed.
var systemMark = regexp.MustCompile(`<!--\s*system:\s*([0-9A-Za-z.+-]+)\s*-->`)

// Source reads releases from GitHub.
type Source struct {
	Repo  string
	Token string
	// API is the GitHub API root. Tests point it at a local server.
	API    string
	OS     string
	Arch   string
	Client *http.Client
}

// BundleSuffix is how a bundle for one platform ends, for example
// "-linux-arm64.tar.gz". The version sits in front of it.
func BundleSuffix(goos, goarch string) string {
	return "-" + goos + "-" + goarch + ".tar.gz"
}

func (s *Source) api() string {
	if s.API != "" {
		return strings.TrimRight(s.API, "/")
	}
	return "https://api.github.com"
}

func (s *Source) client() *http.Client {
	if s.Client != nil {
		return s.Client
	}
	return http.DefaultClient
}

func (s *Source) get(ctx context.Context, url, accept string) (*http.Response, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Accept", accept)
	req.Header.Set("User-Agent", "livingroom-cloud-updater")
	req.Header.Set("X-GitHub-Api-Version", "2022-11-28")
	if s.Token != "" {
		req.Header.Set("Authorization", "Bearer "+s.Token)
	}
	return s.client().Do(req)
}

// Latest returns the newest published release. GitHub leaves drafts and
// pre-releases out of "latest", so a release candidate is never offered.
func (s *Source) Latest(ctx context.Context) (Release, error) {
	res, err := s.get(ctx, s.api()+"/repos/"+s.Repo+"/releases/latest", "application/vnd.github+json")
	if err != nil {
		return Release{}, err
	}
	defer res.Body.Close()
	switch {
	case res.StatusCode == http.StatusNotFound:
		return Release{}, ErrNoRelease
	case res.StatusCode == http.StatusForbidden || res.StatusCode == http.StatusTooManyRequests:
		return Release{}, fmt.Errorf("GitHub refused the request (%d); try again later", res.StatusCode)
	case res.StatusCode != http.StatusOK:
		return Release{}, fmt.Errorf("GitHub answered %d", res.StatusCode)
	}
	var body struct {
		TagName     string    `json:"tag_name"`
		Name        string    `json:"name"`
		Body        string    `json:"body"`
		HTMLURL     string    `json:"html_url"`
		PublishedAt time.Time `json:"published_at"`
		Assets      []struct {
			Name string `json:"name"`
			URL  string `json:"url"`
			Size int64  `json:"size"`
		} `json:"assets"`
	}
	if err := json.NewDecoder(io.LimitReader(res.Body, 4<<20)).Decode(&body); err != nil {
		return Release{}, fmt.Errorf("could not read the release: %w", err)
	}
	version := strings.TrimPrefix(body.TagName, "v")
	if _, ok := Parse(version); !ok {
		return Release{}, fmt.Errorf("release tag %q is not a version", body.TagName)
	}
	rel := Release{
		Version:     version,
		Tag:         body.TagName,
		Name:        body.Name,
		Notes:       clip(strings.TrimSpace(body.Body), 8<<10),
		URL:         body.HTMLURL,
		PublishedAt: body.PublishedAt,
	}
	if mark := systemMark.FindStringSubmatch(body.Body); mark != nil {
		rel.System = mark[1]
	}
	suffix := BundleSuffix(s.OS, s.Arch)
	for _, a := range body.Assets {
		asset := &Asset{Name: a.Name, URL: a.URL, Size: a.Size}
		switch {
		case a.Name == SumsName:
			rel.Sums = asset
		case strings.HasSuffix(a.Name, suffix):
			rel.Bundle = asset
		}
	}
	return rel, nil
}

// Download opens a release file. The API address is used instead of the
// browser one because it also works for a private repository with a token.
func (s *Source) Download(ctx context.Context, asset *Asset) (io.ReadCloser, int64, error) {
	res, err := s.get(ctx, asset.URL, "application/octet-stream")
	if err != nil {
		return nil, 0, err
	}
	if res.StatusCode != http.StatusOK {
		res.Body.Close()
		return nil, 0, fmt.Errorf("download of %s answered %d", asset.Name, res.StatusCode)
	}
	size := res.ContentLength
	if size <= 0 {
		size = asset.Size
	}
	return res.Body, size, nil
}

func clip(s string, max int) string {
	if len(s) <= max {
		return s
	}
	cut := s[:max]
	if i := strings.LastIndexByte(cut, '\n'); i > max/2 {
		cut = cut[:i]
	}
	return cut + "\n…"
}
