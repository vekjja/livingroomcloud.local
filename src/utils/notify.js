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
 * @param {string} [options.title] - A short heading above the message.
 * @param {{label: string, onClick: Function}} [options.action] - One button, such as "Open".
 * @param {number} [options.duration] - Milliseconds on screen. Errors stay longer by default.
 * @returns {number} What dismissNotification takes to take it away early.
 */
export function notify(message, { severity = "info", duration, title, action } = {}) {
  const text = String(message || "").trim();
  if (!text) return;
  const note = {
    id: nextId++,
    message: text,
    title: title ? String(title).trim() : "",
    severity,
    action: action && action.label && typeof action.onClick === "function" ? action : null,
    duration: duration > 0 ? duration : severity === "error" || severity === "warning" ? 9000 : 6000,
  };
  listeners.forEach((listener) => listener(note));
  return note.id;
}

/** dismissNotification takes a message away before its time, such as one that is no longer true. */
export function dismissNotification(id) {
  if (id) listeners.forEach((listener) => listener({ dismiss: id }));
}

export function subscribeNotifications(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
