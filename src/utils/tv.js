// The dashboard's view of the TV: the screen plugged into the device. One
// copy of what it is doing, shared by the remote and by the "Play on TV"
// buttons, and the calls that steer it.
//
// A device without a screen answers "available: false", and everything that
// uses this hides itself. One that is set up for a TV with none plugged in
// also answers "installed: true", and its "Play on the TV" buttons stay in
// view, switched off.

import { useEffect, useSyncExternalStore } from "react";
import { apiJson, mediaUrl } from "./api";
import { createStore, steady } from "./live";
import { notify } from "./notify";
import { safeGetItem, safeSetItem } from "./storage";

// How often to ask: while something plays, while the TV shows its logo, and
// on a device that has no TV, where one may still be set up later.
const PLAYING_MS = 1000;
const IDLE_MS = 5000;
const ABSENT_MS = 30000;
// A tab in the background does not need the seconds to tick.
const HIDDEN_MS = 15000;

/**
 * hasScreen is whether a status says a TV is plugged into the device.
 * `available` is also true while a device of the network plays, as the
 * same remote steers that.
 */
export const hasScreen = (now) => Boolean(now?.screen ?? now?.available);

/** tvPlace is whether the device has a TV, and one is plugged in: "absent", "unplugged" or "ready". */
export const tvPlace = (now) => (hasScreen(now) ? "ready" : now?.installed ? "unplugged" : "absent");

/** onTv is the path of the video a status says the TV has, or "". */
export const onTv = (now) => (now?.available && now.kind === "video" && now.path) || "";

const status = createStore(null);
const same = steady();
let watchers = 0;
let timer = 0;
let loading = false;
// Counts answers, so one that was asked for before a button press cannot
// write over what the press returned.
let stamp = 0;
let shownError = "";

function interval() {
  if (document.hidden) return HIDDEN_MS;
  const now = status.get();
  // A device set up for a TV is asked more often, so the buttons come to
  // life soon after a screen is plugged in.
  if (!now?.available) return now?.installed ? IDLE_MS : ABSENT_MS;
  return now.kind ? PLAYING_MS : IDLE_MS;
}

function schedule() {
  clearTimeout(timer);
  if (watchers > 0) timer = setTimeout(load, interval());
}

// The video on the TV and where it was when the TV was last heard from. It is
// kept when the TV stops, to carry on from there.
let lastVideo = null;

function accept(next) {
  if (!next || typeof next !== "object") return;
  stamp += 1;
  if (onTv(next)) lastVideo = { path: next.path, position: Number(next.position) || 0, duration: Number(next.duration) || 0 };
  // A file the TV could not open is said once, to whoever is looking.
  const problem = next.error || "";
  // It names the device of the network it is about, when it is not the TV.
  if (problem && problem !== shownError) notify(problem, { severity: "error", title: next.errorOn || "TV" });
  shownError = problem;
  // An idle TV answers the same every time, and that renders nothing.
  status.set(same(next));
}

async function load() {
  if (loading) return;
  loading = true;
  const asked = stamp;
  try {
    const next = await apiJson("/api/tv", { timeoutMs: 5000 });
    if (asked === stamp) accept(next);
  } catch {
    // The server is away. What was last known stays until it answers.
  } finally {
    loading = false;
    schedule();
  }
}

document.addEventListener("visibilitychange", () => {
  if (!document.hidden && watchers > 0) load();
});

// Told of every press that is sent to the TV, in the same turn as the tap
// that made it. The lock screen controls need a tap to start their sound.
const pressListeners = new Set();

/** onTvPress calls `listener` at each press. It returns a function that stops that. */
export function onTvPress(listener) {
  pressListeners.add(listener);
  return () => {
    pressListeners.delete(listener);
  };
}

// post sends a request whose answer is the TV's new status.
async function post(path, options) {
  const next = await apiJson(path, { method: "POST", ...options });
  accept(next);
  schedule();
  return next;
}

async function press(path, json) {
  pressListeners.forEach((listener) => {
    try {
      listener();
    } catch {
      // A listener's trouble is not the press's.
    }
  });
  return post(path, { json });
}

/**
 * Play a list on the TV, starting at paths[index]. With `device` it goes to
 * that device of the network, by its id from utils/cast.js, and "tv" is the
 * TV. Without, it goes where something plays already: what is picked next
 * follows what is on.
 * @param {{kind: "video"|"music", paths: string[], index?: number, position?: number, shuffle?: boolean, repeat?: "off"|"all"|"one", device?: string}} request
 */
export function tvPlay(request) {
  return press("/api/tv/play", request);
}

/**
 * One press on the remote: pause, resume, toggle, stop, next, previous,
 * seek (seconds), volume (0 to 1), mute, speed, audio and subtitle (a track
 * id, 0 for no subtitles), shuffle, and repeat (off, all, one).
 */
export function tvControl(action, value) {
  return press("/api/tv/control", { action, value });
}

/** tvPress is tvControl for a button: a refusal is shown, not thrown. */
export function tvPress(action, value) {
  return tvControl(action, value).catch((err) => {
    notify(err?.message || "The TV could not do that", { severity: "error", title: "TV" });
    return null;
  });
}

function watch(listener) {
  const stop = status.subscribe(listener);
  watchers += 1;
  if (watchers === 1) load();
  return () => {
    stop();
    watchers -= 1;
    if (watchers <= 0) clearTimeout(timer);
  };
}

/** tvNow is what useTvStatus returns, for a handler. */
export const tvNow = status.get;

/** lastTvVideo is the video the TV has or had last: { path, position, duration }, or null. */
export const lastTvVideo = () => lastVideo;

const everything = (now) => now;

/**
 * What the TV is doing, or null before the first answer. Mounting this
 * anywhere starts the polling; it stops when the last user unmounts.
 *
 * While something plays the status changes every second. Somebody who only
 * wants to know one thing about it gives a `select` that picks it out as a
 * plain value, and renders only when that changes.
 */
export function useTvStatus(select = everything) {
  const read = () => select(status.get());
  return useSyncExternalStore(watch, read, read);
}

// A player that is on screen shows the controls for what the TV plays
// itself: the video player card for a video, the music player for music.
// The player and the small remote are one, so the remote
// stays away while such a player is in view, and shows when it is not.
/** remoteOut is whether the TV's remote was popped out of the page on this computer. */
export const remoteOut = createStore(false);

const hosts = { video: 0, music: 0 };
const hosted = createStore({ video: false, music: false });

function host(kind, change) {
  hosts[kind] += change;
  const now = { video: hosts.video > 0, music: hosts.music > 0 };
  if (now[kind] !== hosted.get()[kind]) hosted.set(now);
}

/**
 * useTvHost says that this component shows the TV's controls for `kind`
 * ("video" or "music") while `active`.
 */
export function useTvHost(active, kind = "video") {
  useEffect(() => {
    if (!active) return undefined;
    host(kind, 1);
    return () => host(kind, -1);
  }, [active, kind]);
}

/** useTvHosted is, for video and for music, whether a player in view shows the TV's controls. */
export const useTvHosted = hosted.use;

// Where this browser plays a video that is picked: "here", or "tv" once
// "Play on the TV" was pressed. It stays that way, across videos and visits,
// until "Play here" is pressed. Each phone and computer keeps its own.
const OUTPUT_KEY = "livingroom.videoOutput";

const readOutput = () => (safeGetItem(OUTPUT_KEY) === "tv" ? "tv" : "here");
const output = createStore(readOutput());

// Another tab of this browser changed it.
window.addEventListener("storage", (event) => {
  if (event.key === OUTPUT_KEY) output.set(readOutput());
});

/** setVideoOutput takes "tv" or "here". In private browsing it holds for this visit. */
export function setVideoOutput(next) {
  const value = next === "tv" ? "tv" : "here";
  if (value === output.get()) return;
  safeSetItem(OUTPUT_KEY, value);
  output.set(value);
}

/** useVideoOutput is "tv" or "here". */
export const useVideoOutput = output.use;

// The wallpaper: a picture the TV shows in place of the logo while nothing
// plays. `status.wallpaper` is when it was chosen, and zero means the logo.

/**
 * setTvPictures chooses a folder on the device whose pictures the idle TV
 * shows: { folder, shuffle, every, random }. `every` is seconds. An empty
 * folder turns it off.
 */
export const setTvPictures = (settings) => post("/api/tv/wallpaper/folder", { json: settings, timeoutMs: 0 });

/**
 * tvWallpaperUrl is the picture the TV shows while idle, for a preview. A
 * picture that was chosen has an address of its own, which the browser keeps.
 * The logo has one that is asked for again, as an update can change it.
 */
export const tvWallpaperUrl = (chosen) => mediaUrl("/api/tv/wallpaper", { v: chosen || "" });

/** setTvWallpaper takes a JPEG as a Blob. */
export const setTvWallpaper = (picture) =>
  post("/api/tv/wallpaper", { body: picture, headers: { "Content-Type": "image/jpeg" }, timeoutMs: 0 });

/** resetTvWallpaper puts the logo back. */
export const resetTvWallpaper = () => post("/api/tv/wallpaper/reset");
