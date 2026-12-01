// Plays a server-prepared MP4 in a <video> element. The server only lists
// videos as ready once they are H.264 with AAC or MP3, so every browser can
// play them over plain HTTP, and seeking is a Range request.

function waitFor(video, ok, ...fail) {
  return new Promise((resolve, reject) => {
    const done = (fn, value) => {
      video.removeEventListener(ok, onOk);
      fail.forEach((name) => video.removeEventListener(name, onFail));
      fn(value);
    };
    const onOk = () => done(resolve);
    const onFail = () => done(reject, new Error(mediaError(video)));
    video.addEventListener(ok, onOk);
    fail.forEach((name) => video.addEventListener(name, onFail));
  });
}

function mediaError(video) {
  const code = video.error?.code;
  if (code === 4) return "This video format is not supported.";
  if (code === 2) return "The video stopped downloading.";
  return video.error?.message || "Playback failed";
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
  // video.pause() makes the browser drop the download. Holding playback at
  // rate 0 keeps the element in the playing state, so the file keeps buffering
  // while the picture stays still.
  let held = false;
  let resumeTries = 0;
  let poll = 0;
  const reportBuffer = () => hooks.onBuffer?.(bufferedRanges(video));
  const stopPoll = () => {
    clearInterval(poll);
    poll = 0;
  };
  const startPoll = () => {
    if (poll) return;
    poll = setInterval(reportBuffer, 400);
  };
  const hold = () => {
    held = true;
    resumeTries = 0;
    video.playbackRate = 0;
    startPoll();
    const pending = video.play();
    if (pending && typeof pending.catch === "function") pending.catch(() => {});
  };
  const onTime = () => {
    hooks.onTime?.(video.currentTime, video.duration || 0);
    reportBuffer();
  };
  const onEnded = () => hooks.onEnded?.();
  const onError = () => {
    if (video.getAttribute("src")) hooks.onError?.(new Error(mediaError(video)));
  };
  const onSeeked = () => {
    reportBuffer();
    if (!held) return;
    video.playbackRate = 0;
    if (video.paused) {
      const pending = video.play();
      if (pending && typeof pending.catch === "function") pending.catch(() => {});
    }
  };
  const onPause = () => {
    if (!held || resumeTries > 2) return;
    resumeTries += 1;
    video.playbackRate = 0;
    const pending = video.play();
    if (pending && typeof pending.catch === "function") pending.catch(() => {});
  };
  video.addEventListener("timeupdate", onTime);
  video.addEventListener("progress", reportBuffer);
  video.addEventListener("loadeddata", reportBuffer);
  video.addEventListener("seeked", onSeeked);
  video.addEventListener("pause", onPause);
  video.addEventListener("ended", onEnded);
  video.addEventListener("error", onError);

  return {
    async load(url) {
      held = false;
      stopPoll();
      video.playbackRate = 1;
      video.preload = "auto";
      video.src = url;
      video.load();
      await waitFor(video, "loadedmetadata", "error", "abort");
      hooks.onReady?.({ duration: video.duration || 0 });
    },
    play() {
      held = false;
      stopPoll();
      video.playbackRate = 1;
      return video.play();
    },
    pause: () => hold(),
    holding: () => held,
    async seek(seconds) {
      const seeked = waitFor(video, "seeked", "error");
      video.currentTime = seconds;
      await seeked;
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
    isPlaying: () => !held && !video.paused && !video.ended,
    stop() {
      held = false;
      stopPoll();
      video.playbackRate = 1;
      video.pause();
      video.removeAttribute("src");
      video.load();
    },
    dispose() {
      this.stop();
      video.removeEventListener("timeupdate", onTime);
      video.removeEventListener("progress", reportBuffer);
      video.removeEventListener("loadeddata", reportBuffer);
      video.removeEventListener("seeked", onSeeked);
      video.removeEventListener("pause", onPause);
      video.removeEventListener("ended", onEnded);
      video.removeEventListener("error", onError);
    },
  };
}
