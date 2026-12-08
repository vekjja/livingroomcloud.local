// What to watch and to play next. The device finds it from what was watched
// and played. The dashboard knows what is on the device, and sorts them into
// what can be started now and what would have to be fetched first.

import { useState } from "react";
import { requestModuleOpen } from "../components/modules/moduleFocus";
import { useCanDownload } from "./access";
import { apiJson } from "./api";
import { useLive } from "./live";
import { polled } from "./polled";
import { createRequest } from "./request";
import { liveTorrents } from "./torrents";

/** The suggestions: { items, asking }. Each is { key, kind, title, artist, year, season, about, art, link, because }. */
export const liveVideoSuggestions = polled("/api/suggestions/videos", "the suggestions");
export const liveMusicSuggestions = polled("/api/suggestions/music", "the suggestions");

const NONE = [];

/**
 * useSuggestions keeps a list of them. The device takes a while to find them
 * the first time, and is asked again until it has. After that they change
 * with what is watched, which is not worth asking for often.
 */
export function useSuggestions(live, enabled) {
  const [state, setState] = useState({ items: NONE, asking: true });
  useLive(live, {
    every: state.asking ? 8000 : 5 * 60 * 1000,
    enabled,
    onData: (next) => setState({ items: next.items || NONE, asking: Boolean(next.asking) }),
    // They are an extra. Without them the library is as it was.
    onError: (err) => console.warn("✨ Error loading suggestions:", err.message),
  });
  return state.items;
}

/** dismissSuggestion takes one away for good. */
export async function dismissSuggestion(item) {
  await apiJson("/api/suggestions/dismiss", { json: { key: item.key }, fallback: "Could not take that away" });
  const live = item.kind === "artist" || item.kind === "album" ? liveMusicSuggestions : liveVideoSuggestions;
  live.refresh().catch(() => {});
}

// What is like one thing does not change while the page is open.
const similar = new Map();

/** fetchSimilar answers with what is like a film, a show or an artist: { kind, title, year, imdb }. */
export function fetchSimilar(about) {
  const key = JSON.stringify([about.kind, about.title, about.year || 0]);
  if (!similar.has(key)) {
    const asked = apiJson("/api/suggestions/similar", { query: about, timeoutMs: 120000, fallback: "Could not look for something similar" }).then((body) => body.items || NONE);
    similar.set(key, asked);
    // One that failed, or found nothing while the services rested, is asked
    // again the next time.
    asked.then(
      (items) => items.length || similar.delete(key),
      () => similar.delete(key)
    );
  }
  return similar.get(key);
}

/**
 * plainName is a name as it is compared: without capitals, accents,
 * punctuation, what is in brackets, or a leading "the".
 */
export const plainName = (name) =>
  String(name || "")
    .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim()
    .replace(/^the\s+/, "")
    .replace(/&/g, "and")
    .replace(/[^\p{L}\p{N}]/gu, "");

/** What a search window is asked to look for: { query, about }. */
export const torrentSearch = createRequest();

const pad = (number) => String(number).padStart(2, "0");

function queryFor({ kind, title, artist, year, season }) {
  if (kind === "album") return `${artist} ${title}`;
  if (kind === "season") return `${title} S${pad(season)}`;
  return kind === "movie" && year ? `${title} ${year}` : title;
}

/** findToDownload opens the torrent search with a suggestion already searched for. */
export function findToDownload(item) {
  // A search takes punctuation for something to be found.
  const query = queryFor(item).replace(/[^\p{L}\p{N}\s'-]/gu, " ").replace(/\s+/g, " ").trim();
  torrentSearch.send({ query, about: item });
  requestModuleOpen({ type: "torrents" });
}

/** useCanFetch says whether something that is not on the device can be got: by this person, and on this device. */
export function useCanFetch(enabled = true) {
  const allowed = useCanDownload();
  const [configured, setConfigured] = useState(false);
  useLive(liveTorrents, { every: 60000, enabled: enabled && allowed, onData: (next) => setConfigured(next.configured) });
  return allowed && configured;
}
