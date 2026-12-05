import { getApiUrl, getFetchOptions } from "./api";

const WATCH_KEY = "livingroom.watchProgress";

// The saved positions live in the database, so every device continues from
// the same place. This tab keeps two copies to open a video without waiting:
// the positions in the latest library list, and the ones this tab saved or
// read itself. The newer of the two is used. Times are performance.now().
const FRESH_MS = 20000;

// path -> { seconds, at }. `at` is when the server agreed with this value.
// Infinity is a save from this tab that the server has not confirmed yet,
// which is newer than anything the server has said.
const hints = new Map();

// The positions in the latest library list, and when that list was asked for.
let listed = { at: -Infinity, items: null, positions: new Map() };

function own(object, key) {
  return Boolean(object) && Object.prototype.hasOwnProperty.call(object, key);
}

function startSeconds(raw) {
  const seconds = Number(raw);
  if (!Number.isFinite(seconds) || seconds <= 5) return 0;
  return Math.floor(seconds - 5);
}

// noteLibraryPositions takes the resume points that ride with the library
// list. This is how a position saved on another device reaches a tab that
// has been open the whole time.
export function noteLibraryPositions(items, askedAt) {
  if (!Array.isArray(items) || !(askedAt >= listed.at)) return;
  if (items === listed.items) {
    listed.at = askedAt;
    return;
  }
  const positions = new Map();
  for (const item of items) {
    if (item?.path && own(item, "resume")) positions.set(item.path, Number(item.resume) || 0);
  }
  // A list without positions means the server could not read them.
  if (items.length && !positions.size) return;
  listed = { at: askedAt, items, positions };
}

function knownPosition(path, file) {
  if (!path) return null;
  const hint = hints.get(path);
  const inList = listed.positions.has(path);
  if (hint && (!inList || hint.at >= listed.at)) return hint.seconds;
  if (inList) return listed.positions.get(path);
  if (own(file, "resume")) return Number(file.resume) || 0;
  return null;
}

// peekResume is the resume point already in hand, or null when this tab has
// not been told.
export function peekResume(path, file) {
  const known = knownPosition(path, file);
  return known == null ? null : startSeconds(known);
}

// resumeIsFresh says whether the position in hand is recent enough to trust
// without asking the database again.
export function resumeIsFresh(path) {
  if (!path) return false;
  const hint = hints.get(path);
  const at = Math.max(hint ? hint.at : -Infinity, listed.positions.has(path) ? listed.at : -Infinity);
  return performance.now() - at < FRESH_MS;
}

function readAll() {
  try {
    const parsed = JSON.parse(localStorage.getItem(WATCH_KEY) || "{}");
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

// One save at a time per video, and only the latest time is sent. A pause,
// a seek, and leaving the page can all ask at once; an older reply must not
// write over a newer position, including a clear back to the start. The
// promise is true once the server holds this time, and false when a newer
// one took its place.
const lanes = new Map();

// `watched` says the video was played to its end. The server records that
// and forgets the position, which is not the same message as a position of
// zero, so the two are told apart in what counts as already sent.
function postWatch(path, seconds, watched = false) {
  let lane = lanes.get(path);
  if (!lane) {
    lane = { sent: undefined, next: null, running: false };
    lanes.set(path, lane);
  }
  const mark = watched ? "watched" : seconds;
  if (lane.next == null && !lane.running && lane.sent === mark) return Promise.resolve(true);
  let resolve;
  let reject;
  const done = new Promise((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  if (lane.next) lane.next.resolve(false);
  lane.next = { seconds, mark, watched, resolve, reject };
  const pump = () => {
    if (lane.running || !lane.next) return;
    const job = lane.next;
    lane.next = null;
    if (lane.sent === job.mark) {
      job.resolve(true);
      pump();
      return;
    }
    lane.running = true;
    const query = new URLSearchParams({ path, seconds: String(job.seconds) });
    if (job.watched) query.set("watched", "1");
    fetch(`${getApiUrl()}/api/videos/progress?${query}`, getFetchOptions({ method: "POST", keepalive: true }))
      .then((res) => {
        if (!res.ok) throw new Error(`Could not save the watch position (${res.status})`);
        lane.sent = job.mark;
        job.resolve(true);
      })
      .catch((err) => job.reject(err))
      .finally(() => {
        lane.running = false;
        pump();
      });
  };
  pump();
  return done;
}

function store(path, seconds, watched = false) {
  const hint = hints.get(path);
  if (!hint || hint.seconds !== seconds) hints.set(path, { seconds, at: Infinity });
  // Once the server has answered, a later library list is the newer word.
  // That holds for a failed save too, or this tab would keep a position the
  // database never got and miss what another device saves afterwards.
  const settle = () => {
    const now = hints.get(path);
    if (now && now.seconds === seconds && now.at === Infinity) now.at = performance.now();
  };
  return postWatch(path, seconds, watched).then(
    (stored) => {
      if (stored) settle();
    },
    (err) => {
      settle();
      throw err;
    }
  );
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

// resumeAt asks the database where to continue. When the answer cannot be
// read, the position this tab already has is used.
export async function resumeAt(path) {
  if (!path) return 0;
  try {
    await migrateWatchProgress();
    const askedAt = performance.now();
    const query = new URLSearchParams({ path });
    const res = await fetch(`${getApiUrl()}/api/videos/progress?${query}`, getFetchOptions());
    if (!res.ok) throw new Error(`Could not read the watch position (${res.status})`);
    const body = await res.json().catch(() => ({}));
    const seconds = Number(body?.seconds);
    if (!Number.isFinite(seconds)) throw new Error("Could not read the watch position");
    // A save from this tab that started after the question is newer.
    const hint = hints.get(path);
    if (hint && hint.at > askedAt) return startSeconds(hint.seconds);
    hints.set(path, { seconds, at: askedAt });
    return startSeconds(seconds);
  } catch (err) {
    console.warn("🎬 Could not read the watch position:", err?.message || err);
    return startSeconds(knownPosition(path) || 0);
  }
}

// A video counts as watched to its end once playback is past 96% of it, or
// inside its last ten seconds, which is more than that of a short clip.
// What is left then is the credits. The server uses the same rule for what
// plays on the TV.
export function watchedToTheEnd(seconds, duration) {
  const time = Number(seconds);
  const total = Number(duration);
  if (!(total > 0) || !(time > 0)) return false;
  return time > total * 0.96 || time >= total - 10;
}

export function saveWatchPosition(path, seconds, duration) {
  if (!path) return Promise.resolve();
  const time = Number(seconds);
  const total = Number(duration);
  if (!Number.isFinite(time) || time < 1) return Promise.resolve();
  if (watchedToTheEnd(time, total)) return markWatched(path);
  return store(path, Math.floor(time)).catch((err) => {
    console.warn("🎬 Could not save the watch position:", err?.message || err);
  });
}

// markWatched records that the video was watched to its end. It has nothing
// left to continue, so its position goes as well.
export function markWatched(path) {
  if (!path) return Promise.resolve();
  return store(path, 0, true).catch((err) => {
    console.warn("🎬 Could not record the video as watched:", err?.message || err);
  });
}

// clearWatchPosition forgets where a video was left, without saying it was
// watched: it was stopped, or taken out of "Continue watching".
export function clearWatchPosition(path) {
  if (!path) return Promise.resolve();
  return store(path, 0).catch((err) => {
    console.warn("🎬 Could not clear the watch position:", err?.message || err);
  });
}
