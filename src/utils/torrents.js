import { getApiUrl, getFetchOptions } from "./api";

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

export async function fetchTorrents(dir) {
  const query = new URLSearchParams();
  if (dir) query.set("dir", dir);
  const res = await fetch(`${getApiUrl()}/api/torrents?${query}`, getFetchOptions());
  const body = await res.json().catch(() => ({}));
  if (!res.ok && res.status !== 502) {
    throw new Error(body.error || `Could not list downloads (${res.status})`);
  }
  return {
    configured: Boolean(body.configured),
    items: Array.isArray(body.items) ? body.items : [],
    error: body.error || "",
  };
}

// fetchTorrentFiles lists the files of one download in the order they are
// in it: { name, size, progress, skipped }.
export async function fetchTorrentFiles(hash) {
  const query = new URLSearchParams({ hash });
  const res = await fetch(`${getApiUrl()}/api/torrents/files?${query}`, getFetchOptions());
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || "Could not list the files");
  return Array.isArray(body.files) ? body.files : [];
}

export async function searchTorrents(query) {
  const res = await fetch(
    `${getApiUrl()}/api/torrents/search`,
    getFetchOptions({
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query }),
    })
  );
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || "qBittorrent could not search");
  return body;
}

export async function torrentSearchResults(id) {
  const query = new URLSearchParams({ id: String(id) });
  const res = await fetch(`${getApiUrl()}/api/torrents/search?${query}`, getFetchOptions());
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || "qBittorrent could not search");
  return body;
}

export async function controlTorrent(hash, action) {
  if (action === "remove") markRemoved(hash);
  const res = await fetch(
    `${getApiUrl()}/api/torrents/control`,
    getFetchOptions({
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ hash, action }),
    })
  );
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (action === "remove") markRemoved(hash, false);
    throw new Error(body.error || "Could not update the download");
  }
}

// direction is "up", "down", or "top", or "before" to put the download
// right ahead of the one with the hash `before` (last when that is empty).
export async function prioritizeTorrent(hash, direction, before = "") {
  const res = await fetch(
    `${getApiUrl()}/api/torrents/priority`,
    getFetchOptions({
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ hash, direction, before }),
    })
  );
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || "Could not change the download order");
}

export async function stageTorrent(url) {
  const res = await fetch(
    `${getApiUrl()}/api/torrents/stage`,
    getFetchOptions({
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url }),
    })
  );
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || "Could not read the torrent");
  return body;
}

// dir is where the files are saved: a library by its short name, such as
// "/Videos", or the path of a folder picked in the file browser.
export async function beginTorrent(hash, dir, files) {
  const res = await fetch(
    `${getApiUrl()}/api/torrents/begin`,
    getFetchOptions({
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ hash, dir, files }),
    })
  );
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || "Could not start the download");
}

export async function discardTorrent(hash) {
  markRemoved(hash);
  const res = await fetch(
    `${getApiUrl()}/api/torrents/discard`,
    getFetchOptions({
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ hash }),
    })
  );
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || "Could not cancel the download");
  }
}

export async function addTorrent(url, dir) {
  const res = await fetch(
    `${getApiUrl()}/api/torrents/add`,
    getFetchOptions({
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url, dir }),
    })
  );
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || "Could not start the download");
}
