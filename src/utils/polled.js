import { apiRequest } from "./api";
import { createLive } from "./live";

/**
 * polled keeps one answer of the device current. Each request carries the tag
 * of the answer already in hand, and the server answers 304 with no body
 * while nothing has changed. The same answer is then the same object, which
 * renders nothing. Everybody shares it and must not change it.
 * @param {string} path
 * @param {string} what - What it is, for a message when it cannot be read.
 */
export function polled(path, what) {
  let known = null;
  return createLive(async () => {
    const res = await apiRequest(path, {
      timeoutMs: 30000,
      headers: known?.tag ? { "If-None-Match": known.tag } : undefined,
    });
    if (res.status !== 304 || !known) {
      if (!res.ok) throw new Error(`Could not read ${what} (${res.status})`);
      known = { tag: res.headers.get("ETag") || "", body: await res.json() };
    }
    return known.body;
  });
}
