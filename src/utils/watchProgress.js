const WATCH_KEY = "livingroom.watchProgress";

function readAll() {
  try {
    const parsed = JSON.parse(localStorage.getItem(WATCH_KEY) || "{}");
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writeAll(data) {
  try {
    localStorage.setItem(WATCH_KEY, JSON.stringify(data));
  } catch {
    // Playback still continues if the browser cannot store the position.
  }
}

export function resumeAt(path) {
  const seconds = Number(readAll()[path]);
  if (!Number.isFinite(seconds) || seconds <= 5) return 0;
  return Math.floor(seconds - 5);
}

export function saveWatchPosition(path, seconds, duration) {
  if (!path) return;
  const time = Number(seconds);
  const total = Number(duration);
  if (!Number.isFinite(time) || time < 1) return;
  const data = readAll();
  if (total > 0 && time >= total - 10) {
    if (path in data) {
      delete data[path];
      writeAll(data);
    }
    return;
  }
  data[path] = Math.floor(time);
  writeAll(data);
}

export function clearWatchPosition(path) {
  if (!path) return;
  const data = readAll();
  if (!(path in data)) return;
  delete data[path];
  writeAll(data);
}
