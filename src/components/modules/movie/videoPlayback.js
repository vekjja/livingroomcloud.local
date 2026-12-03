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
  // video.pause() makes the browser drop the download. Holding playback at
  // rate 0 keeps the element in the playing state, so the file keeps buffering
  // while the picture stays still. Calling play() again on every pause restarts
  // that download, which is what makes the picture stall over and over.
  let held = false;
  let wantPlay = false;
  let poll = 0;
  let resumeTimer = 0;
  let pendingAt = null;
  const reportBuffer = () => hooks.onBuffer?.(bufferedRanges(video));
  const stopPoll = () => {
    clearInterval(poll);
    poll = 0;
  };
  const startPoll = () => {
    if (poll) return;
    poll = setInterval(reportBuffer, 400);
  };
  const keepDownloading = () => {
    if (!video.paused) return;
    const pending = video.play();
    if (pending && typeof pending.catch === "function") pending.catch(() => {});
  };
  const hold = () => {
    held = true;
    wantPlay = false;
    clearTimeout(resumeTimer);
    video.playbackRate = 0;
    startPoll();
    keepDownloading();
  };
  const onMeta = () => {
    hooks.onReady?.({ duration: video.duration || 0 });
    reportBuffer();
    if (pendingAt == null || video.readyState < 1) return;
    const target = pendingAt;
    pendingAt = null;
    if (Math.abs((video.currentTime || 0) - target) > 0.5) video.currentTime = target;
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
    keepDownloading();
  };
  // A stall pauses the element on its own. Wait until the next piece of the
  // file is ready, then continue from the same position. A real pause sets
  // held first, so this does not undo it.
  const onPause = () => {
    if (video.seeking || !wantPlay || held || video.ended || !video.getAttribute("src") || video.readyState >= 3) return;
    clearTimeout(resumeTimer);
    resumeTimer = setTimeout(() => {
      if (!wantPlay || held || video.ended || video.readyState < 2) return;
      video.playbackRate = 1;
      keepDownloading();
    }, 400);
  };
  const onCanPlay = () => {
    if (video.seeking || !wantPlay || held || video.ended || !video.paused || video.readyState < 3) return;
    clearTimeout(resumeTimer);
    video.playbackRate = 1;
    keepDownloading();
  };
  video.addEventListener("timeupdate", onTime);
  video.addEventListener("progress", reportBuffer);
  video.addEventListener("loadedmetadata", onMeta);
  video.addEventListener("loadeddata", reportBuffer);
  video.addEventListener("seeked", onSeeked);
  video.addEventListener("pause", onPause);
  video.addEventListener("canplay", onCanPlay);
  video.addEventListener("ended", onEnded);
  video.addEventListener("error", onError);

  const sourceOf = (url, at) => withStart(url, at);
  const assign = (url, at) => {
    const next = sourceOf(url, at);
    if (video.getAttribute("src") === next) return false;
    held = false;
    clearTimeout(resumeTimer);
    stopPoll();
    pendingAt = null;
    video.playbackRate = 1;
    video.preload = "auto";
    // Setting src starts the request. video.load() would abort the play()
    // call that follows it in the same turn as the click.
    video.src = next;
    return true;
  };

  return {
    async load(url, at = 0) {
      wantPlay = false;
      const fresh = assign(url, at);
      if (fresh || video.readyState < 1) {
        await waitFor(video, "loadedmetadata", "error", "abort");
      }
      if (at > 0 && video.seeking) await waitFor(video, "seeked", "error");
    },
    // prime starts the download when the row is pressed. playFrom then begins
    // the same request instead of opening it a second time.
    prime(url, at = 0) {
      if (!url || video.getAttribute("src") === sourceOf(url, at)) return;
      wantPlay = false;
      assign(url, at);
    },
    playFrom(url, at = 0) {
      wantPlay = true;
      const fresh = assign(url, at);
      if (!fresh) {
        held = false;
        clearTimeout(resumeTimer);
        stopPoll();
        video.playbackRate = 1;
      }
      const pending = video.play();
      return pending && typeof pending.then === "function" ? pending : Promise.resolve();
    },
    play() {
      const alreadyPlaying = !video.paused && !video.ended;
      held = false;
      wantPlay = true;
      clearTimeout(resumeTimer);
      stopPoll();
      video.playbackRate = 1;
      // The element is already playing while it is held. Setting the rate
      // back to 1 continues the same download. play() would open it again.
      if (alreadyPlaying) return Promise.resolve();
      return video.play();
    },
    pause: () => hold(),
    holding: () => held,
    seek(seconds) {
      const target = Math.max(0, Number(seconds) || 0);
      if (!Number.isFinite(target)) return Promise.resolve();
      clearTimeout(resumeTimer);
      // Metadata is still on the way. Apply the seek as soon as it arrives
      // instead of waiting out here, where a missing seeked event would stall.
      if (video.readyState < 1) {
        pendingAt = target;
        return Promise.resolve();
      }
      pendingAt = null;
      if (!video.seeking && Math.abs((video.currentTime || 0) - target) < 0.25) {
        return Promise.resolve();
      }
      const seeked = waitFor(video, "seeked", "error");
      video.currentTime = target;
      if (!video.seeking) return Promise.resolve();
      return seeked;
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
      wantPlay = false;
      clearTimeout(resumeTimer);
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
      video.removeEventListener("loadedmetadata", onMeta);
      video.removeEventListener("loadeddata", reportBuffer);
      video.removeEventListener("seeked", onSeeked);
      video.removeEventListener("pause", onPause);
      video.removeEventListener("canplay", onCanPlay);
      video.removeEventListener("ended", onEnded);
      video.removeEventListener("error", onError);
    },
  };
}
