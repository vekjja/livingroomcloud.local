import { getApiUrl, getFetchOptions } from "./api";

const WATCH_KEY = "livingroom.watchProgress";

// Latest position this tab has seen, so the next play does not wait on the
// library list to catch up. Values are the raw saved seconds.
const hints = new Map();

function startSeconds(raw) {
  const seconds = Number(raw);
  if (!Number.isFinite(seconds) || seconds <= 5) return 0;
  return Math.floor(seconds - 5);
}

export function noteWatchPosition(path, seconds) {
  if (!path) return;
  hints.set(path, Number(seconds) || 0);
}

// peekResume is the resume point already in hand, or null when this tab has
// not been told. file.resume comes from the library list.
export function peekResume(path, file) {
  if (path && hints.has(path)) return startSeconds(hints.get(path));
  if (file && Object.prototype.hasOwnProperty.call(file, "resume")) return startSeconds(file.resume);
  return null;
}

function readAll() {
  try {
    const parsed = JSON.parse(localStorage.getItem(WATCH_KEY) || "{}");
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function postWatch(path, seconds) {
  const query = new URLSearchParams({ path, seconds: String(seconds) });
  return fetch(`${getApiUrl()}/api/videos/progress?${query}`, getFetchOptions({ method: "POST" })).then((res) => {
    if (!res.ok) throw new Error(`Could not save the watch position (${res.status})`);
  });
}

// Older browsers kept the resume point locally. Send those times once, then
// leave them in the database so every device continues from the same place.
let migration;
function migrateWatchProgress() {
  if (!migration) {
    migration = (async () => {
      const data = readAll();
      const paths = Object.keys(data);
      if (!paths.length) return;
      await Promise.all(paths.map((path) => postWatch(path, Math.floor(Number(data[path]) || 0))));
      localStorage.removeItem(WATCH_KEY);
    })().catch((err) => {
      migration = null;
      console.warn("🎬 Could not move watch history to the library:", err?.message || err);
    });
  }
  return migration;
}

export async function resumeAt(path) {
  if (!path) return 0;
  try {
    await migrateWatchProgress();
    const query = new URLSearchParams({ path });
    const res = await fetch(`${getApiUrl()}/api/videos/progress?${query}`, getFetchOptions());
    if (!res.ok) throw new Error(`Could not read the watch position (${res.status})`);
    const body = await res.json().catch(() => ({}));
    const seconds = Number(body?.seconds);
    if (Number.isFinite(seconds)) noteWatchPosition(path, seconds);
    return startSeconds(seconds);
  } catch (err) {
    console.warn("🎬 Could not read the watch position:", err?.message || err);
    return 0;
  }
}

export function saveWatchPosition(path, seconds, duration) {
  if (!path) return Promise.resolve();
  const time = Number(seconds);
  const total = Number(duration);
  if (!Number.isFinite(time) || time < 1) return Promise.resolve();
  if (total > 0 && time >= total - 10) return clearWatchPosition(path);
  noteWatchPosition(path, Math.floor(time));
  return postWatch(path, Math.floor(time)).catch((err) => {
    console.warn("🎬 Could not save the watch position:", err?.message || err);
  });
}

export function clearWatchPosition(path) {
  if (!path) return Promise.resolve();
  noteWatchPosition(path, 0);
  return postWatch(path, 0).catch((err) => {
    console.warn("🎬 Could not clear the watch position:", err?.message || err);
  });
}
