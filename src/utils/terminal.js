// The terminal: a shell on the device, over a WebSocket.
//
// The shell belongs to a session on the device, which outlives the
// connection for a while. A page that is loaded again, or a phone that was
// locked, comes back to the same shell and to what it printed meanwhile.
// This browser tab remembers which session is its own.

import { apiJson, getApiUrl } from "./api";
import { getAuthToken } from "./auth";

const SESSION_KEY = "livingroom.terminal.session";

function remembered() {
  try {
    return sessionStorage.getItem(SESSION_KEY) || "";
  } catch {
    return "";
  }
}

function remember(id) {
  try {
    if (id) sessionStorage.setItem(SESSION_KEY, id);
    else sessionStorage.removeItem(SESSION_KEY);
  } catch {
    // Private browsing. A new shell each time, then.
  }
}

/**
 * terminalStatus asks whether a terminal can be opened from here:
 * { available, reason, password }. The reason is "remote" away from the
 * device's own network, and "address" on a device without a password that
 * was reached by a name that is not a local one. `password` is whether the
 * device asks for one: without it, the dashboard warns before it goes on.
 */
export const terminalStatus = () => apiJson("/api/terminal", { timeoutMs: 8000 });

/**
 * openTerminal connects to this tab's shell, or starts one.
 * @param {Object} options
 * @param {number} options.cols
 * @param {number} options.rows
 * @param {boolean} [options.fresh] - Start a new shell, whatever is remembered.
 * @param {(info: Object) => void} options.onReady - The shell is there: { user,
 *   host, shell, sudo, resumed, replaced }. `resumed` is a shell this tab had
 *   before, about to print again what it printed. `replaced` is a new one in
 *   place of one that is gone.
 * @param {(bytes: Uint8Array) => void} options.onOutput - What the shell prints.
 * @param {(end: {reason: string, code?: number}) => void} options.onEnd - The
 *   connection is over. The reason is "exit" when the shell ended, "moved"
 *   when it was opened in another tab, "full", "unauthorized" or "failed"
 *   when the device said no, and "lost" when the connection just dropped.
 * @returns what types into it, resizes it, ends the shell, and lets go of
 *   the connection without ending the shell.
 */
export function openTerminal({ cols, rows, fresh = false, onReady, onOutput, onEnd }) {
  const base = getApiUrl() || window.location.origin;
  const socket = new WebSocket(`${base.replace(/^http/, "ws")}/api/terminal`);
  socket.binaryType = "arraybuffer";
  const had = fresh ? "" : remembered();
  let reason = "";
  let code;
  const say = (message) => {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
  };
  // The token goes in the first message and not in the address, which is
  // written to the device's log.
  socket.onopen = () => say({ type: "open", token: getAuthToken() || "", id: had, cols, rows });
  socket.onmessage = ({ data }) => {
    if (typeof data !== "string") {
      onOutput(new Uint8Array(data));
      return;
    }
    const message = JSON.parse(data);
    if (message.type === "ready") {
      remember(message.id);
      onReady({ ...message, resumed: Boolean(message.resumed), replaced: Boolean(had) && !message.resumed });
    } else if (message.type === "exit") {
      remember("");
      reason = "exit";
      code = message.code;
    } else if (message.type === "moved") {
      reason = "moved";
    } else if (message.type === "error") {
      reason = message.error || "failed";
    }
  };
  socket.onclose = () => onEnd({ reason: reason || "lost", code });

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
