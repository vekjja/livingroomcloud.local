// The music on the device: every song with what its tags say, and what the
// household made of them: liked songs, playlists and what was played last.

import { apiJson, mediaUrl } from "./api";
import { polled } from "./polled";

/** The songs: { root, songs, looked, reading, found, read }. */
export const liveSongs = polled("/api/music", "the music");

/** What is kept about them: { liked, playlists, recent }. */
export const liveKept = polled("/api/music/kept", "the playlists");

/** The address of a cover, by the name a song gives for it. `small` is the size a list shows. */
export const coverUrl = (cover, small) => (cover ? mediaUrl("/api/music/cover", { id: cover, size: small ? "small" : "" }) : "");

// A change is followed by a look at what is kept, so that it shows.
async function change(path, json) {
  const answer = await apiJson(`/api/music/${path}`, { json, fallback: "Could not save that" });
  await liveKept.refresh().catch(() => {});
  return answer;
}

export const likeSong = (path, liked) => change("like", { path, liked });

// The words of each song that was asked about, in this page.
const lyricsOf = new Map();

/**
 * fetchLyrics answers with the words of a song: { text, lines, instrumental,
 * from }. `lines` has them with the time each is sung at, in milliseconds,
 * when that is known. A song with no words to be found answers with nothing
 * in it. The first look may ask the web, and takes a moment.
 */
export function fetchLyrics(path) {
  if (!lyricsOf.has(path)) {
    if (lyricsOf.size > 200) lyricsOf.clear();
    const asked = apiJson("/api/music/lyrics", { query: { path }, fallback: "Could not look for the lyrics", timeoutMs: 40000 });
    // One that could not be asked is asked again the next time.
    asked.catch(() => lyricsOf.delete(path));
    lyricsOf.set(path, asked);
  }
  return lyricsOf.get(path);
}
/** notePlayed tells the device a song was listened to. Nobody waits for it. */
export const notePlayed = (path) => change("played", { path }).catch(() => {});
/** newPlaylist answers with the playlist it made. `songs` are paths. */
export const newPlaylist = (name, songs = []) => change("playlists", { name, songs }).then((answer) => answer.playlist);
export const renamePlaylist = (id, name) => change("playlists/rename", { id, name });
export const deletePlaylist = (id) => change("playlists/delete", { id });
/** addToPlaylist answers with how many of the songs were not on it yet. */
export const addToPlaylist = (id, songs) => change("playlists/add", { id, songs }).then((answer) => answer.added || 0);
export const removeFromPlaylist = (id, song) => change("playlists/remove", { id, song });
/** arrangePlaylist puts the songs of a playlist in the order of `songs`, which are paths. */
export const arrangePlaylist = (id, songs) => change("playlists/arrange", { id, songs });

// A change to the songs themselves is followed by a look at them too.
async function changeSongs(path, json, fallback) {
  // Deleting a big album from a slow drive takes a while.
  const answer = await apiJson(`/api/music/${path}`, { json, fallback, timeoutMs: 0 });
  await Promise.all([liveSongs.refresh(), liveKept.refresh()]).catch(() => {});
  return answer;
}

/** renameSongs puts right what songs are called. `to` is { title, artist, album, year }, of which what is empty stays. */
export const renameSongs = (songs, to) => changeSongs("rename", { songs, ...to }, "Could not change the names");
/** deleteSongs deletes the files for good. It answers with how many. */
export const deleteSongs = (songs) => changeSongs("delete", { songs }, "Could not delete the music").then((answer) => answer.deleted || 0);
