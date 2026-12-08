// One player sounds at a time in a browser: a video that starts stops the
// music, and music that starts holds the video. Each player says how to
// quiet it, and takes the sound when it starts. They also share one volume,
// so a song is as loud as the film before it.

import { createStore } from "./live";
import { safeGetItem, safeSetItem } from "./storage";

const players = new Map();

// The player that sounds, or that did last and still has something on.
const owner = createStore("");

/**
 * soundPlayer makes a player known for as long as it has something on.
 * `quiet` stops or holds it. Returns a function that takes it away again.
 */
export function soundPlayer(name, quiet) {
  players.set(name, quiet);
  if (!owner.get()) owner.set(name);
  return () => {
    if (players.get(name) === quiet) players.delete(name);
    if (owner.get() === name && !players.has(name)) owner.set([...players.keys()][0] || "");
  };
}

/** takeSound quiets every player but the one called `name`, which is starting. */
export function takeSound(name) {
  owner.set(name);
  players.forEach((quiet, other) => {
    if (other !== name) quiet();
  });
}

/** useSoundOwner is the player whose controls are shown while no window has them, or "". */
export const useSoundOwner = owner.use;

/** The same for what is not a component. */
export const soundOwner = { get: owner.get, subscribe: owner.subscribe };

const VOLUME_KEY = "livingroom.volume";
const START_VOLUME = 0.7;

const within = (level) => Math.max(0, Math.min(1, Number(level) || 0));

const saved = safeGetItem(VOLUME_KEY);
const level = createStore({ volume: saved === null || saved === "" ? START_VOLUME : within(saved), muted: false });

/** The volume of this browser's players: { volume, muted }. */
export const soundLevel = { get: level.get, subscribe: level.subscribe, use: level.use };

/** setVolume is a level from 0 to 1. One that can be heard also ends a mute. */
export function setVolume(next) {
  const volume = within(next);
  level.set({ volume, muted: volume > 0 ? false : level.get().muted });
  safeSetItem(VOLUME_KEY, String(volume));
}

export function toggleMute() {
  const { volume, muted } = level.get();
  if (volume === 0) setVolume(START_VOLUME);
  else level.set({ volume, muted: !muted });
}

// An iPhone leaves the volume to its side buttons. A page can only mute.
let settable;
/** canSetVolume says whether a page can change how loud this device plays. */
export function canSetVolume() {
  if (settable === undefined) {
    const probe = document.createElement("audio");
    probe.volume = 0.5;
    settable = Math.abs(probe.volume - 0.5) < 0.01;
  }
  return settable;
}
