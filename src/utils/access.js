// What the person using this dashboard may do: "admin", "downloader" or
// "viewer". A viewer watches and listens. A downloader does that and also
// searches for videos, downloads them, sees what is downloading, and asks
// for conversions. An admin does everything.
//
// The device decides it, from the password they typed or, through
// livingroom.cloud, from what the device's owner made them. The dashboard
// only hides what a role cannot use; the device turns it away anyway.
// Until the device has said, the dashboard shows everything.

import { createStore } from "./live";
import { safeGetItem, safeSetItem } from "./storage";

const ROLE_KEY = "livingroom.role";

const clean = (value) => (value === "viewer" || value === "downloader" || value === "admin" ? value : null);

const role = createStore(clean(safeGetItem(ROLE_KEY)));

/** setRole is told the role the device answered with. */
export function setRole(next) {
  const value = clean(next);
  if (!value || value === role.get()) return;
  safeSetItem(ROLE_KEY, value);
  role.set(value);
}

// Whether the device has a terminal. It has none until an admin turns it on
// under Settings › Security, so until the device has said, there is none.
const terminal = createStore(false);

/** setTerminalOn is told whether the device has a terminal, by its settings. */
export const setTerminalOn = (on) => terminal.set(on === true);

/** useTerminalOn is whether the device has a terminal. */
export const useTerminalOn = () => terminal.use();

/** useIsAdmin is false for a viewer and for a downloader, and true otherwise. */
export const useIsAdmin = () => {
  const now = role.use();
  return now !== "viewer" && now !== "downloader";
};

/** useCanDownload is false for a viewer, and true otherwise. */
export const useCanDownload = () => role.use() !== "viewer";

/**
 * useMayOpen answers which apps this person gets: (app) => boolean. An app
 * marked admin is an admin's, and one marked downloader is also a
 * downloader's. The terminal is nobody's while the device has it off.
 */
export const useMayOpen = () => {
  const now = role.use();
  const hasTerminal = terminal.use();
  return (app) => {
    if (app?.id === "terminal" && !hasTerminal) return false;
    if (!app || (!app.admin && !app.downloader)) return true;
    if (now === "viewer") return false;
    return now !== "downloader" || Boolean(app.downloader);
  };
};
