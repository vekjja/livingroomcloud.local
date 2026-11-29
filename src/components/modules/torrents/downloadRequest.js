const listeners = new Set();

export function requestDownload(hit) {
  if (!hit?.url) return;
  listeners.forEach((fn) => fn(hit));
}

export function subscribeDownload(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
