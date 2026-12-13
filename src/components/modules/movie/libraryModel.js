// Pure helpers that turn the flat video list into what the library and the
// player show: titles, shows with seasons, movies, and what to continue
// watching.
//
// The list keeps the object of a video that has not changed (see
// videoLibrary.js). What is worked out from one video, or from one show, is
// kept with it, so a list in which one video changed is one video's work.

import { compareNames, compareTitles } from "../../../utils/format";
import { SPECIALS, episodeCode, inLine, shownRating, videoPosterUrl } from "../../../utils/videoLibrary";

export function stripExtension(name) {
  return String(name || "").replace(/\.[^./]+$/, "");
}

/** The show or the movie. One the library has no name for goes by its file's path. */
export function libraryTitle(file) {
  if (file?.title) return file.title;
  return stripExtension(String(file?.path || "").replace(/^\/[^/]+\//, "") || file?.name);
}

// A special or a short is one of its show's even without a number.
export function isEpisode(file) {
  const season = Number(file?.season);
  return season > 0 && (Number(file?.episode) > 0 || season === SPECIALS);
}

/** A show's special or short. */
export const isSpecial = (file) => Number(file?.season) === SPECIALS;

/** "Season 2", or "Specials" for a show's specials and shorts. */
export const seasonName = (season) => (Number(season) === SPECIALS ? "Specials" : `Season ${Number(season)}`);

/** How many seasons a show has, without its specials. */
export const seasonCount = (show) => show.seasons.filter((entry) => entry.season !== SPECIALS).length;

/** dotted joins the parts there are: "2021 · 2 seasons". */
export const dotted = (...parts) => parts.filter(Boolean).join(" · ");

export function shortCode(file) {
  if (isSpecial(file)) return "Special";
  return isEpisode(file) ? `S${Number(file.season)} · E${Number(file.episode)}` : "";
}

/** titleParts is the two lines a player shows: the show or movie, then the episode or year. */
export function titleParts(file) {
  return {
    title: libraryTitle(file),
    subtitle: isEpisode(file) ? dotted(shortCode(file), file.episodeTitle) : String(file?.year || ""),
  };
}

// "3", or "3–4" for a file that holds two episodes.
function episodeDigits(file) {
  const episode = Number(file?.episode) || 0;
  const end = Number(file?.episodeTo) || 0;
  return end > episode ? `${episode}–${end}` : String(episode || "");
}

/** "Episode 3", or "Special" */
export const episodeNumber = (file) => (isSpecial(file) ? "Special" : `Episode ${episodeDigits(file)}`.trim());

/** "3. The Name of It", or its number alone when it has no name. */
export function episodeName(file) {
  const number = isSpecial(file) ? "" : episodeDigits(file);
  const title = String(file?.episodeTitle || "").trim();
  if (title) return number ? `${number}. ${title}` : title;
  return episodeNumber(file);
}

// Pictures. Each is the address of one, or "" when there is none. The stamp
// is in the address so that a new picture is not shown from an old copy.

// A list shows the small copy of a picture, and a page of its own the whole
// one.

const picture = (path, stamp, small) => (path ? `${videoPosterUrl(path, small)}${stamp ? `&v=${stamp}` : ""}` : "");
const ownArt = (file, small) => picture(file?.poster, file?.posterStamp, small);
const seasonArt = (file, small) => picture(file?.seasonPoster, file?.seasonPosterStamp, small);
const coverArt = (file, small) => picture(file?.showPoster, file?.showPosterStamp, small);
const smallOf = (art) => (file) => art(file, true);

/** A wide still for an episode or movie: its own frame first, then posters. */
export const stillArt = (file) => ownArt(file) || seasonArt(file) || coverArt(file);

/** The same, small, for a row in a list. */
export const stillThumb = (file) => ownArt(file, true) || seasonArt(file, true) || coverArt(file, true);

/** A poster: the show's for an episode, and a movie's own. */
export const posterArt = (file) => (isEpisode(file) && (coverArt(file) || seasonArt(file))) || ownArt(file);

/** mediaDescription is what the lock screen and the media keys' panel show. */
export function mediaDescription(file) {
  if (!file?.path) return null;
  const title = libraryTitle(file);
  const artwork = posterArt(file);
  const code = episodeCode(file);
  if (!code) return { title, subtitle: String(file.year || ""), album: "", artwork };
  return { title: dotted(code, file.episodeTitle), subtitle: title, album: seasonName(file.season), artwork };
}

// Lengths, in seconds. The total is the probed duration, else the "30 min" it was looked up with.
function totalSeconds(file) {
  const duration = Number(file?.duration) || 0;
  if (duration > 0) return duration;
  const match = /(\d+)\s*min/i.exec(String(file?.runtime || ""));
  return match ? Number(match[1]) * 60 : 0;
}

const resumeSeconds = (file) => Math.max(0, Number(file?.resume) || 0);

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
  return `${Math.max(1, Math.round((total - resume) / 60))} min left`;
}

export function runtimeLabel(file) {
  const total = totalSeconds(file);
  if (!total) return "";
  const minutes = Math.round(total / 60);
  if (minutes < 60) return `${minutes} min`;
  const rest = minutes % 60;
  return `${Math.floor(minutes / 60)}h${rest ? ` ${rest}m` : ""}`;
}

const IN_LINE = { queued: "In line to convert", converting: "Converting now", paused: "Conversion paused" };

/** lineLabel says how far the conversion is that a library video is waiting for, or "". */
export const lineLabel = (file) => (inLine(file) ? IN_LINE[file.status] : "");

// Order.

const byEpisode = (a, b) =>
  (Number(a.season) || 0) - (Number(b.season) || 0) || (Number(a.episode) || 0) - (Number(b.episode) || 0);

const byTitle = (a, b) => compareTitles(a.title, b.title);

// The most recent resume point wins. Without timestamps (an older server)
// the furthest episode along is the best guess.
const watchedAt = (file) => Number(file.watchedAt) || 0;
const byLastWatched = (a, b) => watchedAt(b) - watchedAt(a) || byEpisode(b, a);

/**
 * inShelfOrder is the order Next and Previous follow: by title, then season
 * and episode, as the library shows it. The file names do not sort that way.
 */
export function inShelfOrder(files) {
  return files
    .map((file) => ({ file, title: libraryTitle(file) }))
    .sort((a, b) => byTitle(a, b) || byEpisode(a.file, b.file) || compareNames(a.file.path, b.file.path))
    .map(({ file }) => file);
}

export function sameShow(a, b) {
  return Number(a?.season) > 0 && Number(b?.season) > 0 && libraryTitle(a) === libraryTitle(b);
}

// The library.

const films = new WeakMap();

function filmOf(file) {
  let film = films.get(file);
  if (!film) {
    film = {
      kind: "movie",
      key: `movie:${file.path}`,
      title: libraryTitle(file),
      file,
      art: ownArt(file, true),
      year: Number(file.year) || 0,
      rating: shownRating(file),
    };
    films.set(file, film);
  }
  return film;
}

function makeShow(title, files) {
  const episodes = [...files].sort(byEpisode);
  const seasons = new Map();
  episodes.forEach((file) => {
    const season = Number(file.season);
    if (!seasons.has(season)) seasons.set(season, []);
    seasons.get(season).push(file);
  });
  const first = (value) => episodes.map(value).find(Boolean) || "";
  // An episode has a rating and a page at IMDb of its own. What is known about
  // the show is on one of them.
  const about = first((file) => file.show) || {};
  return {
    kind: "show",
    key: `show:${title}`,
    title,
    files,
    episodes,
    // Each season with its own poster, when one was found for it.
    seasons: [...seasons].map(([season, list]) => ({ season, episodes: list, art: list.map(smallOf(seasonArt)).find(Boolean) || "" })),
    art: first(smallOf(coverArt)) || first(smallOf(seasonArt)) || first(smallOf(ownArt)),
    year: Number(first((file) => Number(file.year) > 0 && file.year)) || 0,
    rating: shownRating(about),
    genre: String(first((file) => file.genre)).trim(),
    imdbId: about.imdbId || "",
    plot: about.plot || "",
    // The episode it was left at.
    current: episodes.filter(resumeSeconds).sort(byLastWatched)[0] || null,
  };
}

const sameFiles = (a, b) => a.length === b.length && a.every((file, i) => file === b[i]);

let knownShows = new Map();

/** groupLibrary builds the shelves: shows (with seasons) and movies. */
export function groupLibrary(files) {
  const movies = [];
  const titles = new Map();
  files.forEach((file) => {
    if (!isEpisode(file)) {
      movies.push(filmOf(file));
      return;
    }
    const title = libraryTitle(file);
    if (!titles.has(title)) titles.set(title, []);
    titles.get(title).push(file);
  });
  const shows = new Map();
  titles.forEach((list, title) => {
    const known = knownShows.get(title);
    shows.set(title, known && sameFiles(known.files, list) ? known : makeShow(title, list));
  });
  knownShows = shows;
  return { series: [...shows.values()].sort(byTitle), movies: movies.sort(byTitle) };
}

/**
 * continueWatching is one entry per show (its latest episode) plus movies
 * with a resume point, most recently watched first.
 */
export function continueWatching({ series, movies }, limit = 16) {
  return [
    ...series.filter((show) => show.current).map((show) => ({ key: show.key, show, file: show.current })),
    ...movies.filter(({ file }) => resumeSeconds(file)).map(({ key, file }) => ({ key, show: null, file })),
  ]
    .sort((a, b) => byLastWatched(a.file, b.file))
    .slice(0, limit);
}

/** The episodes of a show, or the one film, that a "Continue watching" card stands for. */
export const startedFiles = ({ show, file }) => (show ? show.episodes.filter(resumeSeconds) : [file]);

/** nextUp is the episode the show's play button opens: the one in progress, else the first. */
export const nextUp = (show) => show.current || show.episodes[0];

// What a search looks through, for each video.
const texts = new WeakMap();

function matches(file, query) {
  let text = texts.get(file);
  if (text === undefined) {
    text = [libraryTitle(file), file.episodeTitle, file.year, episodeCode(file), file.genre].join(" ").toLowerCase();
    texts.set(file, text);
  }
  return text.includes(query);
}

/**
 * searchLibrary finds the shows and movies of one kind ("all", "shows" or
 * "movies") that match, and the episodes that match by something other than
 * their show's name. `query` is in small letters.
 */
export function searchLibrary({ series, movies }, kind, query) {
  const shows = [];
  const episodes = [];
  series.forEach((show) => {
    const named = !query || show.title.toLowerCase().includes(query);
    const found = named ? [] : show.episodes.filter((file) => matches(file, query));
    if (named || found.length) shows.push(show);
    episodes.push(...found);
  });
  const items = [
    ...(kind === "movies" ? [] : shows),
    ...(kind === "shows" ? [] : query ? movies.filter(({ file }) => matches(file, query)) : movies),
  ];
  return { items: kind === "all" ? items.sort(byTitle) : items, episodes: episodes.slice(0, 24) };
}

/**
 * pickAtRandom draws a title first and then, for a show, one of its episodes,
 * so a long show is no likelier than a film.
 */
export function pickAtRandom(files) {
  const titles = new Map();
  files.forEach((file) => {
    const title = libraryTitle(file);
    if (!titles.has(title)) titles.set(title, []);
    titles.get(title).push(file);
  });
  const draw = (list) => list[Math.floor(Math.random() * list.length)];
  return files.length ? draw(draw([...titles.values()])) : null;
}
