// Plays a video that has not been converted, without converting it.
//
// There are two ways, tried in this order:
//
//   "file"   The file itself, in the page's <video> element. Chrome and
//            Edge play H.264 and HEVC in an MKV as they do in an MP4, when
//            the sound is one they play too.
//   "remux"  The device repackages the video as it is read: the picture
//            (H.264, HEVC or AV1) as it is, the sound as AAC, in MP4
//            pieces (see remuxStream.js).
//            That is how Safari, which opens no MKV, plays one, and how any
//            browser gets the sound of a video whose sound is Dolby or DTS.
//
// What a browser can do is worked out from the video's tracks, and found
// out for certain by trying: a way that fails is dropped, the next is
// tried, and when none is left the dashboard offers to convert the video.

import { fetchVideoTracks, videoOriginalUrl } from "../../../utils/videoLibrary";
import { canRemux } from "./remuxStream";

// Sound every browser that plays the picture also plays.
const NATIVE_SOUND = new Set(["aac", "mp3", "opus", "vorbis", "flac"]);
// Dolby sound, and how to ask whether the browser plays it itself.
const DOLBY = { ac3: 'audio/mp4; codecs="ac-3"', eac3: 'audio/mp4; codecs="ec-3"' };
// How to ask whether the browser opens a kind of file. MP4 and its
// relatives every browser opens.
const CONTAINERS = {
  mp4: "",
  m4v: "",
  mov: "",
  mkv: "video/x-matroska",
  webm: "video/webm",
};

// The name a picture goes by in MP4, for the kinds the device repackages.
// AV1 is one of them, though only a phone or laptop with an AV1 decoder
// plays it: an iPhone 15 Pro or newer, and most others made since 2023.
function pictureCodec(picture) {
  if (picture?.codec === "h264") return "avc1.640028";
  if (picture?.codec === "hevc") return picture.tenBit ? "hvc1.2.4.L120.90" : "hvc1.1.6.L120.90";
  if (picture?.codec === "av1") return picture.tenBit ? "av01.0.08M.10" : "av01.0.08M.08";
  return "";
}

function canShow(picture, probe) {
  if (!picture) return false;
  const can = (type) => probe.canPlayType(type) !== "";
  const codec = pictureCodec(picture);
  if (codec) return can(`video/mp4; codecs="${codec}"`);
  switch (picture.codec) {
    case "vp9":
      return can('video/webm; codecs="vp9"');
    case "vp8":
      return can('video/webm; codecs="vp8"');
    default:
      return false;
  }
}

function opens(path, probe) {
  const ext = String(path || "").split(".").pop().toLowerCase();
  if (!(ext in CONTAINERS)) return false;
  return !CONTAINERS[ext] || probe.canPlayType(CONTAINERS[ext]) !== "";
}

function playsSound(track, probe) {
  const codec = String(track?.codec || "");
  if (!codec || NATIVE_SOUND.has(codec)) return true;
  return Boolean(DOLBY[codec] && probe.canPlayType(DOLBY[codec]));
}

/** preferredAudio is the place in the list of the track to start with: English, else the first. */
function preferredAudio(audios) {
  const list = Array.isArray(audios) ? audios : [];
  const english = list.findIndex((track) => /^en/i.test(String(track?.language || "")));
  return english >= 0 ? english : 0;
}

// The ways left to play each video in this browser, best first. An empty
// list is a video that has to be converted.
const ways = new Map();

/**
 * waysFor is every way this browser may play a video without its being
 * converted, best first. `name` is the file's, `tracks` what is in it, and
 * `original` the address of the file itself.
 */
export function waysFor(name, tracks, original) {
  const out = [];
  if (typeof document === "undefined") return out;
  const probe = document.createElement("video");
  const audio = preferredAudio(tracks.audios);
  // The file plays its own first sound track. When another is the one to
  // hear, the device has to pick it.
  if (canShow(tracks.video, probe) && opens(name, probe) && audio === 0 && playsSound(tracks.audios[0], probe)) {
    out.push({ mode: "file", url: original });
  }
  const codec = pictureCodec(tracks.video);
  if (tracks.repackage && tracks.duration > 0 && codec) {
    const mime = `video/mp4; codecs="${tracks.audios.length ? `${codec}, mp4a.40.2` : codec}"`;
    if (canRemux(mime)) out.push({ mode: "remux", mime, duration: tracks.duration, audio });
  }
  return out;
}

/**
 * planDirect says how this browser can play a video without converting it,
 * or null when it cannot: { mode: "file", url }, or
 * { mode: "remux", mime, duration, audio }.
 */
export async function planDirect(file) {
  if (!file?.path) return null;
  if (!ways.has(file.path)) {
    try {
      ways.set(file.path, waysFor(file.path, await fetchVideoTracks(file.path), videoOriginalUrl(file.path, file.size)));
    } catch (err) {
      console.warn("🎬 Could not read the video's tracks:", err?.message || err);
      // Not remembered: the next try may reach the device.
      return null;
    }
  }
  return ways.get(file.path)[0] || null;
}

/**
 * directFailed remembers that the way this browser was playing the video
 * did not work, so the next way is tried, or none.
 */
export function directFailed(path) {
  const left = ways.get(path);
  if (path) ways.set(path, left ? left.slice(1) : []);
}
