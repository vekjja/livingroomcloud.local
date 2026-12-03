// The Media Session tells the system what is playing and takes its
// controls: the keyboard's media keys, a headset's buttons, the lock screen,
// and the browser's own media panel. Without it those show the page's name
// and can do no more than play and pause.

const ACTIONS = ["play", "pause", "stop", "seekbackward", "seekforward", "seekto", "previoustrack", "nexttrack"];

function session() {
  return typeof navigator !== "undefined" && "mediaSession" in navigator ? navigator.mediaSession : null;
}

// bindMediaSession connects the controls. `handlers` maps an action name to
// a function, and a missing one removes that control. The returned function
// takes them all away again.
export function bindMediaSession(handlers) {
  const media = session();
  if (!media) return () => {};
  const set = (action, handler) => {
    // A browser that does not know an action throws for it.
    try {
      media.setActionHandler(action, handler || null);
    } catch {
      // Not offered by this browser.
    }
  };
  ACTIONS.forEach((action) => set(action, handlers[action]));
  return () => ACTIONS.forEach((action) => set(action, null));
}

// describeMedia sets the title, a second line, and the picture.
export function describeMedia(info) {
  const media = session();
  if (!media || typeof window.MediaMetadata !== "function") return;
  if (!info?.title) {
    media.metadata = null;
    return;
  }
  media.metadata = new window.MediaMetadata({
    title: info.title,
    artist: info.subtitle || "",
    album: info.album || "",
    artwork: info.artwork ? [{ src: info.artwork }] : [],
  });
}

// state is "playing", "paused", or "none".
export function setMediaState(state) {
  const media = session();
  if (media) media.playbackState = state;
}

// setMediaPosition lets the system draw its own progress bar. It works the
// time out between calls, so one call a second is plenty.
export function setMediaPosition(duration, position) {
  const media = session();
  if (!media?.setPositionState) return;
  try {
    if (duration > 0 && Number.isFinite(duration)) {
      media.setPositionState({ duration, position: Math.max(0, Math.min(position || 0, duration)), playbackRate: 1 });
    } else {
      media.setPositionState();
    }
  } catch {
    // A position past the end is refused. The next call corrects it.
  }
}
