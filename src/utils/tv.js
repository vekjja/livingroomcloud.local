// The dashboard's view of the TV: the screen plugged into the device. One
// copy of what it is doing, shared by the remote and by the "Play on TV"
// buttons, and the calls that steer it.
//
// A device without a screen answers "available: false", and everything that
// uses this hides itself. One that is set up for a TV with none plugged in
// also answers "installed: true", and its "Play on the TV" buttons stay in
// view, switched off.

import { useEffect, useState } from "react";
import { apiJson, getApiUrl, getFetchOptions } from "./api";
import { getAuthToken } from "./auth";
import { notify } from "./notify";

// How often to ask: while something plays, while the TV shows its logo, and
// on a device that has no TV, where one may still be set up later.
const PLAYING_MS = 1000;
const IDLE_MS = 5000;
const ABSENT_MS = 30000;
// A tab in the background does not need the seconds to tick.
const HIDDEN_MS = 15000;

let status = null;
let watchers = 0;
let timer = null;
let loading = false;
// Counts answers, so one that was asked for before a button press cannot
// write over what the press returned.
let stamp = 0;
let shownError = "";
const listeners = new Set();

function emit() {
  listeners.forEach((listener) => listener(status));
}

function interval() {
  if (typeof document !== "undefined" && document.hidden) return HIDDEN_MS;
  // A device set up for a TV is asked more often, so the buttons come to
  // life soon after a screen is plugged in.
  if (!status?.available) return status?.installed ? IDLE_MS : ABSENT_MS;
  return status.kind ? PLAYING_MS : IDLE_MS;
}

function schedule() {
  clearTimeout(timer);
  timer = null;
  if (watchers <= 0) return;
  timer = setTimeout(load, interval());
}

function accept(next) {
  if (!next || typeof next !== "object") return;
  stamp += 1;
  status = next;
  // A file the TV could not open is said once, to whoever is looking.
  const problem = next.error || "";
  if (problem && problem !== shownError) notify(problem, { severity: "error", title: "TV" });
  shownError = problem;
  emit();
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

if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && watchers > 0) load();
  });
}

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

async function post(path, body) {
  pressListeners.forEach((listener) => {
    try {
      listener();
    } catch {
      // A listener's trouble is not the press's.
    }
  });
  const next = await apiJson(path, { method: "POST", body: JSON.stringify(body) });
  accept(next);
  schedule();
  return next;
}

/**
 * Play a list on the TV, starting at paths[index].
 * @param {{kind: "video"|"music", paths: string[], index?: number, position?: number, shuffle?: boolean, repeat?: "off"|"all"|"one"}} request
 */
export function tvPlay(request) {
  return post("/api/tv/play", request);
}

/**
 * One press on the remote: pause, resume, toggle, stop, next, previous,
 * seek (seconds), volume (0 to 1), mute, speed, audio and subtitle (a track
 * id, 0 for no subtitles), shuffle, and repeat (off, all, one).
 */
export function tvControl(action, value) {
  return post("/api/tv/control", { action, value });
}

/** tvPress is tvControl for a button: a refusal is shown, not thrown. */
export function tvPress(action, value) {
  return tvControl(action, value).catch((err) => {
    notify(err?.message || "The TV could not do that", { severity: "error", title: "TV" });
    return null;
  });
}

/**
 * What the TV is doing, or null before the first answer. Mounting this
 * anywhere starts the polling; it stops when the last user unmounts.
 */
export function useTvStatus() {
  const [value, setValue] = useState(status);
  useEffect(() => {
    listeners.add(setValue);
    watchers += 1;
    setValue(status);
    if (watchers === 1) load();
    return () => {
      listeners.delete(setValue);
      watchers -= 1;
      if (watchers <= 0) {
        clearTimeout(timer);
        timer = null;
      }
    };
  }, []);
  return value;
}

// A player that is on screen shows the controls for what the TV plays
// itself: the video player card for a video, the music player for music.
// The player and the remote docked at the bottom are one, so the remote
// stays away while such a player is in view, and shows when it is not.
const hosts = { video: 0, music: 0 };
const hostListeners = new Set();

function hostedNow() {
  return { video: hosts.video > 0, music: hosts.music > 0 };
}

function emitHosts() {
  const now = hostedNow();
  hostListeners.forEach((listener) => listener(now));
}

/**
 * useTvHost says that this component shows the TV's controls for `kind`
 * ("video" or "music") while `active`.
 */
export function useTvHost(active, kind = "video") {
  useEffect(() => {
    if (!active) return undefined;
    hosts[kind] += 1;
    emitHosts();
    return () => {
      hosts[kind] -= 1;
      emitHosts();
    };
  }, [active, kind]);
}

/** useTvHosted is, for video and for music, whether a player in view shows the TV's controls. */
export function useTvHosted() {
  const [hosted, setHosted] = useState(hostedNow);
  useEffect(() => {
    hostListeners.add(setHosted);
    setHosted(hostedNow());
    return () => {
      hostListeners.delete(setHosted);
    };
  }, []);
  return hosted;
}

// Where this browser plays a video that is picked: "here", or "tv" once
// "Play on the TV" was pressed. It stays that way, across videos and visits,
// until "Play here" is pressed. Each phone and computer keeps its own.
const OUTPUT_KEY = "livingroom.videoOutput";
const outputListeners = new Set();

function readOutput() {
  try {
    return window.localStorage.getItem(OUTPUT_KEY) === "tv" ? "tv" : "here";
  } catch {
    return "here";
  }
}

let videoOutput = typeof window === "undefined" ? "here" : readOutput();

function emitOutput() {
  outputListeners.forEach((listener) => listener(videoOutput));
}

if (typeof window !== "undefined") {
  // Another tab of this browser changed it.
  window.addEventListener("storage", (event) => {
    if (event.key !== OUTPUT_KEY) return;
    videoOutput = readOutput();
    emitOutput();
  });
}

/** setVideoOutput takes "tv" or "here". */
export function setVideoOutput(next) {
  const value = next === "tv" ? "tv" : "here";
  if (value === videoOutput) return;
  videoOutput = value;
  try {
    window.localStorage.setItem(OUTPUT_KEY, value);
  } catch {
    // Private browsing. It holds for this visit.
  }
  emitOutput();
}

/** useVideoOutput is "tv" or "here". */
export function useVideoOutput() {
  const [value, setValue] = useState(videoOutput);
  useEffect(() => {
    outputListeners.add(setValue);
    setValue(videoOutput);
    return () => {
      outputListeners.delete(setValue);
    };
  }, []);
  return value;
}

// The wallpaper: a picture the TV shows in place of the logo while nothing
// plays. `status.wallpaper` is when it was chosen, and zero means the logo.

/**
 * setTvPictures chooses a folder on the device whose pictures the idle TV
 * shows: { folder, shuffle, every, random }. `every` is seconds. An empty
 * folder turns it off.
 */
export function setTvPictures(settings) {
  return wallpaperRequest("/api/tv/wallpaper/folder", JSON.stringify(settings), "application/json");
}

/** tvWallpaperUrl is the picture the TV shows while idle, for a preview. */
export function tvWallpaperUrl(stamp) {
  const query = new URLSearchParams({ v: String(stamp || 0) });
  const token = getAuthToken();
  if (token) query.set("token", token);
  return `${getApiUrl()}/api/tv/wallpaper?${query}`;
}

async function wallpaperRequest(path, body, type) {
  const res = await fetch(
    `${getApiUrl()}${path}`,
    getFetchOptions({ method: "POST", body, headers: type ? { "Content-Type": type } : undefined })
  );
  const answer = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(answer.error || `The device answered ${res.status}`);
  accept(answer);
  schedule();
  return answer;
}

/** setTvWallpaper takes a JPEG as a Blob. */
export function setTvWallpaper(picture) {
  return wallpaperRequest("/api/tv/wallpaper", picture, "image/jpeg");
}

/** resetTvWallpaper puts the logo back. */
export function resetTvWallpaper() {
  return wallpaperRequest("/api/tv/wallpaper/reset");
}
