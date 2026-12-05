// The Media Session tells the system what is playing and takes its
// controls: the keyboard's media keys, a headset's buttons, the lock screen,
// and the browser's own media panel. Without it those show the page's name
// and can do no more than play and pause.
//
// A page has one of these, and two things want it. The video player
// describes the video it plays in the browser. While the TV plays and
// nothing plays here, the TV's remote takes it over, and what the video
// player says in the meantime is kept and put back when the TV lets go.

const ACTIONS = ["play", "pause", "stop", "seekbackward", "seekforward", "seekto", "previoustrack", "nexttrack"];

function session() {
  return typeof navigator !== "undefined" && "mediaSession" in navigator ? navigator.mediaSession : null;
}

function blank() {
  return { handlers: {}, info: null, state: "none", duration: 0, position: 0, rate: 1 };
}

// What the page's own player has said.
const page = blank();
// What the TV's remote says, while it holds the controls.
let over = null;

function shown() {
  return over || page;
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

// One set of calls for each of the two. `own` is the layer they write to.
function controlsFor(own) {
  const live = () => shown() === own();
  return {
    // `handlers` maps an action name to a function. A missing one removes
    // that control.
    bind(handlers) {
      const layer = own();
      if (!layer) return;
      layer.handlers = handlers || {};
      if (live()) applyHandlers();
    },
    // The title, a second line, and the picture.
    describe(info) {
      const layer = own();
      if (!layer) return;
      layer.info = info?.title ? info : null;
      if (live()) applyInfo();
    },
    // "playing", "paused", or "none".
    state(state) {
      const layer = own();
      if (!layer) return;
      layer.state = state;
      if (live()) applyState();
    },
    // The system draws its own progress bar and works the time out between
    // calls, so one call a second is plenty.
    position(duration, position, rate = 1) {
      const layer = own();
      if (!layer) return;
      layer.duration = duration;
      layer.position = position;
      layer.rate = rate;
      if (live()) applyPosition();
    },
  };
}

const pageControls = controlsFor(() => page);
const tvControls = controlsFor(() => over);

// bindMediaSession connects the page's own player. The returned function
// takes its controls away again.
export function bindMediaSession(handlers) {
  pageControls.bind(handlers);
  return () => pageControls.bind({});
}

export function describeMedia(info) {
  pageControls.describe(info);
}

export function setMediaState(state) {
  pageControls.state(state);
}

export function setMediaPosition(duration, position) {
  pageControls.position(duration, position);
}

// tvSession is the same for the TV's remote. Between hold() and release()
// the system's controls are the TV's.
export const tvSession = {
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
  bind: tvControls.bind,
  describe: tvControls.describe,
  state: tvControls.state,
  position: tvControls.position,
};
