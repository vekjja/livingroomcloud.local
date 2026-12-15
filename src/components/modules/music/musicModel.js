// What the music window shows, worked out from the list of songs: albums,
// artists, playlists, and what a search finds.

import { compareNames, compareTitles } from "../../../utils/format";

/** Who a song is by that does not say. */
export const UNKNOWN = "Unknown artist";
const VARIOUS = /^various( artists)?$/i;

// The folder of the song's album, which each disc may have a folder in.
const DISC_FOLDER = /(.)\/(?:disc|disk|cd)[\s._-]*\d{1,2}(?:\D[^/]*)?$/i;
const folderOf = (path) => path.slice(0, path.lastIndexOf("/")).replace(DISC_FOLDER, "$1");

// A song as the server sent it stays the same object for as long as the
// server says the same about it, so a row that shows it has nothing to draw.
let known = new Map();

function keep(raw) {
  const text = JSON.stringify(raw);
  const before = known.get(raw.path);
  if (before?.text === text) return before;
  const artist = raw.artist || UNKNOWN;
  // Who the song is filed under: the artist of its album, when the album
  // names one.
  const by = raw.albumArtist && !VARIOUS.test(raw.albumArtist) ? raw.albumArtist : artist;
  const song = {
    ...raw,
    artist,
    by,
    name: raw.path.slice(raw.path.lastIndexOf("/") + 1),
    // Songs of one album agree on its name, and on its artist or else on
    // the folder they are in.
    albumKey: raw.album ? `${raw.album.toLowerCase()}\n${(raw.albumArtist || folderOf(raw.path)).toLowerCase()}` : "",
    text: `${raw.title} ${artist} ${raw.album || ""}`.toLowerCase(),
  };
  return { text, song };
}

const discOf = (song) => song.disc || 1;

const inAlbumOrder = (a, b) => discOf(a) - discOf(b) || (a.track || 0) - (b.track || 0) || compareNames(a.path, b.path);

const sum = (songs) => songs.reduce((total, song) => total + (song.durationMs || 0), 0);

function album(key, songs) {
  songs.sort(inAlbumOrder);
  const [first] = songs;
  const one = songs.every((song) => song.artist === first.artist);
  // The album's artist, when the songs that name one name the same one. An
  // album whose songs are all by one artist and only some of which name
  // another, as "Soundtrack", goes by the one they are by.
  const names = new Set(songs.map((song) => (song.albumArtist || "").toLowerCase()).filter(Boolean));
  const all = songs.every((song) => song.albumArtist);
  const named = names.size === 1 && (all || !one) ? songs.find((song) => song.albumArtist).albumArtist : "";
  return {
    kind: "album",
    key,
    title: first.album,
    artist: named || (one ? first.artist : "Various artists"),
    // The one artist it is by, if there is one.
    by: named && !VARIOUS.test(named) ? named : one ? first.artist : "",
    year: Math.max(0, ...songs.map((song) => song.year || 0)),
    cover: songs.find((song) => song.cover)?.cover || "",
    added: Math.max(...songs.map((song) => song.modified || 0)),
    genre: songs.find((song) => song.genre)?.genre || "",
    // Its page in the store, when the store was asked about it.
    link: songs.find((song) => song.link)?.link || "",
    songs,
    text: `${first.album} ${named || first.artist}`.toLowerCase(),
  };
}

// How many letters have to be changed, added or taken out to make one word
// of another.
function distance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const next = [i];
    for (let j = 1; j <= b.length; j += 1) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}

const SMALL_WORDS = new Set(["the", "and", "feat", "with", "von", "van", "los", "las"]);
const wordsOf = (name) => name.split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 2 && !SMALL_WORDS.has(word));

/**
 * alike says whether two artists' names are one artist's, written twice:
 * "Carrie Underwood" and "Carry Underwood", "Ella & Louis" and "Ella
 * Fitzgerald & Louis Armstrong", "Vybz Kartel" and "Vybes Cartel". They
 * share a word, or are a few letters apart. The names are in small letters.
 */
function alike(a, b) {
  const [first, second] = [wordsOf(a), wordsOf(b)];
  if (first.some((word) => second.includes(word))) return true;
  const [x, y] = [first.join(""), second.join("")];
  return Boolean(x && y) && distance(x, y) <= Math.round(Math.max(x.length, y.length) * 0.3);
}

/**
 * joinInFolders makes one album of the songs in one folder that name one
 * album, where their tags do not agree on whose album it is: a compilation
 * whose songs each name their own artist as the album's, as many do, or an
 * album whose songs name its artist in more than one way. Two artists in
 * one folder may each have an album of one name, as two "Greatest Hits",
 * and those stay apart, unless the two are one artist written twice.
 * @param {Map<string, Object[]>} merged - The songs of each album.
 * @param {Map<string, string[]>} keysOf - The keys each album goes by.
 */
function joinInFolders(merged, keysOf) {
  // The albums that have songs in each folder, by name. One album can have
  // songs in two folders, and is then looked at in both.
  const shelves = new Map();
  merged.forEach((list, same) => {
    const name = list[0].album.toLowerCase();
    new Set(list.map((song) => folderOf(song.path))).forEach((folder) => {
      const at = `${name}\n${folder}`;
      shelves.set(at, [...(shelves.get(at) || []), same]);
    });
  });
  // Which album each one becomes a part of.
  const into = new Map();
  const whole = (same) => {
    while (into.has(same)) same = into.get(same);
    return same;
  };
  const artists = (list) => [...new Set(list.map((song) => song.artist.toLowerCase()))];
  shelves.forEach((sames) => {
    if (sames.length < 2) return;
    const two = artists(sames.flatMap((same) => merged.get(same)));
    if (two.length === 2 && !alike(two[0], two[1]) && sames.every((same) => artists(merged.get(same)).length === 1)) return;
    const first = whole(sames[0]);
    sames.slice(1).forEach((same) => {
      const other = whole(same);
      if (other !== first) into.set(other, first);
    });
  });
  [...into.keys()].forEach((same) => {
    const first = whole(same);
    merged.set(first, [...merged.get(first), ...merged.get(same)]);
    keysOf.set(first, [...keysOf.get(first), ...keysOf.get(same)]);
    merged.delete(same);
    keysOf.delete(same);
  });
}

/**
 * readSongs makes the library of what the server lists: `songs` by title,
 * `byPath`, `albums` by title and `artists` by name.
 */
export function readSongs(listed) {
  const next = new Map();
  const songs = (listed?.songs || []).map((raw) => {
    const entry = keep(raw);
    next.set(raw.path, entry);
    return entry.song;
  });
  known = next;

  // A song that was moved to a drive is also found by the path it had, which a
  // queue may still know it by.
  const byPath = new Map([...songs.filter((song) => song.was).map((song) => [song.was, song]), ...songs.map((song) => [song.path, song])]);
  const grouped = new Map();
  const people = new Map();
  songs.forEach((song) => {
    if (song.albumKey) grouped.set(song.albumKey, [...(grouped.get(song.albumKey) || []), song]);
    const key = song.by.toLowerCase();
    if (!people.has(key)) people.set(key, { kind: "artist", key, name: song.by, songs: [], albums: [] });
    people.get(key).songs.push(song);
  });
  // Songs of one album that do not agree on how they name it, as a loose
  // song the store placed and a folder of tagged ones, are one album when
  // the name and the artist come out the same.
  const merged = new Map();
  const keysOf = new Map();
  [...grouped].forEach(([key, list]) => {
    const { title, artist, by } = album(key, list);
    const same = by ? `${title}\n${artist}`.toLowerCase() : key;
    merged.set(same, [...(merged.get(same) || []), ...list]);
    keysOf.set(same, [...(keysOf.get(same) || []), key]);
  });
  joinInFolders(merged, keysOf);
  const byAlbum = new Map();
  const albums = [...merged]
    .map(([same, list]) => {
      const entry = album(keysOf.get(same)[0], list);
      keysOf.get(same).forEach((key) => byAlbum.set(key, entry));
      return entry;
    })
    .sort((a, b) => compareTitles(a.title, b.title));
  const artists = [...people.values()].sort((a, b) => compareTitles(a.name, b.name));
  artists.forEach((artist) => {
    artist.songs.sort((a, b) => compareTitles(a.title, b.title));
    artist.albums = [...new Set(artist.songs.map((song) => byAlbum.get(song.albumKey)).filter(Boolean))].sort((a, b) => b.year - a.year || compareTitles(a.title, b.title));
    artist.cover = artist.albums.find((entry) => entry.cover)?.cover || artist.songs.find((song) => song.cover)?.cover || "";
    artist.genre = artist.songs.find((song) => song.genre)?.genre || "";
    artist.link = artist.songs.find((song) => song.artistLink && song.artist === artist.name)?.artistLink || "";
    artist.text = artist.name.toLowerCase();
  });
  songs.sort((a, b) => compareTitles(a.title, b.title));
  return {
    root: listed?.root || "/Music",
    looked: Boolean(listed?.looked),
    reading: Boolean(listed?.reading),
    found: listed?.found || 0,
    read: listed?.read || 0,
    songs,
    byPath,
    albums,
    byAlbum,
    artists,
    byArtist: new Map(artists.map((artist) => [artist.key, artist])),
  };
}

const NOTHING = { liked: [], playlists: [], recent: [] };

/**
 * readKept joins what is kept with the songs it is about. A song that has
 * gone from the folder is left out until it is back.
 */
export function readKept(kept, library) {
  const { liked, playlists, recent } = kept || NOTHING;
  const here = (paths) => paths.map((path) => library.byPath.get(path)).filter(Boolean);
  const likedPaths = new Set(liked);
  return {
    likedPaths,
    liked: { kind: "liked", key: "liked", title: "Liked Songs", songs: here(liked) },
    playlists: playlists.map((list) => {
      const songs = here(list.songs);
      return {
        kind: "playlist",
        key: list.id,
        id: list.id,
        title: list.name,
        songs,
        // Up to four different covers, for the picture of the playlist.
        covers: [...new Set(songs.map((song) => song.cover).filter(Boolean))].slice(0, 4),
        text: list.name.toLowerCase(),
      };
    }),
    recent: recent.map((played) => library.byPath.get(played.path)).filter(Boolean),
  };
}

/** The discs of an album, of its songs in order: { disc, from, songs }, where `from` is the place of its first song on the album. */
export function discsOf(songs) {
  const discs = [];
  songs.forEach((song, from) => {
    const last = discs[discs.length - 1];
    if (last?.disc === discOf(song)) last.songs.push(song);
    else discs.push({ disc: discOf(song), from, songs: [song] });
  });
  return discs;
}

/** The albums that arrived last, the latest first. */
export const lastAdded = (library, most) => [...library.albums].sort((a, b) => b.added - a.added).slice(0, most);

const inOrder = (albums) => [...albums].sort((a, b) => a.year - b.year || compareTitles(a.title, b.title));

const listOf = (item, songs = item.songs) => ({ songs, source: { kind: item.kind, key: item.key, label: item.title || item.name } });

/**
 * whatFollows is the list to go on with when the last song of one is over:
 * after an album the artist's next one, after the last of those the next
 * artist, and after a playlist the next playlist. It goes round at the end of
 * the library, so that music only stops when it is stopped.
 * @param {Object} library - What readSongs made.
 * @param {Object} kept - What readKept made.
 * @param {{kind: string, key: string}} source - What was played.
 * @param {Object} [last] - The song it ended with.
 * @returns {{songs: Object[], source: Object}|null}
 */
export function whatFollows(library, kept, source, last) {
  const after = (list, item) => list[(list.indexOf(item) + 1) % list.length];
  const nextArtist = (artist) => {
    const next = after(library.artists, artist);
    if (!next) return null;
    const [first] = inOrder(next.albums);
    return first ? listOf(first) : listOf(next);
  };
  if (source?.kind === "songs") return library.songs.length ? { songs: library.songs, source } : null;
  if (source?.kind === "artist") {
    const next = after(library.artists, library.byArtist.get(source.key));
    return next ? listOf(next) : null;
  }
  if (source?.kind === "playlist") {
    const lists = kept.playlists.filter((list) => list.songs.length);
    const next = after(lists, lists.find((list) => list.key === source.key));
    if (next && next.key !== source.key) return listOf(next);
  }
  // An album, or a song that was found some other way: on from its album.
  const album = (source?.kind === "album" && library.byAlbum.get(source.key)) || library.byAlbum.get(last?.albumKey);
  const artist = library.byArtist.get(String(album?.by || last?.by || "").toLowerCase());
  if (!artist) return album ? listOf(after(library.albums, album)) : library.artists.length ? nextArtist() : null;
  const albums = inOrder(artist.albums);
  const next = album && albums[albums.indexOf(album) + 1];
  return next && albums.includes(album) ? listOf(next) : nextArtist(artist);
}

/** searchMusic finds what has every word of the query in it. */
export function searchMusic(library, kept, query) {
  const words = query.split(/\s+/).filter(Boolean);
  const has = (item) => words.every((word) => item.text.includes(word));
  return {
    songs: library.songs.filter(has),
    albums: library.albums.filter(has),
    artists: library.artists.filter(has),
    playlists: kept.playlists.filter(has),
  };
}

/** "3:07", or "1:02:45" for the rare song over an hour. */
export function songLength(ms) {
  if (!(ms > 0)) return "";
  const seconds = Math.round(ms / 1000);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = String(seconds % 60).padStart(2, "0");
  return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${rest}` : `${minutes}:${rest}`;
}

/** "42 min" or "1 hr 12 min": how long a list of songs plays. */
export function playTime(songs) {
  const minutes = Math.round(sum(songs) / 60000);
  if (!minutes) return "";
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} hr ${minutes % 60} min`;
}

/** A copy of the list in a random order. */
export function shuffled(list) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}
