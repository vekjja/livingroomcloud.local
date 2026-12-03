// Plays a browser-ready MP4 with one address. The server puts the index at
// the front of that file, and the element asks for byte ranges when it
// starts, buffers, and seeks. Pausing leaves the buffer in place.

function waitFor(video, ok, ...fail) {
  let cancel = () => {};
  const promise = new Promise((resolve, reject) => {
    const cleanup = () => {
      video.removeEventListener(ok, onOk);
      fail.forEach((name) => video.removeEventListener(name, onFail));
    };
    const finish = (fn, value) => {
      cleanup();
      fn(value);
    };
    const onOk = () => finish(resolve);
    const onFail = () => finish(reject, new Error(mediaError(video)));
    cancel = () => finish(resolve);
    video.addEventListener(ok, onOk);
    fail.forEach((name) => video.addEventListener(name, onFail));
  });
  return { promise, cancel };
}

function mediaError(video) {
  const code = video.error?.code;
  if (code === 4) return "This video format is not supported.";
  if (code === 2) return "The video stopped downloading.";
  return video.error?.message || "Playback failed";
}

function withStart(url, at) {
  const base = String(url || "").split("#")[0];
  const start = Math.floor(Number(at) || 0);
  if (start > 0) return `${base}#t=${start}`;
  return base;
}

function bufferedRanges(video) {
  const ranges = [];
  const list = video.buffered;
  if (!list) return ranges;
  for (let i = 0; i < list.length; i += 1) {
    ranges.push({ start: list.start(i), end: list.end(i) });
  }
  return ranges;
}

export function createVideoPlayback(video, hooks = {}) {
  let wantPlay = false;
  let applied = "";
  let startAt = 0;
  let needStart = false;

  const reportBuffer = () => hooks.onBuffer?.(bufferedRanges(video));
  const duration = () => {
    const total = video.duration;
    return Number.isFinite(total) && total > 0 ? total : 0;
  };
  const onDuration = () => {
    const total = duration();
    if (total > 0) hooks.onReady?.({ duration: total });
  };
  // loadedmetadata is the new file. A later duration change must not seek
  // back to the resume point once playback has moved on.
  const onMeta = () => {
    onDuration();
    if (needStart) {
      needStart = false;
      if (!video.seeking && Math.abs((video.currentTime || 0) - startAt) > 0.75) video.currentTime = startAt;
    }
    reportBuffer();
  };
  const onTime = () => hooks.onTime?.(video.currentTime || 0, duration());
  const onEnded = () => hooks.onEnded?.();
  const onError = () => {
    if (video.getAttribute("src")) hooks.onError?.(new Error(mediaError(video)));
  };

  video.addEventListener("timeupdate", onTime);
  video.addEventListener("durationchange", onDuration);
  video.addEventListener("progress", reportBuffer);
  video.addEventListener("loadedmetadata", onMeta);
  video.addEventListener("seeked", reportBuffer);
  video.addEventListener("ended", onEnded);
  video.addEventListener("error", onError);

  const assign = (url, at) => {
    startAt = Math.max(0, Number(at) || 0);
    const next = withStart(url, startAt);
    if (!next) return false;
    // The same file keeps its download. A new start time is a seek. Changing
    // only the #t= fragment does not make the browser open the file again.
    const base = next.split("#")[0];
    if (applied.split("#")[0] === base && video.getAttribute("src")) {
      applied = next;
      if (video.readyState < 1) {
        needStart = startAt > 0.5;
        return false;
      }
      needStart = false;
      if (!video.seeking && Math.abs((video.currentTime || 0) - startAt) > 0.75) video.currentTime = startAt;
      return false;
    }
    needStart = startAt > 0.5;
    applied = next;
    video.preload = "auto";
    video.src = next;
    return true;
  };
  const playEl = () => {
    const pending = video.play();
    return pending && typeof pending.then === "function" ? pending : Promise.resolve();
  };
  const land = async (target) => {
    if (video.seeking) await waitFor(video, "seeked", "error").promise;
    if (!(target > 0.5) || Math.abs((video.currentTime || 0) - target) <= 0.75) return;
    const wait = waitFor(video, "seeked", "error");
    video.currentTime = target;
    if (!video.seeking) wait.cancel();
    await wait.promise;
  };

  return {
    async load(url, at = 0) {
      wantPlay = false;
      assign(url, at);
      if (video.readyState < 1) await waitFor(video, "loadedmetadata", "error", "abort").promise;
      await land(startAt);
    },
    // prime starts the download when the row is pressed. playFrom then uses
    // that same request. A movie that is already playing is left alone until
    // the click actually switches to it.
    prime(url, at = 0) {
      if (!url || wantPlay) return;
      const base = String(url).split("#")[0];
      if (applied && applied.split("#")[0] === base) return;
      assign(url, at);
    },
    playFrom(url, at = 0) {
      wantPlay = true;
      assign(url, at);
      return playEl();
    },
    play() {
      wantPlay = true;
      if (!video.paused && !video.ended) return Promise.resolve();
      return playEl();
    },
    pause() {
      wantPlay = false;
      video.pause();
    },
    holding: () => video.paused && !video.ended && !!video.getAttribute("src"),
    seek(seconds) {
      const target = Math.max(0, Number(seconds) || 0);
      if (!Number.isFinite(target)) return Promise.resolve();
      startAt = target;
      needStart = target > 0.5;
      if (video.readyState < 1) return Promise.resolve();
      needStart = false;
      if (!video.seeking && Math.abs((video.currentTime || 0) - target) < 0.25) return Promise.resolve();
      const wait = waitFor(video, "seeked", "error");
      video.currentTime = target;
      if (!video.seeking) wait.cancel();
      return wait.promise;
    },
    setVolume(value) {
      video.volume = Math.max(0, Math.min(1, value));
    },
    selectAudio(index) {
      const list = video.audioTracks;
      if (!list || list.length < 2 || index < 0 || index >= list.length) return false;
      for (let i = 0; i < list.length; i += 1) list[i].enabled = i === index;
      return true;
    },
    setSubtitle(url, label, lang) {
      [...video.querySelectorAll("track")].forEach((node) => node.remove());
      for (let i = 0; i < video.textTracks.length; i += 1) video.textTracks[i].mode = "disabled";
      if (!url) return;
      const node = document.createElement("track");
      node.kind = "subtitles";
      node.label = label || "Subtitles";
      node.srclang = lang || "";
      node.src = url;
      node.default = true;
      const show = () => {
        if (node.track) node.track.mode = "showing";
      };
      node.addEventListener("load", show);
      video.appendChild(node);
      show();
    },
    isPlaying: () => wantPlay && !video.paused && !video.ended,
    stop() {
      wantPlay = false;
      applied = "";
      startAt = 0;
      needStart = false;
      video.pause();
      if (video.getAttribute("src")) video.removeAttribute("src");
      video.load();
    },
    dispose() {
      this.stop();
      video.removeEventListener("timeupdate", onTime);
      video.removeEventListener("durationchange", onDuration);
      video.removeEventListener("progress", reportBuffer);
      video.removeEventListener("loadedmetadata", onMeta);
      video.removeEventListener("seeked", reportBuffer);
      video.removeEventListener("ended", onEnded);
      video.removeEventListener("error", onError);
    },
  };
}
