import { useEffect, useState } from "react";

// Toolbar windows and dashboard cards are different mounts. The session keeps
// what the user was looking at when a window is added to the dashboard.
const sessions = new Map();

export function useSessionState(key, field, initial) {
  const [value, setValue] = useState(() => {
    const saved = sessions.get(key);
    if (saved && Object.prototype.hasOwnProperty.call(saved, field)) return saved[field];
    return initial;
  });
  useEffect(() => {
    const saved = sessions.get(key) || {};
    sessions.set(key, { ...saved, [field]: value });
  }, [key, field, value]);
  return [value, setValue];
}

/**
 * rememberSession sets what an app shows the next time it is opened: for one
 * app that sends a person to a certain page of another.
 */
export function rememberSession(key, field, value) {
  sessions.set(key, { ...sessions.get(key), [field]: value });
}
