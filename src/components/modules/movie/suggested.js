// Which suggestions are in the library, and what the library itself has that
// goes with what was watched.

import { plainName } from "../../../utils/suggestions";

const startedShow = (show) => Boolean(show.current) || show.episodes.some((file) => file.watched);
const started = (item) => (item.file ? Boolean(item.file.watched || item.file.resume) : startedShow(item));
const lastWatched = (item) => Math.max(0, ...(item.file ? [item.file] : item.episodes).map((file) => (file.watched || file.resume ? Number(file.watchedAt) || 0 : 0)));

/** findIn looks a suggestion up in the library. It answers with the movie or the show, or undefined. */
function findIn(library) {
  const movies = new Map();
  library.movies.forEach((item) => {
    const name = plainName(item.title);
    movies.set(name, [...(movies.get(name) || []), item]);
  });
  const shows = new Map(library.series.map((show) => [plainName(show.title), show]));
  return ({ kind, title, year, season }) => {
    const name = plainName(title);
    if (kind === "show") return shows.get(name);
    if (kind === "season") return shows.get(name)?.seasons.some((entry) => entry.season === season) ? shows.get(name) : undefined;
    // Two lists can be a year apart about when a film came out.
    return (movies.get(name) || []).find((item) => !item.year || !year || Math.abs(item.year - year) <= 1);
  };
}

const genresOf = (item) =>
  String(item.file ? item.file.genre : item.genre || "")
    .split(",")
    .map((genre) => genre.trim().toLowerCase())
    .filter(Boolean);

// What has not been started and is of the kinds that were watched lately, the
// best of it first.
function toTaste(library, most) {
  const all = [...library.movies, ...library.series];
  const taste = new Map();
  all
    .filter(started)
    .sort((a, b) => lastWatched(b) - lastWatched(a))
    .slice(0, 20)
    .forEach((item, i) => genresOf(item).forEach((genre) => taste.set(genre, (taste.get(genre) || 0) + 0.9 ** i)));
  if (!taste.size) return [];
  return all
    .filter((item) => !started(item))
    .map((item) => {
      const genres = genresOf(item);
      const liking = genres.reduce((sum, genre) => sum + (taste.get(genre) || 0), 0) / Math.sqrt(genres.length || 1);
      return { item, score: liking * (1 + (Number(item.rating) || 6) / 10) };
    })
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, most)
    .map(({ item }) => ({ item, because: "" }));
}

/**
 * placeVideos sorts suggestions into `here`, [{ item, because }] of what is in
 * the library and has not been started, and `away`, what is not on the device.
 * Where the suggestions leave room, `here` is filled with what else is to the
 * taste of whoever watches.
 */
export function placeVideos(library, suggestions, most) {
  const find = findIn(library);
  const here = [];
  const away = [];
  const placed = new Set();
  suggestions.forEach((suggestion) => {
    const item = find(suggestion);
    if (!item) away.push(suggestion);
    else if (!started(item) && !placed.has(item)) {
      placed.add(item);
      here.push({ item, because: suggestion.because });
    }
  });
  toTaste(library, most * 2).forEach((entry) => {
    if (!placed.has(entry.item) && here.length < most) here.push(entry);
  });
  return { here: here.slice(0, most), away: away.slice(0, most) };
}

/**
 * placeSimilar sorts what is like one thing the same way. What was watched
 * already is among it, as somebody who looks at a film may want to see the
 * one before it again.
 */
export function placeSimilar(library, suggestions, most) {
  const find = findIn(library);
  const here = new Set();
  const away = [];
  suggestions.forEach((suggestion) => {
    const item = find(suggestion);
    if (item) here.add(item);
    else away.push(suggestion);
  });
  return { here: [...here].slice(0, most).map((item) => ({ item, because: "" })), away: away.slice(0, most) };
}
