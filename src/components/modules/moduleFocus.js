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

export function subscribeModuleToggle(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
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
