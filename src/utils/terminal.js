// The terminal: a shell on the device, over a WebSocket.
//
// The shell belongs to a session on the device, which outlives the
// connection for a while. A page that is loaded again, or a phone that was
// locked, comes back to the same shell and to what it printed meanwhile.
// This browser tab remembers which session is its own.

import { setTerminalOn } from "./access";
import { apiJson, getApiUrl } from "./api";
import { getAuthToken } from "./auth";

const SESSION_KEY = "livingroom.terminal.session";
// What the device gave for the terminal's password. It is good until nobody
// has used it for a while, and saves asking again when a connection drops.
const PASS_KEY = "livingroom.terminal.pass";

function remembered(key = SESSION_KEY) {
  try {
    return sessionStorage.getItem(key) || "";
  } catch {
    return "";
  }
}

function remember(id, key = SESSION_KEY) {
  try {
    if (id) sessionStorage.setItem(key, id);
    else sessionStorage.removeItem(key);
  } catch {
    // Private browsing. A new shell each time, then.
  }
}

/** hasTerminalPass is whether this tab was let in, and may still be. */
export const hasTerminalPass = () => Boolean(remembered(PASS_KEY));

// The same for hidden files, which take that password away from home. It is
// apart, as closing the terminal locks only the terminal.
const FILES_PASS_KEY = "livingroom.files.pass";

/** filesPass is what gets hidden files away from home, or empty. */
export const filesPass = () => remembered(FILES_PASS_KEY);

/** unlockFiles gives the terminal's password for hidden files. */
export async function unlockFiles(password) {
  const { pass } = await apiJson("/api/terminal/unlock", { json: { password }, fallback: "Could not check the password" });
  remember(pass, FILES_PASS_KEY);
}

/** forgetTerminalPass has the terminal ask for its password again. */
export const forgetTerminalPass = () => remember("", PASS_KEY);

/**
 * terminalStatus asks whether a terminal can be opened from here:
 * { enabled, available, reason, password, locked, remote, kept }. `enabled`
 * is whether the device has a terminal at all. The reason is "remote"
 * away from the device's own network while the terminal has no password, and
 * "address" on a device without a password that was reached by a name that is
 * not a local one. `password` is whether the device asks for one: without it,
 * the dashboard warns before it goes on. `locked` is whether the terminal has
 * one of its own, and `remote` whether this is away from home. `kept` is
 * whether changing that one takes the one there is now.
 */
export const terminalStatus = () => apiJson("/api/terminal", { timeoutMs: 8000 });

/**
 * setTerminalEnabled turns the device's terminal on or off, and the app in
 * this dashboard with it. On is for an admin at home.
 */
export async function setTerminalEnabled(enabled) {
  const { enabled: now } = await apiJson("/api/terminal/enabled", { method: "PUT", json: { enabled }, timeoutMs: 20000, fallback: "Could not save that" });
  setTerminalOn(now);
  return now;
}

/** setTerminalPassword sets or changes the terminal's password. An empty one removes it. `current` is the one there is now. */
export const setTerminalPassword = ({ current, password }) =>
  apiJson("/api/terminal/password", { method: "PUT", json: { current, password }, timeoutMs: 20000, fallback: "Could not save the password" });

/**
 * openTerminal connects to this tab's shell, or starts one.
 * @param {Object} options
 * @param {number} options.cols
 * @param {number} options.rows
 * @param {boolean} [options.fresh] - Start a new shell, whatever is remembered.
 * @param {string} [options.password] - The terminal's own, when it has one and this tab has not been let in yet.
 * @param {(info: Object) => void} options.onReady - The shell is there: { user,
 *   host, shell, sudo, resumed, replaced }. `resumed` is a shell this tab had
 *   before, about to print again what it printed. `replaced` is a new one in
 *   place of one that is gone.
 * @param {(bytes: Uint8Array) => void} options.onOutput - What the shell prints.
 * @param {(end: {reason: string, code?: number, wait?: number}) => void} options.onEnd -
 *   The connection is over. The reason is "exit" when the shell ended, "moved"
 *   when it was opened in another tab, "full", "unauthorized" or "failed"
 *   when the device said no, and "lost" when the connection just dropped. It
 *   is "password" when the terminal's password is missing or wrong, and
 *   "locked" after too many wrong ones, for `wait` seconds.
 * @returns what types into it, resizes it, ends the shell, and lets go of
 *   the connection without ending the shell.
 */
export function openTerminal({ cols, rows, fresh = false, password = "", onReady, onOutput, onEnd }) {
  const base = getApiUrl() || window.location.origin;
  const socket = new WebSocket(`${base.replace(/^http/, "ws")}/api/terminal`);
  socket.binaryType = "arraybuffer";
  const had = fresh ? "" : remembered();
  let reason = "";
  let code;
  let wait;
  const say = (message) => {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
  };
  // The token and the password go in the first message and not in the
  // address, which is written to the device's log.
  socket.onopen = () => say({ type: "open", token: getAuthToken() || "", id: had, password, pass: password ? "" : remembered(PASS_KEY), cols, rows });
  socket.onmessage = ({ data }) => {
    if (typeof data !== "string") {
      onOutput(new Uint8Array(data));
      return;
    }
    const message = JSON.parse(data);
    if (message.type === "ready") {
      remember(message.id);
      remember(message.pass, PASS_KEY);
      onReady({ ...message, resumed: Boolean(message.resumed), replaced: Boolean(had) && !message.resumed });
    } else if (message.type === "exit") {
      remember("");
      reason = "exit";
      code = message.code;
    } else if (message.type === "moved") {
      reason = "moved";
    } else if (message.type === "error") {
      reason = message.error || "failed";
      wait = message.wait;
      if (reason === "password") forgetTerminalPass();
    }
  };
  socket.onclose = () => onEnd({ reason: reason || "lost", code, wait });

  const encoder = new TextEncoder();
  const send = (bytes) => {
    if (socket.readyState === WebSocket.OPEN) socket.send(bytes);
  };
  return {
    type: (text) => send(encoder.encode(text)),
    // What a mouse reports is bytes, each in one character.
    typeBytes: (text) => send(Uint8Array.from(text, (char) => char.charCodeAt(0) & 255)),
    resize: (nextCols, nextRows) => say({ type: "resize", cols: nextCols, rows: nextRows }),
    end() {
      remember("");
      say({ type: "end" });
    },
    close() {
      socket.onclose = null;
      socket.onmessage = null;
      socket.close();
    },
  };
}
