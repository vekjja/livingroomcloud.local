// Windows are opened, focused, and minimized by the dashboard, which owns
// them. The toolbar and the apps ask it here, and read back which window is
// in front.

import { createStore } from "../../utils/live";

const listeners = new Set();

function ask(target, mode) {
  if (!target?.type) return;
  listeners.forEach((fn) => fn(target, mode));
}

/**
 * requestModuleToggle is a press on an app's toolbar button, as on a
 * taskbar: it opens the window, brings it to the front, or, when it is
 * already in front, minimizes it. target is { type, info } plus the rest of
 * the module to make when there is none yet.
 */
export function requestModuleToggle(target) {
  ask(target, "toggle");
}

/** requestModuleOpen opens the window and brings it to the front. It never minimizes. */
export function requestModuleOpen(target) {
  ask(target, "open");
}

/** requestModuleClose closes the window, when there is one. */
export function requestModuleClose(target) {
  ask(target, "close");
}

/** requestModuleReplace puts a player in the window of the other one, when that is in view and has nothing on. Nothing comes to the front. */
export function requestModuleReplace(target) {
  ask(target, "replace");
}

export function subscribeModuleToggle(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// On a phone an app fills the screen, so there is nothing to minimize. A press
// on the tab of the app that is already showing takes it back to where it
// starts, as the tabs of a phone's own apps do.
const homes = new Set();

/** sendModuleHome tells the app of this type to go back to its first page. */
export function sendModuleHome(type) {
  homes.forEach((home) => home.type === type && home.go());
}

/** onModuleHome calls `go` when the app of this type is sent home. It returns a function that stops that. */
export function onModuleHome(type, go) {
  const home = { type, go };
  homes.add(home);
  return () => homes.delete(home);
}

// What the dashboard shows right now: the type and info of the window in
// front, and whether this is a phone, where one app fills the screen.
const windows = createStore({ frontType: "", frontInfo: "", phone: false });

export function announceWindows(next) {
  const now = windows.get();
  if (next.frontType === now.frontType && next.frontInfo === now.frontInfo && next.phone === now.phone) return;
  windows.set(next);
}

export const useWindows = windows.use;
