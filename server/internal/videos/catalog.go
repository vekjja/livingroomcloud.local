package videos

import (
	"context"
	"errors"
	"log/slog"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

var errNoDatabase = errors.New("no database configured")

// Record is one movie in Postgres. Path is the virtual library path.
type Record struct {
	Path         string
	Title        string
	Year         int
	Season       int
	Episode      int
	EpisodeTo    int
	EpisodeTitle string
	IMDbID       string
	Rating       string
	Poster       string
	Plot         string
	Genre        string
	Runtime      string
	Show         ShowInfo
	// LookedUp is when this was last asked for, and zero when it never was.
	LookedUp time.Time
}

// Catalog stores movie records. Save is safe to call when Postgres is down:
// it logs and returns the error so the file can still be kept.
type Catalog interface {
	Save(context.Context, Record) error
	Load(context.Context) (map[string]Record, error)
	Delete(context.Context, string) error
	// Remember, Forget, and Position are the resume point for a video. Every
	// device reads the same row, so playback continues where it left off.
	Remember(context.Context, string, int) error
	Forget(context.Context, string) error
	Position(context.Context, string) (int, error)
	// Positions is every resume point, so the library list can carry them.
	Positions(context.Context) (map[string]WatchMark, error)
	Relocate(context.Context, string, string) error
	// MarkWatched records that a video was watched to its end, and clears
	// its resume point: there is nothing left to continue. Watched is every
	// video so recorded, with when.
	MarkWatched(context.Context, string) error
	Watched(context.Context) (map[string]time.Time, error)
}

// A video counts as watched to its end once playback is past this share of
// it, or inside its last seconds, which is more than that share of a short
// clip. What is left then is the credits.
const (
	watchedShare = 0.96
	watchedTail  = 10.0
)

// Finished reports whether a position in a video of this length counts as
// having watched it. A video whose length is not known is never finished by
// its position alone.
func Finished(seconds, duration float64) bool {
	if duration <= 0 || seconds <= 0 {
		return false
	}
	return seconds > duration*watchedShare || seconds >= duration-watchedTail
}

// WatchMark is a saved resume point and when it was last saved, so the
// library can list what was watched most recently first.
type WatchMark struct {
	Seconds int
	At      time.Time
}

// Postgres is the movie catalog. The pool connects on the first save.
type Postgres struct {
	DSN string

	// connecting lets one request open the pool while the others wait.
	connecting sync.Mutex
	pool       *pgxpool.Pool

	marks watchCache
}

// watchCache holds the resume points and the watched marks as they were
// last read. The library list carries both and is asked for every few
// seconds, while they only change when somebody watches something. This
// server is the only writer, so each write through it drops what is held
// and the next list reads again.
//
// The maps are shared with every reader. They are never changed once
// stored, and a reader must not change them either.
type watchCache struct {
	mu        sync.Mutex
	writes    uint64
	positions map[string]WatchMark
	watched   map[string]time.Time
}

// changed is called after every write, whether or not it worked.
func (c *watchCache) changed() {
	c.mu.Lock()
	c.writes++
	c.positions, c.watched = nil, nil
	c.mu.Unlock()
}

// held returns what is stored and the count of writes so far. A reader
// that then asks the database hands that count back to keep, so a list
// read while a write was under way is not stored.
func (c *watchCache) held() (map[string]WatchMark, map[string]time.Time, uint64) {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.positions, c.watched, c.writes
}

func (c *watchCache) keepPositions(positions map[string]WatchMark, writes uint64) {
	c.mu.Lock()
	if c.writes == writes {
		c.positions = positions
	}
	c.mu.Unlock()
}

func (c *watchCache) keepWatched(watched map[string]time.Time, writes uint64) {
	c.mu.Lock()
	if c.writes == writes {
		c.watched = watched
	}
	c.mu.Unlock()
}

func (p *Postgres) Save(ctx context.Context, rec Record) error {
	if err := p.connect(ctx); err != nil {
		slog.Warn("🗄️ movie catalog unavailable", "err", err)
		return err
	}
	var lookedUp *time.Time
	if !rec.LookedUp.IsZero() {
		lookedUp = &rec.LookedUp
	}
	_, err := p.pool.Exec(ctx, `
		INSERT INTO movies (path, title, year, season, episode, episode_to, episode_title, imdb_id, rating, poster, plot, genre, runtime,
			show_imdb_id, show_rating, show_plot, looked_up)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)
		ON CONFLICT (path) DO UPDATE SET
			title = EXCLUDED.title,
			year = EXCLUDED.year,
			season = EXCLUDED.season,
			episode = EXCLUDED.episode,
			episode_to = EXCLUDED.episode_to,
			episode_title = EXCLUDED.episode_title,
			imdb_id = EXCLUDED.imdb_id,
			rating = EXCLUDED.rating,
			poster = EXCLUDED.poster,
			plot = EXCLUDED.plot,
			genre = EXCLUDED.genre,
			runtime = EXCLUDED.runtime,
			show_imdb_id = EXCLUDED.show_imdb_id,
			show_rating = EXCLUDED.show_rating,
			show_plot = EXCLUDED.show_plot,
			looked_up = EXCLUDED.looked_up
	`, rec.Path, rec.Title, rec.Year, rec.Season, rec.Episode, rec.EpisodeTo, rec.EpisodeTitle, rec.IMDbID, rec.Rating, rec.Poster, rec.Plot, rec.Genre, rec.Runtime,
		rec.Show.IMDbID, rec.Show.Rating, rec.Show.Plot, lookedUp)
	if err != nil {
		slog.Warn("🗄️ could not save the movie", "path", rec.Path, "err", err)
		return err
	}
	slog.Info("🗄️ movie saved", "path", rec.Path, "title", rec.Title, "year", rec.Year, "season", rec.Season, "episode", rec.Episode)
	return nil
}

func (p *Postgres) Load(ctx context.Context) (map[string]Record, error) {
	if err := p.connect(ctx); err != nil {
		return nil, err
	}
	rows, err := p.pool.Query(ctx, `
		SELECT path, title, year, season, episode, episode_to, episode_title, imdb_id, rating, poster, plot, genre, runtime,
			show_imdb_id, show_rating, show_plot, looked_up
		FROM movies`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]Record{}
	for rows.Next() {
		var rec Record
		var lookedUp *time.Time
		if err := rows.Scan(&rec.Path, &rec.Title, &rec.Year, &rec.Season, &rec.Episode, &rec.EpisodeTo, &rec.EpisodeTitle, &rec.IMDbID, &rec.Rating, &rec.Poster, &rec.Plot, &rec.Genre, &rec.Runtime,
			&rec.Show.IMDbID, &rec.Show.Rating, &rec.Show.Plot, &lookedUp); err != nil {
			return nil, err
		}
		if lookedUp != nil {
			rec.LookedUp = *lookedUp
		}
		out[rec.Path] = rec
	}
	return out, rows.Err()
}

func (p *Postgres) Delete(ctx context.Context, path string) error {
	path = strings.TrimSpace(path)
	if path == "" {
		return errNoDatabase
	}
	if err := p.connect(ctx); err != nil {
		slog.Warn("🗄️ movie catalog unavailable", "err", err)
		return err
	}
	defer p.marks.changed()
	if _, err := p.pool.Exec(ctx, `DELETE FROM movies WHERE path = $1`, path); err != nil {
		slog.Warn("🗄️ could not delete the movie", "path", path, "err", err)
		return err
	}
	if _, err := p.pool.Exec(ctx, `DELETE FROM watch WHERE path = $1`, path); err != nil {
		slog.Warn("🗄️ could not delete the watch position", "path", path, "err", err)
		return err
	}
	if _, err := p.pool.Exec(ctx, `DELETE FROM watched WHERE path = $1`, path); err != nil {
		slog.Warn("🗄️ could not delete the watched mark", "path", path, "err", err)
		return err
	}
	slog.Info("🗄️ movie deleted", "path", path)
	return nil
}

// MarkWatched records that the video was watched to its end. Its resume
// point goes: the next play starts at the beginning.
func (p *Postgres) MarkWatched(ctx context.Context, path string) error {
	path = strings.TrimSpace(path)
	if path == "" {
		return errNoDatabase
	}
	if err := p.connect(ctx); err != nil {
		slog.Warn("🗄️ movie catalog unavailable", "err", err)
		return err
	}
	defer p.marks.changed()
	if _, err := p.pool.Exec(ctx, `
		INSERT INTO watched (path) VALUES ($1)
		ON CONFLICT (path) DO UPDATE SET at = now()
	`, path); err != nil {
		slog.Warn("🗄️ could not record the video as watched", "path", path, "err", err)
		return err
	}
	if _, err := p.pool.Exec(ctx, `DELETE FROM watch WHERE path = $1`, path); err != nil {
		slog.Warn("🗄️ could not clear the watch position", "path", path, "err", err)
		return err
	}
	return nil
}

// Watched is every video that was watched to its end, and when.
func (p *Postgres) Watched(ctx context.Context) (map[string]time.Time, error) {
	_, held, writes := p.marks.held()
	if held != nil {
		return held, nil
	}
	if err := p.connect(ctx); err != nil {
		return nil, err
	}
	rows, err := p.pool.Query(ctx, `SELECT path, at FROM watched`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]time.Time{}
	for rows.Next() {
		var path string
		var at time.Time
		if err := rows.Scan(&path, &at); err != nil {
			return nil, err
		}
		out[path] = at
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	p.marks.keepWatched(out, writes)
	return out, nil
}

// Remember stores how far playback got. A later device seeks to this time.
func (p *Postgres) Remember(ctx context.Context, path string, seconds int) error {
	path = strings.TrimSpace(path)
	if path == "" || seconds < 1 {
		return errNoDatabase
	}
	if err := p.connect(ctx); err != nil {
		slog.Warn("🗄️ movie catalog unavailable", "err", err)
		return err
	}
	defer p.marks.changed()
	_, err := p.pool.Exec(ctx, `
		INSERT INTO watch (path, seconds) VALUES ($1, $2)
		ON CONFLICT (path) DO UPDATE SET seconds = EXCLUDED.seconds, updated_at = now()
	`, path, seconds)
	if err != nil {
		slog.Warn("🗄️ could not save the watch position", "path", path, "err", err)
	}
	return err
}

// Forget clears a finished or stopped video so the next play starts at the beginning.
func (p *Postgres) Forget(ctx context.Context, path string) error {
	path = strings.TrimSpace(path)
	if path == "" {
		return errNoDatabase
	}
	if err := p.connect(ctx); err != nil {
		slog.Warn("🗄️ movie catalog unavailable", "err", err)
		return err
	}
	defer p.marks.changed()
	_, err := p.pool.Exec(ctx, `DELETE FROM watch WHERE path = $1`, path)
	if err != nil {
		slog.Warn("🗄️ could not clear the watch position", "path", path, "err", err)
	}
	return err
}

// Positions is every saved resume time, keyed by virtual path.
func (p *Postgres) Positions(ctx context.Context) (map[string]WatchMark, error) {
	held, _, writes := p.marks.held()
	if held != nil {
		return held, nil
	}
	if err := p.connect(ctx); err != nil {
		return nil, err
	}
	rows, err := p.pool.Query(ctx, `SELECT path, seconds, updated_at FROM watch`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]WatchMark{}
	for rows.Next() {
		var path string
		var mark WatchMark
		if err := rows.Scan(&path, &mark.Seconds, &mark.At); err != nil {
			return nil, err
		}
		out[path] = mark
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	p.marks.keepPositions(out, writes)
	return out, nil
}

// Position is the stored resume time in seconds. A missing row is zero.
func (p *Postgres) Position(ctx context.Context, path string) (int, error) {
	path = strings.TrimSpace(path)
	if path == "" {
		return 0, nil
	}
	if err := p.connect(ctx); err != nil {
		return 0, err
	}
	var seconds int
	err := p.pool.QueryRow(ctx, `SELECT seconds FROM watch WHERE path = $1`, path).Scan(&seconds)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return 0, nil
		}
		return 0, err
	}
	return seconds, nil
}

// Relocate keeps the resume point when a video is renamed.
func (p *Postgres) Relocate(ctx context.Context, from, to string) error {
	from, to = strings.TrimSpace(from), strings.TrimSpace(to)
	if from == "" || to == "" || from == to {
		return nil
	}
	if err := p.connect(ctx); err != nil {
		slog.Warn("🗄️ movie catalog unavailable", "err", err)
		return err
	}
	defer p.marks.changed()
	if _, err := p.pool.Exec(ctx, `DELETE FROM watch WHERE path = $1`, to); err != nil {
		return err
	}
	_, err := p.pool.Exec(ctx, `UPDATE watch SET path = $2, updated_at = now() WHERE path = $1`, from, to)
	if err != nil {
		slog.Warn("🗄️ could not move the watch position", "from", from, "to", to, "err", err)
		return err
	}
	// That it was watched follows the video to its new name as well.
	if _, err := p.pool.Exec(ctx, `DELETE FROM watched WHERE path = $1`, to); err != nil {
		return err
	}
	_, err = p.pool.Exec(ctx, `UPDATE watched SET path = $2 WHERE path = $1`, from, to)
	if err != nil {
		slog.Warn("🗄️ could not move the watched mark", "from", from, "to", to, "err", err)
	}
	return err
}

func (p *Postgres) Close() {
	if p.pool != nil {
		p.pool.Close()
	}
}

func (p *Postgres) connect(ctx context.Context) error {
	// Requests arrive side by side. Without this, two that found no pool
	// would each open one, and the first would never be closed.
	p.connecting.Lock()
	defer p.connecting.Unlock()
	if p.pool != nil {
		return nil
	}
	if p.DSN == "" {
		return errNoDatabase
	}
	cfg, err := pgxpool.ParseConfig(p.DSN)
	if err != nil {
		return err
	}
	cfg.MaxConns = 4
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		return err
	}
	if _, err := pool.Exec(ctx, `
		CREATE TABLE IF NOT EXISTS movies (
			path text PRIMARY KEY,
			title text NOT NULL,
			year int NOT NULL DEFAULT 0,
			season int NOT NULL DEFAULT 0,
			episode int NOT NULL DEFAULT 0,
			episode_to int NOT NULL DEFAULT 0,
			episode_title text NOT NULL DEFAULT '',
			imdb_id text NOT NULL DEFAULT '',
			poster text NOT NULL DEFAULT '',
			plot text NOT NULL DEFAULT '',
			genre text NOT NULL DEFAULT '',
			runtime text NOT NULL DEFAULT '',
			created_at timestamptz NOT NULL DEFAULT now()
		)`); err != nil {
		pool.Close()
		return err
	}
	if _, err := pool.Exec(ctx, `
		ALTER TABLE movies ADD COLUMN IF NOT EXISTS episode_to int NOT NULL DEFAULT 0;
		ALTER TABLE movies ADD COLUMN IF NOT EXISTS episode_title text NOT NULL DEFAULT '';
		ALTER TABLE movies ADD COLUMN IF NOT EXISTS rating text NOT NULL DEFAULT '';
		ALTER TABLE movies ADD COLUMN IF NOT EXISTS show_imdb_id text NOT NULL DEFAULT '';
		ALTER TABLE movies ADD COLUMN IF NOT EXISTS show_rating text NOT NULL DEFAULT '';
		ALTER TABLE movies ADD COLUMN IF NOT EXISTS show_plot text NOT NULL DEFAULT '';
		ALTER TABLE movies ADD COLUMN IF NOT EXISTS looked_up timestamptz;
	`); err != nil {
		pool.Close()
		return err
	}
	if _, err := pool.Exec(ctx, `
		CREATE TABLE IF NOT EXISTS watch (
			path text PRIMARY KEY,
			seconds int NOT NULL,
			updated_at timestamptz NOT NULL DEFAULT now()
		)
	`); err != nil {
		pool.Close()
		return err
	}
	if _, err := pool.Exec(ctx, `
		CREATE TABLE IF NOT EXISTS watched (
			path text PRIMARY KEY,
			at timestamptz NOT NULL DEFAULT now()
		)
	`); err != nil {
		pool.Close()
		return err
	}
	p.pool = pool
	slog.Info("🗄️ movie catalog connected")
	return nil
}
