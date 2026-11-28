// Plays a movie with the browser's own <video> element, streamed from the
// device over HTTP with Range requests. WebCodecs only exists on HTTPS and
// localhost, so this is how a plain http://<host>.local page plays video.
// When the browser cannot decode the audio (AC-3 in Chrome, for example), the
// device sends just the audio track as AAC and an <audio> element plays it in
// step with the muted video.

import { getWebSocketUrl } from "../../../utils/api";
import { getAuthToken } from "../../../utils/auth";

const NATIVE_AUDIO_TYPES = {
  aac: 'audio/mp4; codecs="mp4a.40.2"',
  mp3: "audio/mpeg",
  opus: 'audio/webm; codecs="opus"',
  vorbis: 'audio/webm; codecs="vorbis"',
  flac: "audio/flac",
  ac3: 'audio/mp4; codecs="ac-3"',
  eac3: 'audio/mp4; codecs="ec-3"',
};

// Audio further than this from the video is restarted at the video's time.
const RESYNC_DRIFT = 0.5;
// Smaller drift is closed by playing the audio slightly faster or slower.
const NUDGE_DRIFT = 0.04;

export function canUseWebCodecs() {
  return typeof VideoDecoder !== "undefined";
}

function deviceUrl(path, mdnsHostname) {
  const base = getWebSocketUrl(mdnsHostname).replace(/^ws/, "http");
  return `${base}${path}`;
}

function withToken(url) {
  const token = getAuthToken();
  if (!token || token === "null" || token === "undefined" || !token.trim()) {
    return url;
  }
  const sep = url.includes("?") ? "&" : "?";
  return `${url}${sep}token=${encodeURIComponent(token)}`;
}

export function movieHttpUrl(path, mdnsHostname = null) {
  const encoded = String(path || "")
    .split("/")
    .map((part) => encodeURIComponent(part))
    .join("/");
  return withToken(
    deviceUrl(`/sd${encoded.startsWith("/") ? "" : "/"}${encoded}`, mdnsHostname)
  );
}

function mediaApiUrl(endpoint, path, mdnsHostname, extra = "") {
  return withToken(
    deviceUrl(`/api/media/${endpoint}?path=${encodeURIComponent(path)}${extra}`, mdnsHostname)
  );
}

async function needsDeviceAudio(video, path, mdnsHostname) {
  try {
    const res = await fetch(mediaApiUrl("probe", path, mdnsHostname));
    if (!res.ok) return { use: false };
    const probe = await res.json();
    const codec = String(probe?.audio || "");
    if (!codec) return { use: false };
    const type = NATIVE_AUDIO_TYPES[codec];
    if (type && video.canPlayType(type)) return { use: false };
    if (!probe.transcode) {
      return {
        use: false,
        warning: `This browser cannot play ${codec.toUpperCase()} audio. Install ffmpeg on the device to hear it.`,
      };
    }
    return { use: true };
  } catch {
    return { use: false };
  }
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

function once(target, event, id, current) {
  return new Promise((resolve, reject) => {
    const done = () => {
      target.removeEventListener(event, done);
      target.removeEventListener("error", fail);
      resolve(id === current());
    };
    const fail = () => {
      target.removeEventListener(event, done);
      target.removeEventListener("error", fail);
      reject(new Error("The device could not stream the audio."));
    };
    target.addEventListener(event, done);
    target.addEventListener("error", fail);
  });
}

// Plays the device's AAC copy of the audio track, following the video clock.
function followWithDeviceAudio(video, srcFor, volume) {
  const audio = new Audio();
  audio.preload = "auto";
  audio.volume = volume;
  let offset = 0;
  let session = 0;
  let playing = false;
  let syncing = false;
  let timer = 0;

  const current = () => session;
  const clock = () => offset + audio.currentTime;

  async function start() {
    const id = ++session;
    syncing = true;
    playing = true;
    video.pause();
    audio.pause();
    offset = video.currentTime;
    audio.playbackRate = 1;
    audio.src = srcFor(offset);
    try {
      if (!(await once(audio, "canplay", id, current))) return;
      await Promise.all([audio.play(), video.play()]);
    } finally {
      if (id === session) syncing = false;
    }
  }

  function check() {
    if (!playing || syncing || video.paused || video.seeking) return;
    const drift = video.currentTime - clock();
    if (Math.abs(drift) > RESYNC_DRIFT) {
      void start().catch(() => {});
    } else if (Math.abs(drift) > NUDGE_DRIFT) {
      audio.playbackRate = 1 + Math.max(-0.1, Math.min(0.1, drift * 0.5));
    } else if (audio.playbackRate !== 1) {
      audio.playbackRate = 1;
    }
  }

  const onWaiting = () => {
    if (!syncing) audio.pause();
  };
  const onPlaying = () => {
    if (playing && !syncing && audio.paused && audio.getAttribute("src")) {
      audio.play().catch(() => {});
    }
  };
  const onEnded = () => {
    playing = false;
    audio.pause();
  };
  video.addEventListener("waiting", onWaiting);
  video.addEventListener("playing", onPlaying);
  video.addEventListener("ended", onEnded);
  timer = setInterval(check, 250);

  return {
    start,
    isStarting: () => syncing,
    pause() {
      session += 1;
      playing = false;
      syncing = false;
      audio.pause();
    },
    setVolume(value) {
      audio.volume = value;
    },
    dispose() {
      session += 1;
      playing = false;
      clearInterval(timer);
      video.removeEventListener("waiting", onWaiting);
      video.removeEventListener("playing", onPlaying);
      video.removeEventListener("ended", onEnded);
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
    },
  };
}

export function createNativePlayback(video, hooks = {}) {
  let loadId = 0;
  let loading = false;
  let volume = 0.7;
  let audio = null;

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

  function dropAudio() {
    audio?.dispose();
    audio = null;
    video.muted = false;
  }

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

    async load({ path, host = null }) {
      const id = ++loadId;
      loading = true;
      dropAudio();
      try {
        const [, deviceAudio] = await Promise.all([
          loadVideo(movieHttpUrl(path, host), id),
          needsDeviceAudio(video, path, host),
        ]);
        if (id !== loadId) return;
        const warnings = [];
        if (video.videoWidth === 0) {
          warnings.push("This video codec cannot be played in this browser.");
        }
        if (deviceAudio.warning) warnings.push(deviceAudio.warning);
        if (deviceAudio.use) {
          video.muted = true;
          audio = followWithDeviceAudio(
            video,
            (start) => mediaApiUrl("audio", path, host, `&start=${start.toFixed(3)}`),
            volume
          );
        }
        hooks.onReady?.({ duration: duration(), warning: warnings.join(" ") });
      } finally {
        if (id === loadId) loading = false;
      }
    },

    async play() {
      if (!video.getAttribute("src")) return;
      if (audio) await audio.start();
      else await video.play();
    },

    pause() {
      audio?.pause();
      video.pause();
    },

    async seek(seconds) {
      if (!video.getAttribute("src")) return;
      const wasPlaying = this.isPlaying();
      audio?.pause();
      video.pause();
      await new Promise((resolve) => {
        const done = () => {
          video.removeEventListener("seeked", done);
          resolve();
        };
        video.addEventListener("seeked", done);
        video.currentTime = Math.min(Math.max(Number(seconds) || 0, 0), duration() || 0);
      });
      if (wasPlaying) await this.play();
    },

    setVolume(value) {
      volume = Math.max(0, Math.min(1, Number(value) || 0));
      video.volume = volume;
      audio?.setVolume(volume);
    },

    isPlaying() {
      if (!video.getAttribute("src")) return false;
      if (audio?.isStarting()) return true;
      return !video.paused && !video.ended;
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
