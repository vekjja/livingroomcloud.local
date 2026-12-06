// The server converts videos the browser cannot play. These calls list that
// queue and build the stream URL for a video that is ready.

import { getApiUrl, getFetchOptions } from "./api";
import { safeGetItem, safeSetItem } from "./storage";
import { getAuthToken } from "./auth";
import { noteLibraryPositions } from "./watchProgress";

// The library, the player, and the toolbar each ask for this list every few
// seconds. Callers asking at the same moment share one request. The request
// carries the tag of the list already in hand, and the server answers 304
// with no body while nothing has changed, so the polling stays off the link
// a video is playing over. Callers share the returned object and must not
// change it.
let listed = null;
let listFlight = null;

async function askForVideos() {
  const url = `${getApiUrl()}/api/videos`;
  const options = getFetchOptions();
  const known = listed && listed.url === url && listed.tag ? listed : null;
  if (known) options.headers["If-None-Match"] = known.tag;
  const askedAt = performance.now();
  const res = await fetch(url, options);
  if (res.status === 304 && known) {
    noteLibraryPositions(known.list.items, askedAt);
    return known.list;
  }
  if (!res.ok) throw new Error(`Could not list videos (${res.status})`);
  const body = await res.json();
  const list = { items: Array.isArray(body?.items) ? body.items : [], ffmpeg: Boolean(body?.ffmpeg) };
  listed = { url, tag: res.headers.get("ETag") || "", list };
  noteLibraryPositions(list.items, askedAt);
  return list;
}

export function fetchVideos() {
  if (listFlight) return listFlight;
  const flight = askForVideos();
  const done = () => {
    if (listFlight === flight) listFlight = null;
  };
  listFlight = flight;
  flight.then(done, done);
  return flight;
}

export async function renameVideo(path, title, year) {
  const query = new URLSearchParams({ path, title, year: String(year || "") });
  const res = await fetch(
    `${getApiUrl()}/api/videos/rename?${query}`,
    getFetchOptions({ method: "POST" })
  );
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || "Could not rename the video");
  return body.path || path;
}

export async function refreshVideoMetadata(path, title, year) {
  const query = new URLSearchParams({ path, title, year: String(year || "") });
  const res = await fetch(
    `${getApiUrl()}/api/videos/metadata?${query}`,
    getFetchOptions({ method: "POST" })
  );
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || "Could not update the metadata");
  return body.path || path;
}

export async function renameVideoGroup(title, season, name, year) {
  const query = new URLSearchParams({
    title,
    season: String(season || 0),
    name,
    year: String(year || ""),
  });
  const res = await fetch(
    `${getApiUrl()}/api/videos/group/rename?${query}`,
    getFetchOptions({ method: "POST" })
  );
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || "Could not rename the show");
}

export async function refreshVideoGroup(title, season, year) {
  const query = new URLSearchParams({
    title,
    season: String(season || 0),
    year: String(year || ""),
  });
  const res = await fetch(
    `${getApiUrl()}/api/videos/group/metadata?${query}`,
    getFetchOptions({ method: "POST" })
  );
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || "Could not update the metadata");
}

export async function deleteVideoGroup(title, season) {
  const query = new URLSearchParams({ title, season: String(season || 0) });
  const res = await fetch(
    `${getApiUrl()}/api/videos/group/delete?${query}`,
    getFetchOptions({ method: "POST" })
  );
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || "Could not delete the videos");
}

export async function deleteVideo(path) {
  const query = new URLSearchParams({ path });
  const res = await fetch(
    `${getApiUrl()}/api/videos/delete?${query}`,
    getFetchOptions({ method: "POST" })
  );
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || "Could not delete the video");
}

// Whether a conversion keeps the file as it arrived, beside the MP4, for the
// TV to play. The last choice made in this browser is offered again.
const KEEP_KEY = "livingroom.keepOriginal";

export function keepsOriginal() {
  return safeGetItem(KEEP_KEY) === "1";
}

export function rememberKeepOriginal(keep) {
  safeSetItem(KEEP_KEY, keep ? "1" : "0");
}

// convertVideo asks the device to convert a video that is in the library as
// it arrived, so a browser can play it. With `keep` the original stays
// beside the MP4. It answers with the path the video will have when that is
// done.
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

export async function convertVideo(path, keep = false) {
  const query = new URLSearchParams({ path });
  if (keep) query.set("keep", "1");
  const res = await fetch(
    `${getApiUrl()}/api/videos/convert?${query}`,
    getFetchOptions({ method: "POST" })
  );
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `Could not convert (${res.status})`);
  return body.path || path;
}

export async function retryVideo(path) {
  const query = new URLSearchParams({ path });
  const res = await fetch(
    `${getApiUrl()}/api/videos/retry?${query}`,
    getFetchOptions({ method: "POST" })
  );
  if (!res.ok) throw new Error(`Could not retry (${res.status})`);
}

export async function pauseVideo(path) {
  return controlConversion(path, "pause");
}

export async function resumeVideo(path) {
  return controlConversion(path, "resume");
}

// direction is "up", "down", or "top", or "before" to put the video right
// ahead of the one at the path `before` (last when that is empty).
export async function prioritizeVideo(path, direction, before = "") {
  const query = new URLSearchParams({ path, direction });
  if (direction === "before") query.set("before", before);
  const res = await fetch(
    `${getApiUrl()}/api/videos/priority?${query}`,
    getFetchOptions({ method: "POST" })
  );
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || "Could not change the conversion order");
}

async function controlConversion(path, action) {
  const query = new URLSearchParams({ path });
  const res = await fetch(
    `${getApiUrl()}/api/videos/${action}?${query}`,
    getFetchOptions({ method: "POST" })
  );
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `Could not ${action}`);
}

// A <video> element cannot send headers, so the token rides in the query.
export function videoPosterUrl(path) {
  const query = new URLSearchParams({ path });
  const token = getAuthToken();
  if (token) query.set("token", token);
  return `${getApiUrl()}/api/videos/poster?${query}`;
}

export function videoStreamUrl(path, audio = 0, size = 0) {
  const query = new URLSearchParams({ path });
  if (Number(audio) > 0) query.set("audio", String(audio));
  // The size is part of the address so a replaced file is not played from
  // an old cached copy. The same file keeps one address, and the browser
  // can reuse the index it already stored.
  if (Number(size) > 0) query.set("v", String(size));
  const token = getAuthToken();
  if (token) query.set("token", token);
  return `${getApiUrl()}/api/videos/stream?${query}`;
}

// videoOriginalUrl is the file a video arrived as, for a browser that plays
// it without its being converted. The size keeps a replaced file from being
// played from an old cached copy.
export function videoOriginalUrl(path, size = 0) {
  const query = new URLSearchParams({ path, original: "1" });
  if (Number(size) > 0) query.set("v", String(size));
  const token = getAuthToken();
  if (token) query.set("token", token);
  return `${getApiUrl()}/api/videos/stream?${query}`;
}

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

export async function switchVideoAudio(path, audio) {
  const query = new URLSearchParams({ path, audio: String(audio) });
  const res = await fetch(
    `${getApiUrl()}/api/videos/audio?${query}`,
    getFetchOptions({ method: "POST" })
  );
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || "Could not switch the audio");
}

export async function fetchVideoTracks(path) {
  const query = new URLSearchParams({ path });
  const res = await fetch(`${getApiUrl()}/api/videos/tracks?${query}`, getFetchOptions());
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || "Could not read the tracks");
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

export function videoSubtitleUrl(path, index) {
  const query = new URLSearchParams({ path, index: String(index) });
  const token = getAuthToken();
  if (token) query.set("token", token);
  return `${getApiUrl()}/api/videos/subtitles?${query}`;
}

export function underRoot(item, root) {
  const base = String(root || "").replace(/\/+$/, "").toLowerCase();
  return !base || String(item?.path || "").toLowerCase().startsWith(`${base}/`);
}

export function episodeCode(file) {
  const season = Number(file?.season) || 0;
  const episode = Number(file?.episode) || 0;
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
