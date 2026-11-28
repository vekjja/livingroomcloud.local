// Plays a movie with the browser's own <video> element, streamed from the
// device over HTTP with Range requests. WebCodecs only exists on HTTPS and
// localhost, so this is how a plain http://<host>.local page plays video.
// Chrome cannot play AC-3 or E-AC-3, so that audio is decoded with the Dolby
// wasm decoder and played through Web Audio, following the video's clock.

import { registerAc3Decoder } from "@mediabunny/ac3";
import {
  AudioBufferSink,
  Input,
  MatroskaInputFormat,
  Mp4InputFormat,
  QuickTimeInputFormat,
  UrlSource,
  WebMInputFormat,
} from "mediabunny";
import { getWebSocketUrl } from "../../../utils/api";
import { getAuthToken } from "../../../utils/auth";

registerAc3Decoder();

const FORMATS = [
  new Mp4InputFormat(),
  new QuickTimeInputFormat(),
  new MatroskaInputFormat(),
  new WebMInputFormat(),
];

const DOLBY_TYPES = {
  ac3: 'audio/mp4; codecs="ac-3"',
  eac3: 'audio/mp4; codecs="ec-3"',
};

// Drift between the video and Web Audio clocks before audio is restarted.
const MAX_DRIFT = 0.2;

export function canUseWebCodecs() {
  return typeof VideoDecoder !== "undefined";
}

export function movieHttpUrl(path, mdnsHostname = null) {
  const base = getWebSocketUrl(mdnsHostname).replace(/^ws/, "http");
  const encoded = String(path || "")
    .split("/")
    .map((part) => encodeURIComponent(part))
    .join("/");
  let url = `${base}/sd${encoded.startsWith("/") ? "" : "/"}${encoded}`;
  const token = getAuthToken();
  if (token && token !== "null" && token !== "undefined" && token.trim()) {
    url += `?token=${encodeURIComponent(token)}`;
  }
  return url;
}

function mediaError(error) {
  switch (error?.code) {
    case 1:
      return new Error("stopped");
    case 2:
      return new Error("The video stream was interrupted.");
    case 3:
      return new Error("This browser could not decode the video.");
    case 4:
      return new Error("This browser cannot play this video format.");
    default:
      return new Error("Playback failed");
  }
}

// Opens the movie's audio track when the browser cannot play it natively.
// Returns null when the <video> element can handle the audio itself.
async function openDolbyAudio(url, video) {
  const input = new Input({ source: new UrlSource(url), formats: FORMATS });
  try {
    const track = await input.getPrimaryAudioTrack();
    const type = track ? DOLBY_TYPES[await track.getCodec()] : null;
    if (!type || video.canPlayType(type)) {
      input.dispose();
      return null;
    }
    if (!(await track.canDecode())) {
      input.dispose();
      return null;
    }
    return { input, sink: new AudioBufferSink(track) };
  } catch (error) {
    input.dispose();
    throw error;
  }
}

function followVideo(video, { input, sink }, volume) {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  const ctx = new Ctx();
  const gain = ctx.createGain();
  gain.gain.value = volume;
  gain.connect(ctx.destination);
  const nodes = new Set();
  let iter = null;
  let runId = 0;
  let started = 0;
  let base = 0;

  const clock = () => ctx.currentTime - started + base;

  function halt() {
    runId += 1;
    const current = iter;
    iter = null;
    current?.return?.()?.catch?.(() => {});
    for (const node of nodes) {
      try {
        node.stop();
      } catch {
        // already stopped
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
    iter = sink.buffers(base);
    try {
      for await (const { buffer, timestamp } of iter) {
        if (id !== runId) return;
        const when = started + timestamp - base;
        const late = ctx.currentTime - when;
        if (late >= buffer.duration) continue;
        const node = ctx.createBufferSource();
        node.buffer = buffer;
        node.connect(gain);
        if (late <= 0) node.start(when);
        else node.start(ctx.currentTime, late);
        nodes.add(node);
        node.onended = () => nodes.delete(node);
        if (timestamp - clock() >= 1) await waitUntilNeeded(timestamp, id);
      }
    } catch (error) {
      if (id === runId) console.warn("🎬 Audio decode failed:", error);
    }
  }

  const onPlaying = () => void run();
  const onStop = () => halt();
  const onTime = () => {
    if (!iter || video.paused || video.seeking) return;
    if (Math.abs(clock() - video.currentTime) > MAX_DRIFT) void run();
  };
  const events = [
    ["playing", onPlaying],
    ["pause", onStop],
    ["waiting", onStop],
    ["seeking", onStop],
    ["ended", onStop],
    ["timeupdate", onTime],
  ];
  for (const [name, fn] of events) video.addEventListener(name, fn);

  return {
    resume() {
      if (ctx.state === "suspended") return ctx.resume().catch(() => {});
      return undefined;
    },
    setVolume(value) {
      gain.gain.value = value;
    },
    dispose() {
      for (const [name, fn] of events) video.removeEventListener(name, fn);
      halt();
      ctx.close().catch(() => {});
      try {
        input.dispose();
      } catch {
        // ignore
      }
    },
  };
}

export function createNativePlayback(video, hooks = {}) {
  let loadId = 0;
  let loading = false;
  let volume = 0.7;
  let audio = null;

  function dropAudio() {
    audio?.dispose();
    audio = null;
    video.muted = false;
  }

  const duration = () =>
    Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;

  const onTime = () => hooks.onTime?.(video.currentTime, duration());
  const onEnded = () => hooks.onEnded?.();
  const onError = () => {
    if (loading || !video.getAttribute("src")) return;
    hooks.onError?.(mediaError(video.error));
  };
  video.addEventListener("timeupdate", onTime);
  video.addEventListener("durationchange", onTime);
  video.addEventListener("ended", onEnded);
  video.addEventListener("error", onError);

  function unload() {
    dropAudio();
    video.pause();
    if (video.getAttribute("src")) {
      video.removeAttribute("src");
      video.load();
    }
  }

  function loadVideo(url, id) {
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        video.removeEventListener("loadedmetadata", ready);
        video.removeEventListener("error", fail);
      };
      const ready = () => {
        cleanup();
        resolve();
      };
      const fail = () => {
        cleanup();
        if (id !== loadId) return resolve();
        reject(mediaError(video.error));
      };
      video.addEventListener("loadedmetadata", ready);
      video.addEventListener("error", fail);
      video.src = url;
      video.load();
    });
  }

  return {
    kind: "native",

    async load(url) {
      const id = ++loadId;
      loading = true;
      dropAudio();
      try {
        const [, dolby] = await Promise.all([
          loadVideo(url, id),
          openDolbyAudio(url, video).catch((error) => {
            console.warn("🎬 Could not open the audio track:", error);
            return null;
          }),
        ]);
        if (id !== loadId) {
          dolby?.input.dispose();
          return;
        }
        if (dolby) {
          video.muted = true;
          audio = followVideo(video, dolby, volume);
        }
        const warning =
          video.videoWidth === 0
            ? "This video codec cannot be played in this browser."
            : "";
        hooks.onReady?.({ duration: duration(), warning });
      } finally {
        if (id === loadId) loading = false;
      }
    },

    async play() {
      if (!video.getAttribute("src")) return;
      const resumed = audio?.resume();
      await video.play();
      await resumed;
    },

    pause() {
      video.pause();
    },

    seek(seconds) {
      return new Promise((resolve) => {
        if (!video.getAttribute("src")) return resolve();
        const done = () => {
          video.removeEventListener("seeked", done);
          resolve();
        };
        video.addEventListener("seeked", done);
        video.currentTime = Math.min(Math.max(Number(seconds) || 0, 0), duration() || 0);
      });
    },

    setVolume(value) {
      volume = Math.max(0, Math.min(1, Number(value) || 0));
      video.volume = volume;
      audio?.setVolume(volume);
    },

    isPlaying() {
      return Boolean(video.getAttribute("src")) && !video.paused && !video.ended;
    },

    stop() {
      loadId += 1;
      loading = false;
      unload();
    },

    dispose() {
      this.stop();
      video.removeEventListener("timeupdate", onTime);
      video.removeEventListener("durationchange", onTime);
      video.removeEventListener("ended", onEnded);
      video.removeEventListener("error", onError);
    },
  };
}
