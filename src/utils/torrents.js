import { apiJson } from "./api";
import { createLive, steady } from "./live";

// A finished download leaves the list, and so does one the user removes.
// The ones removed from this browser are kept here to tell the two apart.
const removedHere = new Set();

export function removedByUser(hash) {
  return removedHere.has(String(hash || "").toLowerCase());
}

function markRemoved(hash, on = true) {
  const key = String(hash || "").toLowerCase();
  if (!key) return;
  if (on) removedHere.add(key);
  else removedHere.delete(key);
}

const same = steady();

async function askForTorrents() {
  const body = await apiJson("/api/torrents", { timeoutMs: 20000, fallback: "Could not list downloads" }).catch((err) => {
    // qBittorrent is not answering. The server says so in the usual shape.
    if (err.status === 502) return err.body;
    throw err;
  });
  return same({
    configured: Boolean(body.configured),
    items: Array.isArray(body.items) ? body.items : [],
    error: body.error || "",
  });
}

/**
 * The downloads: { configured, items, error }. The toolbar, the search and
 * the downloads window all watch this one list.
 */
export const liveTorrents = createLive(askForTorrents);

// qBittorrent answers these, some of them only after it has reached the
// internet, so they take as long as they take.
const post = (action, json, fallback) => apiJson(`/api/torrents/${action}`, { json, fallback, timeoutMs: 0 });

// fetchTorrentFiles lists the files of one download in the order they are
// in it: { name, size, progress, skipped }.
export async function fetchTorrentFiles(hash) {
  const body = await apiJson("/api/torrents/files", {
    query: { hash },
    timeoutMs: 20000,
    fallback: "Could not list the files",
  });
  return Array.isArray(body.files) ? body.files : [];
}

export const searchTorrents = (query) => post("search", { query }, "qBittorrent could not search");

export const torrentSearchResults = (id) =>
  apiJson("/api/torrents/search", { query: { id }, timeoutMs: 20000, fallback: "qBittorrent could not search" });

export async function controlTorrent(hash, action) {
  if (action === "remove") markRemoved(hash);
  try {
    await post("control", { hash, action }, "Could not update the download");
  } catch (err) {
    if (action === "remove") markRemoved(hash, false);
    throw err;
  }
}

// direction is "up", "down", or "top", or "before" to put the download
// right ahead of the one with the hash `before` (last when that is empty).
export const prioritizeTorrent = (hash, direction, before = "") =>
  post("priority", { hash, direction, before }, "Could not change the download order");

export const stageTorrent = (url) => post("stage", { url }, "Could not read the torrent");

// dir is where the files are saved: a library by its short name, such as
// "/Videos", or the path of a folder picked in the file browser.
export const beginTorrent = (hash, dir, files) => post("begin", { hash, dir, files }, "Could not start the download");

export function discardTorrent(hash) {
  markRemoved(hash);
  return post("discard", { hash }, "Could not cancel the download");
}
