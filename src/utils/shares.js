// Links that let somebody without an account watch one video or listen to
// one song. The device keeps them, and an admin makes them.

import { apiJson } from "./api";
import { createLive, createStore } from "./live";

/** The links that are out: { links, reason }. reason is why none can be made now, or "". */
export const liveShares = createLive(() => apiJson("/api/shares", { timeoutMs: 20000 }));

/** makeShare makes a link: { kind, path, password, once, days }. Without days it lasts until it is removed. */
export async function makeShare(share) {
  const made = await apiJson("/api/shares", { json: share, timeoutMs: 30000, fallback: "The link could not be made" });
  liveShares.refresh().catch(() => {});
  return made;
}

export async function removeShare(id) {
  await apiJson("/api/shares/remove", { json: { id }, fallback: "The link could not be removed" });
  await liveShares.refresh().catch(() => {});
}

// What is being shared, or null: { kind, path, title, picture, convert }.
const asked = createStore(null);
export const useAskedShare = asked.use;

/** askToShare opens the dialog that shares a video or a song. */
export const askToShare = (what) => asked.set(what);
export const closeShare = () => asked.set(null);

const onPhone = () => window.matchMedia("(pointer: coarse)").matches;

/**
 * sheetFor is how a link gets to the share sheet of a phone: "here" when the
 * browser opens it, or the address of a page that does. A browser has none
 * for a page on plain http, as the dashboard is at home, so that page is on
 * livingroom.cloud. The link is after the "#", which is not sent to it. On a
 * computer it is "", as a link is copied there.
 */
export function sheetFor({ url, title }) {
  if (!onPhone()) return "";
  if (navigator.share) return "here";
  if (window.isSecureContext || !new URL(url).hostname.endsWith(".livingroom.cloud")) return "";
  return `https://livingroom.cloud/share#${new URLSearchParams({ url, title })}`;
}

/** openSheet opens the phone's share sheet. Closing it without choosing is no failure. */
export const openSheet = ({ url, title }) => navigator.share({ url, title }).catch(() => {});

/** untilWords is when a link ends: "Ends tomorrow". */
export function untilWords(ends) {
  if (!ends) return "Never ends";
  const hours = (ends - Date.now()) / 3600000;
  if (hours < 1) return "Ends within the hour";
  if (hours < 24) return `Ends in ${Math.round(hours)} ${Math.round(hours) === 1 ? "hour" : "hours"}`;
  const days = Math.round(hours / 24);
  return days === 1 ? "Ends tomorrow" : `Ends in ${days} days`;
}
