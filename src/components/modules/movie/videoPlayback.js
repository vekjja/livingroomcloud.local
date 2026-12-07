// Plays a browser-ready MP4 with one address. The server puts the index at
// the front of that file, and the element asks for byte ranges when it
// starts, buffers, and seeks. Pausing leaves the buffer in place.
//
// A download that breaks in the middle of a movie is opened again at the
// same second, a few times, before the failure is shown. The Pi's Wi-Fi
// changing channel or a phone moving between access points lasts a few
// seconds, and the browser gives up sooner than that.
const RETRY_MS = [1000, 3000, 8000];
const NETWORK_ERROR = 2;

// A wait that ends because the element was given another file, or was
// emptied, is not a failure. Callers can tell it apart by this flag.
function superseded() {
  const err = new Error("The video was replaced before it opened");
  err.superseded = true;
  return err;
}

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
    const onFail = (event) => finish(reject, event?.type === "abort" ? superseded() : new Error(mediaError(video)));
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

// A video fed to the element piece by piece has a blob: address. Whoever
// feeds it does the downloading, so it takes no start time here and is not
// opened again when its download breaks.
const fed = (url) => String(url || "").startsWith("blob:");

// The address without its start time, which is what names the file.
const fileOf = (url) => String(url || "").split("#")[0];

function withStart(url, at) {
  const base = fileOf(url);
  const start = Math.floor(Number(at) || 0);
  if (start > 0 && !fed(base)) return `${base}#t=${start}`;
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
  // loaded: the file in the element has shown its index at least once.
  // recovering: a broken download is being opened again.
  let loaded = false;
  let recovering = false;
  let retries = 0;
  let retryTimer = 0;
  let lastTime = 0;
  let recoveredAt = 0;
  // The clock at the last timeupdate. When it moves forward between two of
  // them the picture is playing, whatever the events said before.
  let tickTime = -1;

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
    loaded = true;
    if (recovering) {
      recovering = false;
      if (!wantPlay) setStalled(false);
    }
    onDuration();
    if (needStart) {
      needStart = false;
      if (!video.seeking && Math.abs((video.currentTime || 0) - startAt) > 0.75) video.currentTime = startAt;
    }
    reportBuffer();
  };
  const onTime = () => {
    // The element is empty while its file is being reopened. Its clock
    // reads zero then, and that must not be shown or saved as the place.
    if (recovering) return;
    const time = video.currentTime || 0;
    const moved = tickTime >= 0 && time > tickTime && time - tickTime < 2;
    tickTime = time;
    if (moved && !video.paused && !video.seeking && video.readyState >= 3) {
      // Phones do not always send "playing" after "waiting". A clock that
      // moves is the picture moving, so the spinner goes.
      if (stallTimer) setStalled(false);
      hooks.onMoving?.();
    }
    if (time > 0) {
      lastTime = time;
      // The reopened file has played on, so the next break gets every try.
      if (retries && time > recoveredAt + 5) retries = 0;
    }
    hooks.onTime?.(time, duration());
  };
  const onEnded = () => hooks.onEnded?.();
  const forgetRecovery = () => {
    clearTimeout(retryTimer);
    retryTimer = 0;
    recovering = false;
    retries = 0;
  };
  const retryNow = () => {
    clearTimeout(retryTimer);
    retryTimer = 0;
    const base = fileOf(applied);
    if (!base) return;
    recoveredAt = lastTime;
    applied = "";
    loaded = false;
    assign(base, lastTime, wantPlay ? "auto" : "metadata");
    if (wantPlay) playEl().catch(() => {});
  };
  const onError = () => {
    if (!video.getAttribute("src") || !video.error) return;
    // Only a file that had been playing is tried again. One that never
    // opened is missing or not playable, and asking again will not help.
    const broken = loaded && video.error?.code === NETWORK_ERROR && !fed(applied);
    if ((broken || recovering) && retries < RETRY_MS.length) {
      recovering = true;
      clearTimeout(stallTimer);
      stallTimer = 0;
      hooks.onStall?.(true);
      retryTimer = setTimeout(retryNow, RETRY_MS[retries]);
      retries += 1;
      return;
    }
    forgetRecovery();
    hooks.onStall?.(false);
    hooks.onError?.(new Error(mediaError(video)));
  };
  // The network is back: do not sit out the rest of the wait.
  const onOnline = () => {
    if (retryTimer) retryNow();
  };
  // The picture stopped because the download fell behind. A seek stops it
  // for a moment too, so the report waits a little before it is sent.
  let stallTimer = 0;
  const setStalled = (on) => {
    clearTimeout(stallTimer);
    stallTimer = 0;
    if (on) stallTimer = setTimeout(() => hooks.onStall?.(true), 250);
    else hooks.onStall?.(false);
  };
  const onWaiting = () => {
    if (wantPlay) setStalled(true);
  };
  // Play and pause can come from outside this page: the phone's own full
  // screen player, the lock screen, a call that interrupts. What the element
  // does is what is wanted.
  const onPlay = () => {
    wantPlay = true;
    hooks.onPlayState?.(true);
  };
  const onPause = () => {
    // A broken download being reopened pauses the element on the way.
    if (recovering) return;
    wantPlay = false;
    if (!video.ended) hooks.onPlayState?.(false);
  };
  const onSeeking = () => {
    tickTime = -1;
  };
  // While a broken download is being reopened the spinner stays, through
  // the error and the emptied element, until the picture moves again.
  const onSettled = (event) => {
    if (recovering && event.type !== "playing") return;
    setStalled(false);
  };
  const SETTLED = ["playing", "pause", "ended", "emptied", "error"];

  video.addEventListener("timeupdate", onTime);
  video.addEventListener("durationchange", onDuration);
  video.addEventListener("progress", reportBuffer);
  video.addEventListener("loadedmetadata", onMeta);
  video.addEventListener("seeked", reportBuffer);
  video.addEventListener("ended", onEnded);
  video.addEventListener("error", onError);
  video.addEventListener("waiting", onWaiting);
  video.addEventListener("play", onPlay);
  video.addEventListener("pause", onPause);
  video.addEventListener("seeking", onSeeking);
  SETTLED.forEach((name) => video.addEventListener(name, onSettled));
  window.addEventListener("online", onOnline);

  // preload is "auto" for a video that is about to play, so the browser
  // keeps downloading ahead of the picture. A video that is only put back
  // on the screen uses "metadata": the index and the frame at the resume
  // point, not the rest of the movie.
  const assign = (url, at, preload) => {
    startAt = Math.max(0, Number(at) || 0);
    const next = withStart(url, startAt);
    if (!next) return false;
    // The same file keeps its download. A new start time is a seek. Changing
    // only the #t= fragment does not make the browser open the file again.
    // A file that failed is opened again.
    if (fileOf(applied) === fileOf(next) && video.getAttribute("src") && !video.error) {
      applied = next;
      if (preload === "auto") video.preload = "auto";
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
    loaded = false;
    lastTime = startAt;
    tickTime = -1;
    video.preload = preload;
    video.src = next;
    return true;
  };
  const playEl = () => {
    const pending = video.play();
    return pending && typeof pending.then === "function" ? pending : Promise.resolve();
  };
  // opened waits for the file's index. Giving the element a file makes it
  // report the one it had as aborted, and that is not this one's failure.
  // This one is replaced when the element holds another by then.
  const opened = async (file) => {
    while (video.readyState < 1) {
      try {
        await waitFor(video, "loadedmetadata", "error", "abort").promise;
      } catch (err) {
        if (!err.superseded || fileOf(applied) !== file) throw err;
      }
    }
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
      forgetRecovery();
      assign(url, at, "metadata");
      await opened(fileOf(url));
      await land(startAt);
    },
    // prime starts the download when the row is pressed. playFrom then uses
    // that same request. A movie that is already playing is left alone until
    // the click actually switches to it. The answer is true when the element
    // now holds this file instead of the one it had.
    prime(url, at = 0) {
      if (!url || wantPlay) return false;
      if (fileOf(applied) === fileOf(url)) return false;
      forgetRecovery();
      return assign(url, at, "auto");
    },
    playFrom(url, at = 0) {
      wantPlay = true;
      forgetRecovery();
      assign(url, at, "auto");
      return playEl();
    },
    play() {
      wantPlay = true;
      video.preload = "auto";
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
      // A seek made while the file is being reopened is where it reopens.
      lastTime = target;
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
    setMuted(on) {
      video.muted = Boolean(on);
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
    // True once play has been asked for, by this page or by the phone's own
    // controls, and not yet taken back by a pause.
    wantsPlay: () => wantPlay,
    stop() {
      wantPlay = false;
      forgetRecovery();
      applied = "";
      startAt = 0;
      needStart = false;
      loaded = false;
      lastTime = 0;
      video.pause();
      if (video.getAttribute("src")) video.removeAttribute("src");
      video.load();
    },
    dispose() {
      this.stop();
      clearTimeout(stallTimer);
      window.removeEventListener("online", onOnline);
      video.removeEventListener("waiting", onWaiting);
      video.removeEventListener("play", onPlay);
      video.removeEventListener("pause", onPause);
      video.removeEventListener("seeking", onSeeking);
      SETTLED.forEach((name) => video.removeEventListener(name, onSettled));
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
