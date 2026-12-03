let seq = 0;
let pending = null;
const listeners = new Set();

export function requestVideoPlay(file) {
  if (!file?.path) return;
  const req = { file, seq: ++seq };
  pending = req;
  listeners.forEach((fn) => fn(req));
  if (listeners.size) pending = null;
}

export function takeVideoPlay() {
  const current = pending;
  pending = null;
  return current;
}

export function subscribeVideoPlay(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

const primers = new Set();

// primeVideoPlay starts the file moving as soon as the row is pressed,
// before the click that actually begins playback.
export function primeVideoPlay(file) {
  if (!file?.path) return;
  primers.forEach((fn) => fn(file));
}

export function subscribeVideoPrime(fn) {
  primers.add(fn);
  return () => primers.delete(fn);
}

const playerListeners = new Set();

export function requestPlayer() {
  playerListeners.forEach((fn) => fn());
}

export function subscribePlayer(fn) {
  playerListeners.add(fn);
  return () => playerListeners.delete(fn);
}

const libraryListeners = new Set();

export function requestLibrary() {
  libraryListeners.forEach((fn) => fn());
}

export function subscribeLibrary(fn) {
  libraryListeners.add(fn);
  return () => libraryListeners.delete(fn);
}
