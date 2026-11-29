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
