// The toolbar asks the dashboard to switch a card between showing and
// minimized. The dashboard owns the cards, so it does the switching.
const listeners = new Set();

export function requestModuleToggle(target) {
  if (!target?.type) return;
  listeners.forEach((fn) => fn(target));
}

export function subscribeModuleToggle(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
