// The music on the device: every song with what its tags say, and what the
// household made of them: liked songs, playlists and what was played last.

import { apiJson, apiRequest, mediaUrl } from "./api";
import { createLive } from "./live";

// polled keeps one answer current. Each request carries the tag of the
// answer already in hand, and the server answers 304 with no body while
// nothing has changed. The same answer is then the same object, which
// renders nothing. Everybody shares it and must not change it.
function polled(path, what) {
  let known = null;
  return createLive(async () => {
    const res = await apiRequest(path, {
      timeoutMs: 30000,
      headers: known?.tag ? { "If-None-Match": known.tag } : undefined,
    });
    if (res.status !== 304 || !known) {
      if (!res.ok) throw new Error(`Could not read ${what} (${res.status})`);
      known = { tag: res.headers.get("ETag") || "", body: await res.json() };
    }
    return known.body;
  });
}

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
/** notePlayed tells the device a song was listened to. Nobody waits for it. */
export const notePlayed = (path) => change("played", { path }).catch(() => {});
/** newPlaylist answers with the playlist it made. `songs` are paths. */
export const newPlaylist = (name, songs = []) => change("playlists", { name, songs }).then((answer) => answer.playlist);
export const renamePlaylist = (id, name) => change("playlists/rename", { id, name });
export const deletePlaylist = (id) => change("playlists/delete", { id });
/** addToPlaylist answers with how many of the songs were not on it yet. */
export const addToPlaylist = (id, songs) => change("playlists/add", { id, songs }).then((answer) => answer.added || 0);
export const removeFromPlaylist = (id, song) => change("playlists/remove", { id, song });
