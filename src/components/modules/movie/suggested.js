// Which suggestions are in the library.

import { plainName } from "../../../utils/suggestions";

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

/** notInLibrary is the suggestions that are not on the device. */
export function notInLibrary(library, suggestions, most) {
  const find = findIn(library);
  return suggestions.filter((suggestion) => !find(suggestion)).slice(0, most);
}

/**
 * placeSimilar sorts what is like one thing into `here`, [{ item, because }] of
 * what is in the library, and `away`, what is not.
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
