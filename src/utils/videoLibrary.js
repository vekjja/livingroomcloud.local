// The server converts videos the browser cannot play. These calls list that
// queue and build the stream URL for a video that is ready.

import { getApiUrl, getFetchOptions } from "./api";
import { getAuthToken } from "./auth";

export async function fetchVideos() {
  const res = await fetch(`${getApiUrl()}/api/videos`, getFetchOptions());
  if (!res.ok) throw new Error(`Could not list videos (${res.status})`);
  const body = await res.json();
  return { items: Array.isArray(body?.items) ? body.items : [], ffmpeg: Boolean(body?.ffmpeg) };
}

export async function retryVideo(path) {
  const query = new URLSearchParams({ path });
  const res = await fetch(
    `${getApiUrl()}/api/videos/retry?${query}`,
    getFetchOptions({ method: "POST" })
  );
  if (!res.ok) throw new Error(`Could not retry (${res.status})`);
}

// A <video> element cannot send headers, so the token rides in the query.
export function videoPosterUrl(path) {
  const query = new URLSearchParams({ path });
  const token = getAuthToken();
  if (token) query.set("token", token);
  return `${getApiUrl()}/api/videos/poster?${query}`;
}

export function videoStreamUrl(path) {
  const query = new URLSearchParams({ path });
  const token = getAuthToken();
  if (token) query.set("token", token);
  return `${getApiUrl()}/api/videos/stream?${query}`;
}

export function underRoot(item, root) {
  const base = String(root || "").replace(/\/+$/, "").toLowerCase();
  return !base || String(item?.path || "").toLowerCase().startsWith(`${base}/`);
}
