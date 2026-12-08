// Which suggestions are in the music library, and what the library itself has
// that goes with what was played.

import { plainName } from "../../../utils/suggestions";

const recentOnes = (kept) => {
  const artists = new Set();
  const albums = new Set();
  kept.recent.forEach((song) => {
    artists.add(song.by.toLowerCase());
    if (song.albumKey) albums.add(song.albumKey);
  });
  return { artists, albums };
};

const namesOf = (library) => {
  const artists = new Map(library.artists.map((artist) => [plainName(artist.name), artist]));
  const albums = new Map(library.albums.map((album) => [`${plainName(album.artist)}\n${plainName(album.title)}`, album]));
  return ({ kind, title, artist }) => (kind === "artist" ? artists.get(plainName(title)) : albums.get(`${plainName(artist)}\n${plainName(title)}`));
};

// Albums that have not been played lately, of artists and of kinds that have.
function toTaste(library, kept, most) {
  const { artists, albums } = recentOnes(kept);
  const kinds = new Map();
  kept.recent.forEach((song, i) => song.genre && kinds.set(song.genre.toLowerCase(), (kinds.get(song.genre.toLowerCase()) || 0) + 0.97 ** i));
  return library.albums
    .filter((album) => !album.songs.some((song) => albums.has(song.albumKey)))
    .map((album) => ({ album, score: (artists.has(album.by.toLowerCase()) ? 2 : 0) + Math.log1p(kinds.get(album.genre.toLowerCase()) || 0) }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, most)
    .map(({ album }) => album);
}

/**
 * placeMusic sorts suggestions into `here`, artists and albums of the library
 * that have not been played lately, and `away`, albums that are not on the
 * device. Where the suggestions leave room, `here` is filled with what else is
 * to the taste of whoever listens.
 */
export function placeMusic(library, kept, suggestions, most) {
  const find = namesOf(library);
  const { artists, albums } = recentOnes(kept);
  const here = new Set();
  const away = [];
  suggestions.forEach((suggestion) => {
    const item = find(suggestion);
    if (item) {
      const played = item.kind === "artist" ? artists.has(item.key) : item.songs.some((song) => albums.has(song.albumKey));
      if (!played) here.add(item);
    } else if (suggestion.kind === "album") {
      away.push(suggestion);
    }
  });
  toTaste(library, kept, most).forEach((album) => here.size < most && here.add(album));
  return { here: [...here].slice(0, most), away: away.slice(0, most) };
}

/** placeLike sorts what is like an artist: who of them is in the library, and who is not. */
export function placeLike(library, suggestions, most) {
  const find = namesOf(library);
  const here = [];
  const away = [];
  suggestions.forEach((suggestion) => {
    const item = find(suggestion);
    if (item && suggestion.kind === "artist") here.push(item);
    else if (!item) away.push(suggestion);
  });
  return { here: here.slice(0, most), away: away.slice(0, most) };
}
