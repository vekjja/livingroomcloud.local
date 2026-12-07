// Plays a video the device repackages while it is watched.
//
// The device sends the video as one long answer of fragmented MP4: the
// picture as it is in the file and the sound as AAC, starting at any second
// that is asked for. Here those pieces are fed to the <video> element
// through a MediaSource. An iPhone has ManagedMediaSource for the same job.
//
// Only a little of the video is held at a time. Reading stops when enough
// is waiting ahead of the picture, which holds the device back too, and
// what is well behind the picture is let go. A seek to somewhere that is
// not held drops the answer being read and asks for a new one from there.
//
// Two answers are never joined. An answer starts with the picture from the
// keyframe before, up to ten seconds back, and with the sound from where it
// was asked for, and laid over what is held, Chrome plays the sound later
// from there on, by a little more each time. One answer lasts for the whole
// video, and when it is lost the next one starts afresh, as after a seek.

import { getFetchOptions } from "../../../utils/api";

// Seconds of video kept ahead of the picture once it has played, and before.
const AHEAD = 30;
const AHEAD_UNPLAYED = 8;
// Seconds kept behind the picture, for a short skip back.
const BEHIND = 30;
// A new answer starts this far before where it is wanted, so the sound,
// which starts where it is asked for, is there when the picture is.
const LEAD = 1;
// A seek this far past what is held waits for the answer being read.
const REACH = 10;
// An answer is given up when the video has been paused for this long with
// enough in hand. Until then it only waits, which costs the device a little
// memory, and playing goes on at once.
const IDLE_MS = 5 * 60 * 1000;
// An answer that was lost while playing is replaced when this many seconds
// are left of what is held.
const NEARLY_OUT = 1;
const RETRY_MS = [1000, 3000, 8000];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function sourceClass() {
  if (typeof window === "undefined") return null;
  return window.ManagedMediaSource || window.MediaSource || null;
}

/** canRemux says whether this browser can be fed a repackaged video of this kind. */
export function canRemux(mime) {
  const Source = sourceClass();
  try {
    return Boolean(Source && Source.isTypeSupported(mime));
  } catch {
    return false;
  }
}

/**
 * openRemux makes a source for video and starts reading at `at` seconds once
 * the element opens it. urlAt(seconds) is the address of the video from
 * that second. The answer is { url, reload, dispose }: url goes in the
 * element, reload asks for the video again from where the picture is (after
 * the sound was switched), and dispose stops everything.
 *
 * onError is called once when the video cannot be read: with needsConvert
 * set when the device says it has to be converted.
 */
export function openRemux(video, { urlAt, duration = 0, mime, at = 0, onError }) {
  const Source = sourceClass();
  const managed = typeof window !== "undefined" && Boolean(window.ManagedMediaSource) && Source === window.ManagedMediaSource;
  const media = new Source();
  const url = URL.createObjectURL(media);
  // An iPhone opens a managed source only when AirPlay is turned away.
  const remoteWas = video.disableRemotePlayback;
  if (managed) video.disableRemotePlayback = true;

  let buffer = null;
  let disposed = false;
  let failed = false;
  // run counts the answers asked for. Only the latest one may add anything.
  let run = 0;
  let abort = null;
  let reading = false;
  let from = Math.max(0, Number(at) || 0);
  let finished = false;
  let failures = 0;
  let retryAt = 0;
  let ahead = AHEAD;
  let played = false;
  let timer = 0;

  const live = (id) => !disposed && !failed && id === run && media.readyState !== "closed";

  const ranges = () => {
    const out = [];
    try {
      const list = buffer ? buffer.buffered : null;
      for (let i = 0; list && i < list.length; i += 1) out.push({ start: list.start(i), end: list.end(i) });
    } catch {
      // The source was closed under us.
    }
    return out;
  };
  const rangeAt = (time) => ranges().find((range) => range.start <= time && time < range.end) || null;
  const lastEnd = () => {
    const list = ranges();
    return list.length ? list[list.length - 1].end : from;
  };
  const wanted = () => {
    const want = played ? ahead : Math.min(ahead, AHEAD_UNPLAYED);
    // A managed source says when it has had enough.
    return managed && media.streaming === false ? Math.min(want, AHEAD_UNPLAYED) : want;
  };
  const aheadNow = () => {
    const time = video.currentTime || 0;
    const range = rangeAt(time);
    return range ? range.end - time : 0;
  };

  const settled = () =>
    new Promise((resolve) => {
      if (!buffer || !buffer.updating) resolve();
      else buffer.addEventListener("updateend", resolve, { once: true });
    });

  // Everything that changes the buffer goes through here, one at a time.
  let line = Promise.resolve();
  const inTurn = (work) => {
    const next = line.then(work);
    line = next.catch(() => {});
    return next;
  };

  const fail = (err) => {
    if (disposed || failed) return;
    failed = true;
    run += 1;
    abort?.abort();
    reading = false;
    onError?.(err);
  };

  const dropBehind = async (time) => {
    const first = ranges()[0];
    if (!first || !(time > first.start)) return;
    buffer.remove(0, time);
    await settled();
  };

  const add = (chunk, id) =>
    inTurn(async () => {
      for (;;) {
        if (!live(id)) return false;
        try {
          buffer.appendBuffer(chunk);
          break;
        } catch (err) {
          if (err?.name !== "QuotaExceededError") throw err;
          // Full. Hold less from now on, let go of what has been watched,
          // and wait for the picture to use some of the rest.
          ahead = Math.max(6, Math.min(ahead, aheadNow() * 0.7));
          await dropBehind((video.currentTime || 0) - 3);
          await sleep(500);
        }
      }
      await settled();
      if (!live(id)) return false;
      const time = video.currentTime || 0;
      const first = ranges()[0];
      if (first && time - first.start > BEHIND * 2) await dropBehind(time - BEHIND);
      return true;
    });

  const read = async (start, id) => {
    reading = true;
    finished = false;
    from = start;
    const mine = new AbortController();
    abort = mine;
    try {
      const res = await fetch(urlAt(start), { ...getFetchOptions(), signal: mine.signal });
      // The device answered, and cannot repackage this one. Asking again
      // will not change that.
      if (res.status === 409 || res.status === 404) {
        const err = new Error("This video has to be converted before this browser can play it");
        err.needsConvert = true;
        fail(err);
        return;
      }
      if (!res.ok || !res.body) throw new Error(`The video could not be opened (${res.status})`);
      const reader = res.body.getReader();
      let got = false;
      for (;;) {
        let idle = 0;
        while (live(id) && aheadNow() >= wanted()) {
          await sleep(250);
          // A video that is playing gets to what is held soon.
          idle = video.paused ? idle + 250 : 0;
          if (idle >= IDLE_MS && live(id)) {
            // Let the device rest.
            mine.abort();
            reading = false;
            return;
          }
        }
        if (!live(id)) {
          mine.abort();
          return;
        }
        const { value, done } = await reader.read();
        if (!live(id)) return;
        if (done) break;
        if (!(await add(value, id))) return;
        if (!got) {
          got = true;
          failures = 0;
        }
      }
      // The answer ended. At the end of the video that is the end; anywhere
      // else the device stopped short, and it is asked again.
      if (duration > 0 && duration - lastEnd() > 5 && got) throw new Error("The video stopped downloading.");
      if (!got) throw new Error("The video could not be opened");
      finished = true;
      reading = false;
      inTurn(async () => {
        if (!live(id) || media.readyState !== "open") return;
        try {
          media.endOfStream();
        } catch {
          // Not open any more.
        }
      });
    } catch (err) {
      if (!live(id) || err?.name === "AbortError") return;
      reading = false;
      if (failures >= RETRY_MS.length) {
        fail(err instanceof Error ? err : new Error("The video stopped downloading."));
        return;
      }
      retryAt = Date.now() + RETRY_MS[failures];
      failures += 1;
    }
  };

  // restart drops the answer being read and what is held, and asks for the
  // video from `time`.
  const restart = (time) => {
    run += 1;
    const id = run;
    abort?.abort();
    reading = true;
    finished = false;
    from = Math.max(0, time - LEAD);
    inTurn(async () => {
      if (!live(id)) return;
      if (media.readyState === "open") {
        try {
          // The last answer was cut off in the middle of a piece. Forget
          // that piece, or the start of the new answer reads as its rest.
          buffer.abort();
        } catch {
          // Nothing was being read.
        }
      }
      if (!ranges().length) return;
      buffer.remove(0, Infinity);
      await settled();
      // The element still has some of the old answer in its decoders, and
      // would carry on from that. A seek empties them, also one to where it
      // already is.
      if (live(id) && !video.seeking) video.currentTime = time;
    }).then(
      () => {
        if (live(id)) void read(from, id);
      },
      (err) => fail(err)
    );
  };
  // The answer was let go or lost, and there is more of the video to come.
  const lost = () => !reading && !finished && Date.now() >= retryAt;

  const check = () => {
    if (disposed || failed || !buffer || media.readyState === "closed") return;
    const time = video.currentTime || 0;
    const range = rangeAt(time);
    if (range) {
      if (lost() && !video.paused && range.end - time < NEARLY_OUT) restart(time);
      return;
    }
    const list = ranges();
    // What is held starts a moment after where the picture stands: the
    // file's first frame is not at zero, or a few frames are missing. A
    // browser waits there for good, so the picture is moved onto it.
    const next = list.find((item) => item.start > time);
    if (next && next.start - time < 2 && next.end - next.start > 0.5) {
      video.currentTime = next.start + 0.02;
      return;
    }
    if (video.ended || (finished && list.length && time >= list[list.length - 1].end - 0.5)) return;
    if (reading && time >= from - 1 && time <= lastEnd() + REACH) return;
    if (Date.now() < retryAt) return;
    restart(time);
  };

  const onPlaying = () => {
    played = true;
  };
  // Better a moment's wait now, when Play was just pressed, than in the
  // middle of a scene once what is held runs out.
  const onPlay = () => {
    if (buffer && !disposed && !failed && lost()) restart(video.currentTime || 0);
  };

  const onOpen = () => {
    if (disposed || buffer) return;
    try {
      buffer = media.addSourceBuffer(mime);
      if (duration > 0) media.duration = duration;
    } catch (err) {
      fail(err);
      return;
    }
    run += 1;
    void read(Math.max(0, from - LEAD), run);
    timer = setInterval(check, 500);
    video.addEventListener("seeking", check);
    video.addEventListener("playing", onPlaying);
    video.addEventListener("play", onPlay);
  };
  media.addEventListener("sourceopen", onOpen);

  return {
    url,
    reload() {
      if (disposed || failed || !buffer) return;
      failures = 0;
      retryAt = 0;
      restart(video.currentTime || 0);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      run += 1;
      abort?.abort();
      clearInterval(timer);
      media.removeEventListener("sourceopen", onOpen);
      video.removeEventListener("seeking", check);
      video.removeEventListener("playing", onPlaying);
      video.removeEventListener("play", onPlay);
      if (managed) video.disableRemotePlayback = remoteWas;
      URL.revokeObjectURL(url);
    },
  };
}
