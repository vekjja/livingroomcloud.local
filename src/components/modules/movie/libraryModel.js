// Pure helpers that turn the flat video list into what the library shows:
// shows with seasons, movies, and what to continue watching.

import { libraryLabel } from "../../../utils/libraryFiles";
import { episodeCode, shownRating, videoPosterUrl } from "../../../utils/videoLibrary";

export function stripExtension(name) {
  return String(name || "").replace(/\.[^./]+$/, "");
}

export function videoRoot(config) {
  const raw = String(config?.videoDir || config?.movieDir || "/Videos");
  const trimmed = raw.replace(/\/+$/, "") || "/Videos";
  if (/^\/(movies|movie)$/i.test(trimmed)) return "/Videos";
  return trimmed;
}

export function libraryTitle(file, root) {
  if (file?.title) return file.title;
  return stripExtension(libraryLabel(file, root));
}

export function isEpisode(file) {
  return Number(file?.season) > 0 && Number(file?.episode) > 0;
}

export function posterSrc(path, stamp) {
  if (!path) return "";
  const url = videoPosterUrl(path);
  return stamp ? `${url}&v=${stamp}` : url;
}

export function episodeName(file) {
  const episode = Number(file?.episode) || 0;
  const end = Number(file?.episodeTo) || 0;
  const number = end > episode ? `${episode}–${end}` : String(episode || "");
  const title = String(file?.episodeTitle || "").trim();
  if (title) return number ? `${number}. ${title}` : title;
  return number ? `Episode ${number}` : "Episode";
}

export function shortCode(file) {
  const season = Number(file?.season) || 0;
  const episode = Number(file?.episode) || 0;
  if (season <= 0 || episode <= 0) return "";
  return `S${season} · E${episode}`;
}

// Total length in seconds: the probed duration, else OMDb's "30 min".
export function totalSeconds(file) {
  const duration = Number(file?.duration) || 0;
  if (duration > 0) return duration;
  const match = /(\d+)\s*min/i.exec(String(file?.runtime || ""));
  return match ? Number(match[1]) * 60 : 0;
}

export function resumeSeconds(file) {
  const resume = Number(file?.resume) || 0;
  return resume > 0 ? resume : 0;
}

// Share watched, 0..1. Zero when there is no resume point or no length.
export function watchedShare(file) {
  const resume = resumeSeconds(file);
  const total = totalSeconds(file);
  if (!resume || !total) return 0;
  return Math.max(0.02, Math.min(1, resume / total));
}

export function remainingLabel(file) {
  const resume = resumeSeconds(file);
  const total = totalSeconds(file);
  if (!resume) return "";
  if (!total) return "In progress";
  const minutes = Math.max(1, Math.round((total - resume) / 60));
  return `${minutes} min left`;
}

export function runtimeLabel(file) {
  const total = totalSeconds(file);
  if (!total) return "";
  const minutes = Math.round(total / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours}h ${rest}m` : `${hours}h`;
}

function watchedAt(file) {
  return Number(file?.watchedAt) || 0;
}

function episodeOrder(a, b) {
  return (Number(a.season) || 0) - (Number(b.season) || 0) || (Number(a.episode) || 0) - (Number(b.episode) || 0);
}

// The most recent resume point wins. Without timestamps (an older server)
// the furthest episode along is the best guess.
function laterWatch(a, b) {
  const at = watchedAt(b) - watchedAt(a);
  if (at) return at;
  return episodeOrder(b, a);
}

function firstArt(episodes, key) {
  for (const file of episodes) {
    if (file[key]) return { path: file[key], stamp: file[`${key}Stamp`] };
  }
  return null;
}

export function showArt(show) {
  return (
    firstArt(show.episodes, "showPoster") ||
    firstArt(show.episodes, "seasonPoster") ||
    firstArt(show.episodes, "poster") || { path: "", stamp: 0 }
  );
}

export function seasonArt(show, season) {
  return firstArt(season.episodes, "seasonPoster") || showArt(show);
}

// A wide still for an episode or movie: its own frame first, then posters.
export function stillArt(file) {
  if (file?.poster) return { path: file.poster, stamp: file.posterStamp };
  if (file?.seasonPoster) return { path: file.seasonPoster, stamp: file.seasonPosterStamp };
  return { path: file?.showPoster || "", stamp: file?.showPosterStamp };
}

export function movieArt(file) {
  return { path: file?.poster || "", stamp: file?.posterStamp };
}

// groupLibrary builds the shelves: shows (with seasons) and movies.
export function groupLibrary(files, root) {
  const movies = [];
  const shows = new Map();
  files.forEach((file) => {
    if (!isEpisode(file)) {
      movies.push(file);
      return;
    }
    const title = libraryTitle(file, root);
    if (!shows.has(title)) shows.set(title, []);
    shows.get(title).push(file);
  });
  const byTitle = (a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: "base", numeric: true });
  const series = [...shows.entries()].map(([title, episodes]) => {
    const sorted = [...episodes].sort(episodeOrder);
    const seasons = new Map();
    sorted.forEach((file) => {
      const n = Number(file.season);
      if (!seasons.has(n)) seasons.set(n, []);
      seasons.get(n).push(file);
    });
    const meta = sorted.find((file) => shownRating(file) || file.genre || Number(file.year) > 0) || sorted[0];
    const started = sorted.filter((file) => resumeSeconds(file) > 0).sort(laterWatch);
    return {
      kind: "show",
      key: `show:${title}`,
      title,
      episodes: sorted,
      seasons: [...seasons.entries()].map(([season, list]) => ({ season, episodes: list })),
      year: Number(sorted.find((file) => Number(file.year) > 0)?.year) || 0,
      rating: shownRating(meta),
      genre: String(meta?.genre || "").trim(),
      imdbId: meta?.imdbId || "",
      current: started[0] || null,
      lastWatched: started.length ? watchedAt(started[0]) : 0,
    };
  });
  const films = movies.map((file) => ({
    kind: "movie",
    key: `movie:${file.path}`,
    title: libraryTitle(file, root),
    file,
    year: Number(file.year) || 0,
    rating: shownRating(file),
    genre: String(file.genre || "").trim(),
    lastWatched: resumeSeconds(file) > 0 ? watchedAt(file) : 0,
  }));
  series.sort(byTitle);
  films.sort(byTitle);
  return { series, movies: films };
}

// continueWatching is one entry per show (its latest episode) plus movies
// with a resume point, most recently watched first.
export function continueWatching(grouped, limit = 16) {
  const entries = [];
  grouped.series.forEach((show) => {
    if (show.current) entries.push({ key: show.key, show, file: show.current });
  });
  grouped.movies.forEach((movie) => {
    if (resumeSeconds(movie.file) > 0) entries.push({ key: movie.key, show: null, file: movie.file });
  });
  entries.sort((a, b) => laterWatch(a.file, b.file));
  return entries.slice(0, limit);
}

// nextUp is the episode the show's play button opens: the one in progress,
// else the first episode.
export function nextUp(show) {
  return show.current || show.episodes[0] || null;
}

export function matchesQuery(file, root, query) {
  if (!query) return true;
  const blob = [libraryTitle(file, root), file.episodeTitle, file.year, episodeCode(file), file.genre]
    .join(" ")
    .toLowerCase();
  return blob.includes(query);
}
