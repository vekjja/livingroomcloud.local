// One place for short messages to the user: something finished, something
// could not be done. Any module can call notify(). The Notifications
// component, mounted once in App, shows them.

const listeners = new Set();
let nextId = 1;

/**
 * Show a short message to the user.
 * @param {string} message - What happened, in a sentence.
 * @param {Object} [options]
 * @param {"info"|"success"|"warning"|"error"} [options.severity="info"]
 * @param {number} [options.duration] - Milliseconds on screen. Errors stay longer by default.
 */
export function notify(message, { severity = "info", duration } = {}) {
  const text = String(message || "").trim();
  if (!text) return;
  const note = {
    id: nextId++,
    message: text,
    severity,
    duration: duration > 0 ? duration : severity === "error" || severity === "warning" ? 9000 : 6000,
  };
  listeners.forEach((listener) => listener(note));
}

export function subscribeNotifications(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
