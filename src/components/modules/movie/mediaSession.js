// The Media Session tells the system what is playing and takes its
// controls: the keyboard's media keys, a headset's buttons, the lock screen,
// the browser's own media panel, and the buttons on its picture-in-picture
// window. Without it those show the page's name and can do no more than play
// and pause.
//
// A page has one of these, and three things want it. The video player and the
// music say at any time what they have, and the one whose sound it is, or was
// last, is shown. While the TV plays and nothing plays here, the TV's remote
// takes it over.

import { soundOwner } from "../../../utils/sound";

const ACTIONS = ["play", "pause", "stop", "seekbackward", "seekforward", "seekto", "previoustrack", "nexttrack"];

function session() {
  return typeof navigator !== "undefined" && "mediaSession" in navigator ? navigator.mediaSession : null;
}

function blank() {
  return { handlers: {}, info: null, state: "none", duration: 0, position: 0, rate: 1 };
}

// What each of the two has said, and whose sound it was last.
const said = { video: blank(), music: blank() };
let last = "video";
// What the TV's remote says, while it holds the controls.
let over = null;

function shown() {
  return over || said[last];
}

function applyHandlers() {
  const media = session();
  if (!media) return;
  const { handlers } = shown();
  ACTIONS.forEach((action) => {
    // A browser that does not know an action throws for it.
    try {
      media.setActionHandler(action, handlers[action] || null);
    } catch {
      // Not offered by this browser.
    }
  });
}

function applyInfo() {
  const media = session();
  if (!media || typeof window.MediaMetadata !== "function") return;
  const { info } = shown();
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

function applyState() {
  const media = session();
  if (media) media.playbackState = shown().state;
}

function applyPosition() {
  const media = session();
  if (!media?.setPositionState) return;
  const { duration, position, rate } = shown();
  try {
    if (duration > 0 && Number.isFinite(duration)) {
      media.setPositionState({
        duration,
        position: Math.max(0, Math.min(position || 0, duration)),
        playbackRate: rate > 0 ? rate : 1,
      });
    } else {
      media.setPositionState();
    }
  } catch {
    // A position past the end is refused. The next call corrects it.
  }
}

function applyAll() {
  applyHandlers();
  applyInfo();
  applyState();
  applyPosition();
}

soundOwner.subscribe(() => {
  const name = soundOwner.get();
  if (!said[name] || name === last) return;
  last = name;
  if (!over) applyAll();
});

// One set of calls for each of the three. `own` is the layer they write to.
function controlsFor(own) {
  const write = (change, apply) => {
    const layer = own();
    if (!layer) return;
    Object.assign(layer, change);
    if (shown() === layer) apply();
  };
  return {
    // `handlers` maps an action name to a function. A missing one removes
    // that control.
    bind: (handlers) => write({ handlers: handlers || {} }, applyHandlers),
    // The title, a second line, and the picture.
    describe: (info) => write({ info: info?.title ? info : null }, applyInfo),
    // "playing", "paused", or "none".
    state: (state) => write({ state }, applyState),
    // The system draws its own progress bar and works the time out between
    // calls, so one call a second is plenty.
    position: (duration, position, rate = 1) => write({ duration, position, rate }, applyPosition),
    // It has nothing on any more.
    clear: () => write(blank(), applyAll),
  };
}

export const videoSession = controlsFor(() => said.video);
export const musicSession = controlsFor(() => said.music);

// tvSession is the same for the TV's remote. Between hold() and release()
// the system's controls are the TV's.
export const tvSession = {
  ...controlsFor(() => over),
  hold() {
    if (over) return;
    over = blank();
    applyAll();
  },
  release() {
    if (!over) return;
    over = null;
    applyAll();
  },
};
