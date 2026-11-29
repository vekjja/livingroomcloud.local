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

export async function deleteVideo(path) {
  const query = new URLSearchParams({ path });
  const res = await fetch(
    `${getApiUrl()}/api/videos/delete?${query}`,
    getFetchOptions({ method: "POST" })
  );
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || "Could not delete the video");
}

export async function retryVideo(path) {
  const query = new URLSearchParams({ path });
  const res = await fetch(
    `${getApiUrl()}/api/videos/retry?${query}`,
    getFetchOptions({ method: "POST" })
  );
  if (!res.ok) throw new Error(`Could not retry (${res.status})`);
}

export async function pauseVideo(path) {
  return controlConversion(path, "pause");
}

export async function resumeVideo(path) {
  return controlConversion(path, "resume");
}

export async function prioritizeVideo(path, direction) {
  const query = new URLSearchParams({ path, direction });
  const res = await fetch(
    `${getApiUrl()}/api/videos/priority?${query}`,
    getFetchOptions({ method: "POST" })
  );
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || "Could not change the conversion order");
}

async function controlConversion(path, action) {
  const query = new URLSearchParams({ path });
  const res = await fetch(
    `${getApiUrl()}/api/videos/${action}?${query}`,
    getFetchOptions({ method: "POST" })
  );
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `Could not ${action}`);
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

export function episodeCode(file) {
  const season = Number(file?.season) || 0;
  const episode = Number(file?.episode) || 0;
  if (season <= 0 || episode <= 0) return "";
  const code = `S${String(season).padStart(2, "0")}E${String(episode).padStart(2, "0")}`;
  const end = Number(file?.episodeTo) || 0;
  if (end > episode) return `${code}–E${String(end).padStart(2, "0")}`;
  return code;
}

export function shownRating(file) {
  const rating = String(file?.rating || "").trim();
  if (!rating || rating.toUpperCase() === "N/A") return "";
  return rating;
}

export function imdbUrl(id) {
  const imdb = String(id || "").trim();
  if (!/^tt\d+$/.test(imdb)) return "";
  return `https://www.imdb.com/title/${imdb}/`;
}
