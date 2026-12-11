// The two elements that play. There is one of each for as long as the page
// is open, as a phone lets an element start with sound that was touched by a
// tap once, and a new one has not been.

const quiet = (element) => {
  // The link is for this browser, and not for the TV it might cast to.
  element.disableRemotePlayback = true;
  element.setAttribute("x-webkit-airplay", "deny");
  element.preload = "auto";
  return element;
};

export const video = quiet(document.createElement("video"));
video.playsInline = true;
video.setAttribute("playsinline", "");
video.setAttribute("controlslist", "noremoteplayback nodownload");

export const audio = quiet(document.createElement("audio"));

/** touched is called in a tap, before anything has been loaded. */
export function touched() {
  [video, audio].forEach((element) => {
    if (!element.getAttribute("src")) element.load();
  });
}

const HAVE_METADATA = 1;
const HAVE_CURRENT = 2;
const HAVE_FUTURE = 3;
const HAVE_ENOUGH = 4;
const ENOUGH_SECONDS = 8;

function ahead(element) {
  const { buffered, currentTime } = element;
  for (let i = 0; i < buffered.length; i += 1) {
    if (buffered.start(i) <= currentTime + 0.5 && buffered.end(i) > currentTime) return buffered.end(i) - currentTime;
  }
  return 0;
}

/**
 * whenReady calls back once an element has enough to play without stopping.
 * A phone loads next to nothing before play is tapped: one that has gone
 * quiet is as ready as it gets. Answers with a function that stops waiting.
 */
export function whenReady(element, ready) {
  const start = performance.now();
  let suspended = false;
  const onSuspend = () => {
    suspended = true;
  };
  element.addEventListener("suspend", onSuspend);
  const stop = () => {
    clearInterval(timer);
    element.removeEventListener("suspend", onSuspend);
  };
  const timer = setInterval(() => {
    const { readyState, duration } = element;
    const waited = performance.now() - start;
    const held = ahead(element);
    const enough =
      readyState >= HAVE_ENOUGH ||
      (readyState >= HAVE_FUTURE && (held >= ENOUGH_SECONDS || (duration > 0 && held >= duration - element.currentTime - 1))) ||
      (readyState >= HAVE_CURRENT && waited > 6000) ||
      (readyState >= HAVE_METADATA && (suspended || waited > 8000)) ||
      // It was never going to load anything by itself.
      (waited > 8000 && element.networkState !== HTMLMediaElement.NETWORK_LOADING);
    if (!enough) return;
    stop();
    ready();
  }, 150);
  return stop;
}
