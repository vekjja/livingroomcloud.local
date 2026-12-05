// Plays a video that has not been converted, in the browser, as it is.
//
// The picture is the file's own, in the page's <video> element: Chrome and
// Edge play H.264 and HEVC in an MKV as they do in an MP4. The sound is the
// element's too when the browser plays it. Dolby sound (AC-3, E-AC-3) most
// browsers cannot play, so it is decoded here with Mediabunny's AC-3
// decoder and played through Web Audio, following the picture's clock, with
// the element muted.
//
// Whether a video can be played this way is worked out from its tracks, and
// found out for certain by trying: a file the browser turns down is
// remembered, and the dashboard offers to convert it instead.

import { fetchVideoTracks, videoOriginalUrl } from "../../../utils/videoLibrary";

// Sound every browser that plays the picture also plays.
const NATIVE_SOUND = new Set(["aac", "mp3", "opus", "vorbis", "flac"]);
// Dolby sound, and how to ask whether the browser plays it itself.
const DOLBY = { ac3: 'audio/mp4; codecs="ac-3"', eac3: 'audio/mp4; codecs="ec-3"' };
// How far Web Audio may drift from the picture before it is started again.
const MAX_DRIFT = 0.2;

function canShow(picture) {
  if (!picture || typeof document === "undefined") return false;
  const probe = document.createElement("video");
  const can = (type) => probe.canPlayType(type) !== "";
  switch (picture.codec) {
    case "h264":
      return can('video/mp4; codecs="avc1.640028"');
    case "hevc":
      return can(picture.tenBit ? 'video/mp4; codecs="hvc1.2.4.L120.90"' : 'video/mp4; codecs="hvc1.1.6.L120.90"');
    case "vp9":
      return can('video/webm; codecs="vp9"');
    case "vp8":
      return can('video/webm; codecs="vp8"');
    case "av1":
      return can('video/mp4; codecs="av01.0.08M.08"');
    default:
      return false;
  }
}

// What was worked out or found for each video: a plan, or null for one
// this browser cannot play as it is.
const plans = new Map();

/**
 * planDirect says how this browser can play a video as it is, or null when
 * it cannot: { url, sound }, where sound is "native" or "decoded".
 */
export async function planDirect(file) {
  if (!file?.path) return null;
  if (plans.has(file.path)) return plans.get(file.path);
  let plan = null;
  try {
    const tracks = await fetchVideoTracks(file.path);
    if (canShow(tracks.video)) {
      const codec = String(tracks.audios[0]?.codec || "");
      const probe = document.createElement("video");
      let sound = null;
      if (!codec || NATIVE_SOUND.has(codec)) sound = "native";
      else if (DOLBY[codec]) sound = probe.canPlayType(DOLBY[codec]) ? "native" : "decoded";
      if (sound) plan = { url: videoOriginalUrl(file.path, file.size), sound };
    }
  } catch (err) {
    console.warn("🎬 Could not read the video's tracks:", err?.message || err);
    // Not remembered: the next try may reach the device.
    return null;
  }
  plans.set(file.path, plan);
  return plan;
}

/** directFailed remembers that this browser could not play the video as it is. */
export function directFailed(path) {
  if (path) plans.set(path, null);
}

let registered = false;

/**
 * attachDecodedSound plays the sound of the file at url through Web Audio,
 * in step with video, and mutes the element. It answers with
 * { setVolume, setMuted, dispose }, or throws when this browser cannot
 * decode that sound either.
 */
export async function attachDecodedSound(video, url, { volume = 1, muted = false } = {}) {
  // Loaded when needed: most videos never need it.
  const [{ ALL_FORMATS, AudioBufferSink, Input, UrlSource }, { registerAc3Decoder }] = await Promise.all([
    import("mediabunny"),
    import("@mediabunny/ac3"),
  ]);
  if (!registered) {
    registerAc3Decoder();
    registered = true;
  }
  const input = new Input({ source: new UrlSource(url), formats: ALL_FORMATS });
  let track = null;
  try {
    track = await input.getPrimaryAudioTrack();
    if (!track || !(await track.canDecode())) throw new Error("This browser cannot play this video's sound");
  } catch (err) {
    input.dispose();
    throw err;
  }
  return follow(video, input, new AudioBufferSink(track), volume, muted);
}

function follow(video, input, sink, volume, muted) {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  const ctx = new Ctx();
  const gain = ctx.createGain();
  let level = volume;
  let silent = muted;
  gain.gain.value = silent ? 0 : level;
  gain.connect(ctx.destination);
  video.muted = true;

  const nodes = new Set();
  let iter = null;
  let runId = 0;
  let started = 0;
  let base = 0;
  let rate = 1;

  // Where the sound is in the film, by the Web Audio clock.
  const clock = () => base + (ctx.currentTime - started) * rate;

  function halt() {
    runId += 1;
    const current = iter;
    iter = null;
    current?.return?.()?.catch?.(() => {});
    for (const node of nodes) {
      try {
        node.stop();
      } catch {
        // Already stopped.
      }
    }
    nodes.clear();
  }

  function waitUntilNeeded(timestamp, id) {
    return new Promise((resolve) => {
      const timer = setInterval(() => {
        if (id !== runId || timestamp - clock() < 1) {
          clearInterval(timer);
          resolve();
        }
      }, 100);
    });
  }

  async function run() {
    halt();
    const id = runId;
    if (ctx.state === "suspended") await ctx.resume().catch(() => {});
    if (id !== runId || video.paused) return;
    base = video.currentTime;
    started = ctx.currentTime;
    rate = video.playbackRate > 0 ? video.playbackRate : 1;
    iter = sink.buffers(base);
    try {
      for await (const { buffer, timestamp } of iter) {
        if (id !== runId) return;
        const when = started + (timestamp - base) / rate;
        const late = ctx.currentTime - when;
        if (late * rate >= buffer.duration) continue;
        const node = ctx.createBufferSource();
        node.buffer = buffer;
        node.playbackRate.value = rate;
        node.connect(gain);
        if (late <= 0) node.start(when);
        else node.start(ctx.currentTime, late * rate);
        nodes.add(node);
        node.onended = () => nodes.delete(node);
        if (timestamp - clock() >= 1) await waitUntilNeeded(timestamp, id);
      }
    } catch (err) {
      if (id === runId) console.warn("🎬 The video's sound could not be decoded:", err?.message || err);
    }
  }

  const onPlaying = () => void run();
  const onStop = () => halt();
  const onTime = () => {
    if (!iter || video.paused || video.seeking) return;
    if (Math.abs(clock() - video.currentTime) > MAX_DRIFT) void run();
  };
  // The element is kept quiet: its own sound is not what is heard.
  const onVolume = () => {
    if (!video.muted) video.muted = true;
  };
  const events = [
    ["playing", onPlaying],
    ["pause", onStop],
    ["waiting", onStop],
    ["seeking", onStop],
    ["ended", onStop],
    ["ratechange", onPlaying],
    ["timeupdate", onTime],
    ["volumechange", onVolume],
  ];
  for (const [name, fn] of events) video.addEventListener(name, fn);
  if (!video.paused) void run();

  return {
    setVolume(value) {
      level = Math.max(0, Math.min(1, Number(value) || 0));
      gain.gain.value = silent ? 0 : level;
    },
    setMuted(on) {
      silent = Boolean(on);
      gain.gain.value = silent ? 0 : level;
    },
    dispose() {
      for (const [name, fn] of events) video.removeEventListener(name, fn);
      halt();
      ctx.close().catch(() => {});
      try {
        input.dispose();
      } catch {
        // Already gone.
      }
      video.muted = silent;
    },
  };
}
