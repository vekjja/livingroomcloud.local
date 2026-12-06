// Windows are opened, focused, and minimized by the dashboard, which owns
// them. The toolbar and the apps ask it here, and read back which window is
// in front.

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
let state = { frontType: "", frontInfo: "", phone: false };
const stateListeners = new Set();

export function announceWindows(next) {
  if (next.frontType === state.frontType && next.frontInfo === state.frontInfo && next.phone === state.phone) return;
  state = next;
  stateListeners.forEach((fn) => fn(state));
}

export function subscribeWindows(fn) {
  stateListeners.add(fn);
  return () => stateListeners.delete(fn);
}

export function windowState() {
  return state;
}
