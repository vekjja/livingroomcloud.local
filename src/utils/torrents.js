import { getApiUrl, getFetchOptions } from "./api";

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

export async function prioritizeTorrent(hash, direction) {
  const res = await fetch(
    `${getApiUrl()}/api/torrents/priority`,
    getFetchOptions({
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ hash, direction }),
    })
  );
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || "Could not change the download order");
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
