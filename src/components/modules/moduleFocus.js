const listeners = new Set();

export function requestModuleFocus(target) {
  if (!target?.type) return;
  listeners.forEach((fn) => fn(target));
}

export function subscribeModuleFocus(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
