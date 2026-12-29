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

// What is being shared, or null: { kind, path, title, picture, convert, at,
// duration }. `at` answers with the second it is at now, for a link that
// starts there, and `duration` is how long it is, when that is known.
const asked = createStore(null);
export const useAskedShare = asked.use;

// The players say what they play and where they are in it, so that a link
// to it starts there wherever it is made: on the player, or on its page in
// the library while it plays.
const playing = new Map();

/**
 * tellPosition is told by a player how to ask it: `read` answers with
 * { path, seconds }, or nothing while nothing plays. Answers with a function
 * that takes it back.
 */
export function tellPosition(kind, read) {
  playing.set(kind, read);
  return () => {
    if (playing.get(kind) === read) playing.delete(kind);
  };
}

/** positionOf is the second a video or a song is playing at right now, or null when it is not playing. */
export function positionOf(kind, path) {
  const now = playing.get(kind)?.();
  return now && now.path === path && now.seconds >= 0 ? now.seconds : null;
}

/** askToShare opens the dialog that shares a video or a song. */
export const askToShare = (what) => asked.set(what);
export const closeShare = () => asked.set(null);

/**
 * linkAt is a link that starts at a second. The time is after the "#", which
 * no server is sent: the page that plays it reads it there.
 */
export const linkAt = (url, seconds) => (seconds >= 1 ? `${url}#t=${Math.floor(seconds)}` : url);

/** clockOf is a time as a player shows it: "2:03", or "1:02:03". */
export function clockOf(seconds) {
  const whole = Math.max(0, Math.floor(Number(seconds) || 0));
  const minutes = Math.floor((whole % 3600) / 60);
  const rest = String(whole % 60).padStart(2, "0");
  return whole >= 3600 ? `${Math.floor(whole / 3600)}:${String(minutes).padStart(2, "0")}:${rest}` : `${minutes}:${rest}`;
}

/** secondsOf reads a time that was typed, "2:03", "1:02:03" or "123", or answers NaN. */
export function secondsOf(text) {
  const parts = String(text).trim().split(":");
  if (!parts[0] || parts.length > 3 || parts.some((part) => !/^\d{1,5}$/.test(part))) return NaN;
  return parts.reduce((total, part) => total * 60 + Number(part), 0);
}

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
