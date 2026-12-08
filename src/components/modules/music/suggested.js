// Which suggestions are in the music library.

import { plainName } from "../../../utils/suggestions";

const namesOf = (library) => {
  const artists = new Map(library.artists.map((artist) => [plainName(artist.name), artist]));
  const albums = new Map(library.albums.map((album) => [`${plainName(album.artist)}\n${plainName(album.title)}`, album]));
  return ({ kind, title, artist }) => (kind === "artist" ? artists.get(plainName(title)) : albums.get(`${plainName(artist)}\n${plainName(title)}`));
};

/** notInLibrary is the albums among the suggestions that are not on the device. */
export function notInLibrary(library, suggestions, most) {
  const find = namesOf(library);
  return suggestions.filter((suggestion) => suggestion.kind === "album" && !find(suggestion)).slice(0, most);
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
