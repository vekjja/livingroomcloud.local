// The server converts videos the browser cannot play. These calls list that
// queue and build the stream URL for a video that is ready.

import { apiJson, apiRequest, getApiUrl, mediaUrl } from "./api";
import { createLive } from "./live";
import { safeGetItem, safeSetItem } from "./storage";
import { noteLibraryPositions } from "./watchProgress";

// The list is asked for every few seconds. The request carries the tag of
// the list already in hand, and the server answers 304 with no body while
// nothing has changed, so the polling stays off the link a video is playing
// over. The same list is then the same object, which renders nothing.
// Everybody shares it and must not change it.
let listed = null;

/**
 * inLine says whether a library video is waiting to be converted, or being
 * converted. It stays in the library meanwhile, and can be watched as it is.
 */
export const inLine = (item) =>
  Boolean(item?.convert) && !item.filing && ["queued", "converting", "paused"].includes(item.status);

/** convertedPath is what a library video is called once it has been converted. */
export const convertedPath = (path) => `${path.replace(/\.[^./]+$/, "")}.mp4`;

// In a new list, most videos are as they were. Those keep the object they
// had, and so does the list of the ready ones when none of them changed. In
// that list a video that is being converted is without its progress, so a
// conversion draws nothing in the library until it is done.
let known = new Map();

function onShelf(item, before) {
  if (item.status === "ready") return { item };
  if (!inLine(item)) return null;
  const { progress, order, ...still } = item;
  const text = JSON.stringify(still);
  return before?.text === text ? before : { text, item: still };
}

function keepKnown(items) {
  const next = new Map();
  const kept = items.map((item) => {
    const text = JSON.stringify(item);
    const before = known.get(item.path);
    const entry = before?.text === text ? before : { text, item, shelf: onShelf(item, before?.shelf) };
    next.set(item.path, entry);
    return entry.item;
  });
  known = next;
  return kept;
}

// A video the device has more than once is watched as one: the copy the
// device picked, which has the others in `copies`. Each of those names it
// in `copyOf` and is left out here.
function readyOf(items) {
  const ready = items.map((item) => known.get(item.path).shelf?.item).filter((item) => item && !item.copyOf);
  const before = listed?.list.ready;
  return before?.length === ready.length && ready.every((item, i) => item === before[i]) ? before : ready;
}

async function askForVideos() {
  const askedAt = performance.now();
  const res = await apiRequest("/api/videos", {
    timeoutMs: 20000,
    headers: listed?.tag ? { "If-None-Match": listed.tag } : undefined,
  });
  if (res.status !== 304 || !listed) {
    if (!res.ok) throw new Error(`Could not list videos (${res.status})`);
    const body = await res.json();
    const items = keepKnown(Array.isArray(body?.items) ? body.items : []);
    listed = { tag: res.headers.get("ETag") || "", list: { items, ready: readyOf(items), ffmpeg: Boolean(body?.ffmpeg) } };
  }
  noteLibraryPositions(listed.list.items, askedAt);
  return listed.list;
}

/**
 * The library: { items, ready, ffmpeg }. `items` is every video and `ready`
 * the ones that can be watched, each once however many copies there are. The toolbar, the library, the player and the
 * conversions all watch this one list.
 */
export const liveVideos = createLive(askForVideos);

// These are work on the device's disk, and some ask the internet about a
// title, so they take as long as they take.
const post = (action, query, fallback) =>
  apiJson(`/api/videos/${action}`, { method: "POST", query, fallback, timeoutMs: 0 });

export async function renameVideo(path, title, year) {
  const body = await post("rename", { path, title, year }, "Could not rename the video");
  return body.path || path;
}

export async function refreshVideoMetadata(path, title, year) {
  const body = await post("metadata", { path, title, year }, "Could not update the metadata");
  return body.path || path;
}

// A group is a show, or one season of it when `season` is above zero.
export const renameVideoGroup = (title, season, name, year) =>
  post("group/rename", { title, season: season || 0, name, year }, "Could not rename the show");

export const refreshVideoGroup = (title, season, year) =>
  post("group/metadata", { title, season: season || 0, year }, "Could not update the metadata");

export const deleteVideoGroup = (title, season) =>
  post("group/delete", { title, season: season || 0 }, "Could not delete the videos");

export const deleteVideo = (path) => post("delete", { path }, "Could not delete the video");

// Of a video the library has more than once, the copy to list and play.
export const pickVideo = (path) => post("pick", { path }, "Could not pick that copy");

// Whether a conversion keeps the file as it arrived, beside the MP4, for the
// TV to play. The last choice made in this browser is offered again.
const KEEP_KEY = "livingroom.keepOriginal";

export function keepsOriginal() {
  return safeGetItem(KEEP_KEY) === "1";
}

export function rememberKeepOriginal(keep) {
  safeSetItem(KEEP_KEY, keep ? "1" : "0");
}

// The server names each thing a conversion does in a log's terms, such as
// "MKV to MP4" or "AC-3 audio to AAC". These say the same in everyday words.
const DOLBY_SOUND = new Set(["AC-3", "E-AC-3", "TrueHD"]);
const CHANGE_WORDS = [
  [/^HEVC named for Safari$/, () => "a Safari-friendly relabel"],
  [/^(.+) video to H\.264$/, (from) => `the picture redone in H.264 (from ${from})`],
  [/^(.+) audio to AAC$/, (from) => `${DOLBY_SOUND.has(from) ? `Dolby sound (${from})` : `${from} sound`} remixed to AAC`],
  [/^English audio$/, () => "the English sound moved up front"],
  [/^(.+) to MP4$/, (from) => `${from} repacked as MP4`],
  [/^text subtitles to mov_text$/, () => "subtitles brought along"],
  [/^drops (\d+) picture-based subtitle track\(s\)$/, (n) => `${n} picture subtitle${n === "1" ? "" : "s"} left behind (browsers can't show them)`],
  [/^Audio to (.+)$/, (track) => `sound switched to ${track}`],
];

/** friendlyChanges says what each of a conversion's changes does, plainly. */
export function friendlyChanges(changes) {
  return (Array.isArray(changes) ? changes : []).map((change) => {
    for (const [pattern, say] of CHANGE_WORDS) {
      const match = pattern.exec(change);
      if (match) return say(...match.slice(1));
    }
    return change;
  });
}

/** changesSentence lists a conversion's changes as one phrase: "a, b and c". */
export function changesSentence(changes) {
  const words = friendlyChanges(changes);
  if (words.length < 2) return words[0] || "";
  return `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

// convertVideo asks the device to convert a video that is in the library as
// it arrived, so a browser can play it. With `keep` the original stays
// beside the MP4. It answers with the path the video will have when that is
// done.
export async function convertVideo(path, keep = false) {
  const body = await post("convert", { path, keep: keep ? 1 : "" }, "Could not convert the video");
  return body.path || path;
}

/**
 * convertVideoGroup asks for every episode of a group that a browser cannot
 * play as it is. It answers with how many joined the line and how many could
 * not: { queued, failed }.
 */
export async function convertVideoGroup(title, season, keep = false) {
  const body = await post("group/convert", { title, season: season || 0, keep: keep ? 1 : "" }, "Could not convert the episodes");
  return { queued: Number(body.queued) || 0, failed: Number(body.failed) || 0 };
}

export const retryVideo = (path) => post("retry", { path }, "Could not retry");
export const pauseVideo = (path) => post("pause", { path }, "Could not pause");
export const resumeVideo = (path) => post("resume", { path }, "Could not resume");

// direction is "up", "down", or "top", or "before" to put the video right
// ahead of the one at the path `before` (last when that is empty).
export const prioritizeVideo = (path, direction, before = "") =>
  post("priority", { path, direction, before }, "Could not change the conversion order");

/**
 * videoPosterUrl is the address of a picture of the library. `small` asks for
 * the small copy the device keeps of it, which is what a list shows: a phone
 * has neither the link nor the memory for a shelf of full posters.
 */
export const videoPosterUrl = (path, small = false) => mediaUrl("/api/videos/poster", small ? { path, small: 1 } : { path });

// The size is part of a stream's address so a replaced file is not played
// from an old cached copy. The same file keeps one address, and the browser
// can reuse the index it already stored.
const sizeTag = (size) => (Number(size) > 0 ? size : "");

export const videoStreamUrl = (path, audio = 0, size = 0) =>
  mediaUrl("/api/videos/stream", { path, audio: Number(audio) > 0 ? audio : "", v: sizeTag(size) });

// videoOriginalUrl is the file a video arrived as, for a browser that plays
// it without its being converted.
export const videoOriginalUrl = (path, size = 0) =>
  mediaUrl("/api/videos/stream", { path, original: 1, v: sizeTag(size) });

// videoRepackageUrl is a video that has not been converted, repackaged by
// the device as it is read, from `seconds` in and with the audio track at
// `audio` in the track list. It is read with fetch, which sends the token
// in a header.
export function videoRepackageUrl(path, seconds = 0, audio = -1) {
  const query = new URLSearchParams({ path });
  const start = Math.max(0, Number(seconds) || 0);
  if (start > 0) query.set("t", start.toFixed(3));
  if (Number(audio) >= 0) query.set("audio", String(audio));
  return `${getApiUrl()}/api/videos/repackage?${query}`;
}

export const switchVideoAudio = (path, audio) => post("audio", { path, audio }, "Could not switch the audio");

export async function fetchVideoTracks(path) {
  return readTracks(
    await apiJson("/api/videos/tracks", {
      query: { path },
      fallback: "Could not read the tracks",
      timeoutMs: 0,
    })
  );
}

/** readTracks is the device's answer about the tracks of a video, with nothing missing. */
export function readTracks(body) {
  return {
    audios: Array.isArray(body?.audios) ? body.audios : [],
    subs: Array.isArray(body?.subs) ? body.subs : [],
    // The picture's codec: { codec, width, height, tenBit }, or null.
    video: body?.video && typeof body.video === "object" ? body.video : null,
    // The video's length in seconds, and whether the device can repackage
    // it for a browser as it is watched.
    duration: Number(body?.duration) || 0,
    repackage: Boolean(body?.repackage),
  };
}

export const videoSubtitleUrl = (path, index) => mediaUrl("/api/videos/subtitles", { path, index });

/**
 * SPECIALS is the season a show's specials and shorts are in. The device puts
 * them there, after the other seasons, so they are listed with their show.
 */
export const SPECIALS = 1000;

export function episodeCode(file) {
  const season = Number(file?.season) || 0;
  const episode = Number(file?.episode) || 0;
  if (season === SPECIALS) return "Special";
  if (season <= 0 || episode <= 0) return "";
  const code = `S${String(season).padStart(2, "0")}E${String(episode).padStart(2, "0")}`;
  const end = Number(file?.episodeTo) || 0;
  if (end > episode) return `${code}–E${String(end).padStart(2, "0")}`;
  return code;
}

export function shownRating(file) {
  const rating = String(file?.rating || "").trim();
  if (!rating || rating.toUpperCase() === "N/A") return "";
  return rating;
}

export function imdbUrl(id) {
  const imdb = String(id || "").trim();
  if (!/^tt\d+$/.test(imdb)) return "";
  return `https://www.imdb.com/title/${imdb}/`;
}
