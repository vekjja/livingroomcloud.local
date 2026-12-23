import React, { Suspense, lazy, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Box } from "@mui/material";
import { KEPT_ON_PHONE, PLAYERS, appFor } from "../apps";
import { useCanDownload, useIsAdmin, useMayOpen, useTerminalOn } from "../../utils/access";
import { usePhone } from "../../utils/phone";
import { soundOwner } from "../../utils/sound";
import { tvNow } from "../../utils/tv";
import { MOVE_THRESHOLD, followPointer, swallowClick } from "../common/pointer";
import { openLibrary } from "./library/libraryRequests";
import { announceWindows, sendModuleHome, subscribeModuleToggle } from "./moduleFocus";
import { TITLE_BAR_CONTROLS, WindowContext } from "./windowContext";
import {
  GAP,
  keepOnDesk,
  openingPlace,
  rememberPlace,
  resizedBox,
  savedSize,
  windowBox,
  withRememberedPlace,
} from "./windowLayout";

// The logo behind the windows on a computer. Three.js is big, so a phone
// never loads it.
const Cloud = lazy(() => import("../three/Cloud"));

// view loads an app the first time it is needed. Once it has been loaded it
// draws at once, without the pause a lazy component takes even then: a phone
// only lets the player start in the same moment as the tap that opened it.
function view(load, name) {
  let loaded = null;
  const fetchApp = () =>
    load().then((code) => {
      loaded = code[name];
      return { default: loaded };
    });
  const Waiting = lazy(fetchApp);
  function View(props) {
    const [App] = useState(() => loaded || Waiting);
    return <App {...props} />;
  }
  View.preload = fetchApp;
  return View;
}

// Apps that share a lot are in one file.
const media = () => import("./media");
const transfers = () => import("./transfers");
const device = () => import("./device");

const VIEWS = {
  musicPlayer: view(media, "MusicPlayer"),
  moviePlayer: view(media, "MoviePlayer"),
  library: view(media, "Library"),
  files: view(transfers, "Files"),
  torrents: view(transfers, "Torrents"),
  torrentDownloads: view(transfers, "Downloads"),
  videoConversions: view(transfers, "Conversions"),
  logs: view(device, "Logs"),
  // On its own: the terminal is as big as the rest of these together, and
  // not everybody opens one.
  terminal: view(() => import("./terminal/TerminalModule"), "default"),
  systemInfo: view(device, "SystemInfo"),
  settings: view(device, "Settings"),
};

const minimized = (module) =>
  module.minimized ? module : { ...module, minimized: true, restoreMaximized: Boolean(module.maximized), maximized: false };

const restored = (module) =>
  module.minimized
    ? { ...module, minimized: false, maximized: Boolean(module.restoreMaximized), restoreMaximized: false }
    : module;

// On a computer the players have no window. Each is a card over the windows,
// so it is never the window in front and takes no room. On a phone a player
// is the page of the Player tab, as any other app has a page.
const windowless = (module, phone) => !phone && Boolean(PLAYERS[module.type]);

// topWindow is the key of the window in front: of those that show, the one
// used last, else the newest. `used` is the keys in the order they were last
// used, most recent last.
function topWindow(modules, used, phone) {
  const showing = modules.filter((module) => !module.minimized && !windowless(module, phone));
  if (!showing.length) return null;
  return showing.reduce((top, module) => (used.indexOf(module.key) >= used.indexOf(top.key) ? module : top)).key;
}

// A desktop leaves out the apps its person may not use.
const allowed = (modules, mayOpen) => modules.filter((module) => mayOpen(appFor(module.type, module.info)));

// Where a window is, for the one that takes its place.
const placeOf = ({ x, y, size, width, height, ...module }) => ({ x, y, size, width, height, maximized: Boolean(module.minimized ? module.restoreMaximized : module.maximized) });

// The video player, with nothing on, sends its person to the videos.
const openVideos = () => openLibrary("videos");

// A film ends when its window goes. The music is not in its window's hands.
const endsWithWindow = (module) => module.type === "moviePlayer" && soundOwner() === "video";

// On a phone, opening an app puts the others away: some are kept out of sight,
// and the rest are closed.
function putAway(modules, keepKey) {
  return modules.flatMap((module) => {
    if (module.key === keepKey) return [module];
    if (KEPT_ON_PHONE.has(module.type)) return [minimized(module)];
    rememberPlace(module);
    return [];
  });
}

// The app inside a window. It draws again when its own window or what it is
// given changes, and not when another window moves.
const Content = memo(function Content({ module, ...props }) {
  const View = VIEWS[module.type];
  return (
    <Suspense fallback={null}>
      <View module={module} {...props} />
    </Suspense>
  );
});

// The size of the desktop: what the toolbar, with the player on it when there
// is one, leaves of the page.
function useDesk(boardRef) {
  const [desk, setDesk] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const board = boardRef.current;
    const page = board.closest(".dashboard-scroll");
    const measure = () => {
      const width = board.clientWidth;
      const height = Math.max(160, page.clientHeight);
      setDesk((known) => (known.width === width && known.height === height ? known : { width, height }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(board);
    observer.observe(page);
    return () => observer.disconnect();
  }, [boardRef]);
  return desk;
}

/**
 * The desktop: the open apps, each in a window on a computer and one at a
 * time filling the screen on a phone.
 * @param {Object} props
 * @param {Object[]} props.modules - The open windows.
 * @param {(modules: Object[]) => void} props.onChange - Told of every change to them. Must not change itself.
 * @param {boolean} props.ready - False until the settings have been read.
 */
export default function Modules({
  modules,
  onChange,
  ready,
  config,
  deviceInfo,
  deviceOnline,
  saveConfigToDevice,
  onRefreshConfig,
  onVideoPlaybackChange,
}) {
  const phone = usePhone();
  const isAdmin = useIsAdmin();
  const canDownload = useCanDownload();
  const mayOpen = useMayOpen();
  const hasTerminal = useTerminalOn();
  const boardRef = useRef(null);
  const desk = useDesk(boardRef);
  // The window being resized, and where its edges are now.
  const [draft, setDraft] = useState(null);
  // Keys in the order the windows were last used, most recent last. One that
  // loses the front stays above the ones used before it.
  const [used, setUsed] = useState([]);
  const focusRef = useRef(null);
  // The app that was in front last and is not a player.
  const underRef = useRef(null);

  // What is true now, for the handlers below, which are made once. Two
  // changes can land in the same moment, such as the library bringing the
  // player forward and the player noting which video it holds. The list here
  // is updated at once, so the second is made from the first's result.
  const nowRef = useRef(null);
  nowRef.current = { modules, used, phone, desk, mayOpen };

  const commit = useCallback(
    (next) => {
      nowRef.current.modules = next;
      onChange(next);
    },
    [onChange]
  );

  const bringToFront = useCallback((key) => {
    setUsed((order) => (order[order.length - 1] === key ? order : [...order.filter((item) => item !== key), key]));
  }, []);

  const update = useCallback(
    (key, change) =>
      commit(nowRef.current.modules.map((module) => (module.key === key ? { ...module, ...change } : module))),
    [commit]
  );

  const close = useCallback(
    (key) => {
      const closed = nowRef.current.modules.find((module) => module.key === key);
      if (!closed) return;
      rememberPlace(closed);
      // A later window can be given this key. It does not inherit this
      // one's place in the stack.
      setUsed((order) => order.filter((item) => item !== key));
      commit(nowRef.current.modules.filter((module) => module.key !== key));
    },
    [commit]
  );

  // Minimizing a window hands the front to the one used before it.
  const minimize = useCallback(
    (key) => commit(nowRef.current.modules.map((module) => (module.key === key ? minimized(module) : module))),
    [commit]
  );

  // One window at a time fills the desktop.
  const toggleMaximized = useCallback(
    (key) => {
      commit(
        nowRef.current.modules.map((module) => {
          if (module.key === key) return { ...module, maximized: !module.maximized };
          return module.maximized ? { ...module, maximized: false } : module;
        })
      );
      bringToFront(key);
    },
    [commit, bringToFront]
  );

  // A press on an app's toolbar button, or an app asking for another one.
  // "toggle" works as a taskbar does: open it, bring it to the front, or
  // minimize it when it is already in front. On a phone, where it cannot be
  // minimized, it goes back to its first page. "open" never minimizes, and
  // "close" only closes. The players share one window: the one that is asked for
  // takes the place of the other. "replace" does that for one that is in view
  // and has nothing on, and leaves it where it is among the other windows.
  const activate = useCallback(
    (target, mode) => {
      const now = nowRef.current;
      const existing = now.modules.find(
        (module) => module.type === target.type && (target.info == null || module.info === target.info)
      );
      if (mode === "close") {
        if (existing) close(existing.key);
        return;
      }
      // A player's card is put away when it shows, on a phone too.
      if (existing && mode === "toggle" && windowless(existing, now.phone) && !existing.minimized) {
        minimize(existing.key);
        return;
      }
      if (existing && mode === "toggle" && topWindow(allowed(now.modules, now.mayOpen), now.used, now.phone) === existing.key) {
        if (now.phone) sendModuleHome(existing.type);
        else minimize(existing.key);
        return;
      }
      // Music that plays, here or on the TV, has its card up before the
      // player app is open. The press that opens the app is the one that puts
      // the card away.
      const musicOn = soundOwner() === "music" || (!soundOwner() && Boolean(tvNow()?.available) && tvNow().kind === "music");
      const cardUp = !now.phone && mode === "toggle" && !existing && target.type === "musicPlayer" && musicOn;
      const other = PLAYERS[target.type] ? now.modules.find((module) => PLAYERS[module.type] && module !== existing) : null;
      if (mode === "replace" && (!other || other.minimized || endsWithWindow(other))) return;
      let key = existing?.key;
      let next = now.modules;
      if (existing) {
        const place = other && !other.minimized ? placeOf(other) : null;
        next = next.map((module) => (module !== existing ? module : place ? { ...restored(module), ...place } : restored(module)));
      } else {
        const made = { ...appFor(target.type, target.info)?.module, ...target };
        if (other && !endsWithWindow(other)) {
          key = other.key;
          next = next.map((module) => (module === other ? { ...made, ...placeOf(other), key } : module));
        } else {
          key = Math.max(-1, ...next.map((module) => module.key)) + 1;
          const fresh = other ? { ...made, ...placeOf(other), key } : withRememberedPlace({ ...made, key });
          next = [...next, now.phone ? fresh : openingPlace(fresh, next, now.desk)];
        }
      }
      // What is left of the other one is in its card, put away, or nowhere.
      if (other) next = next.flatMap((module) => (module !== other ? [module] : endsWithWindow(other) ? [minimized(other)] : []));
      if (cardUp) next = next.map((module) => (module.key === key ? minimized(module) : module));
      if (now.phone) next = putAway(next, key);
      if (mode === "replace") {
        commit(next);
        return;
      }
      focusRef.current = key;
      bringToFront(key);
      commit(next);
    },
    [commit, minimize, close, bringToFront]
  );
  useEffect(() => subscribeModuleToggle(activate), [activate]);

  // On a phone a player lies over the app it was opened from. Leaving it goes
  // back there, or to the library of the player when that app is not known.
  const leave = useCallback(
    (key) => {
      const player = nowRef.current.modules.find((module) => module.key === key);
      activate(underRef.current || { type: PLAYERS[player?.type] || "library" }, "open");
    },
    [activate]
  );

  // A window that was just opened has the keyboard.
  useEffect(() => {
    const key = focusRef.current;
    if (key == null) return;
    focusRef.current = null;
    boardRef.current.querySelector(`[data-module-key="${key}"]`)?.focus({ preventScroll: true });
  }, [modules, used]);

  // A phone shows one app. Windows left open side by side on a wider screen
  // are put away behind the one in front.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- mayOpen changes only with the role and the terminal's switch
  const open = useMemo(() => allowed(modules, mayOpen), [modules, isAdmin, canDownload, hasTerminal]);
  const topKey = topWindow(open, used, phone);
  const showing = open.filter((module) => !module.minimized).length;
  useEffect(() => {
    if (!phone || showing < 2) return;
    commit(nowRef.current.modules.map((module) => (module.key === topKey ? module : minimized(module))));
  }, [phone, showing, topKey, commit]);

  // There is nothing behind the apps of a phone. When the one in front closes,
  // the one before it is back.
  useEffect(() => {
    if (phone && ready && desk.width > 0 && !showing) leave(null);
  }, [phone, ready, desk.width, showing, leave]);

  // The toolbar shows which app is in front.
  useEffect(() => {
    const top = open.find((module) => module.key === topKey);
    if (top && !PLAYERS[top.type]) underRef.current = { type: top.type, info: top.info };
    announceWindows({ frontType: top?.type || "", frontInfo: top?.info || "", phone });
  }, [open, topKey, phone]);

  // The apps that are not open yet are fetched once the page has nothing
  // better to do, so that opening one is instant.
  useEffect(() => {
    if (!deviceOnline) return undefined;
    // Not the terminal, which is large and which most people never open.
    const preload = () =>
      Object.entries(VIEWS).forEach(([type, View]) => type !== "terminal" && View.preload().catch(() => {}));
    if (!window.requestIdleCallback) {
      const timer = setTimeout(preload, 2000);
      return () => clearTimeout(timer);
    }
    const idle = window.requestIdleCallback(preload, { timeout: 5000 });
    return () => window.cancelIdleCallback(idle);
  }, [deviceOnline]);

  const startResize = useCallback(
    (key, edge, event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      const module = nowRef.current.modules.find((item) => item.key === key);
      const node = event.currentTarget.closest("[data-module-key]");
      if (!module || !node) return;
      const { clientX, clientY } = event;
      const box = windowBox(module, nowRef.current.desk);
      // A window as tall as what it shows takes a height once that is pulled.
      if (/[ns]/.test(edge)) box.h = node.offsetHeight;
      let latest = null;
      followPointer(
        (move) => {
          latest = resizedBox(box, edge, move.clientX - clientX, move.clientY - clientY, nowRef.current.desk);
          setDraft({ key, box: latest });
        },
        () => {
          setDraft(null);
          if (latest) update(key, savedSize(latest, edge));
        }
      );
    },
    [update]
  );

  // A window is moved by its title bar. While it moves only its transform
  // changes, so nothing is drawn again until it is let go.
  const startMove = (module, box, event) => {
    if (phone || module.maximized || !event.isPrimary || event.button !== 0) return;
    if (!event.target.closest(".window-titlebar") || event.target.closest(TITLE_BAR_CONTROLS)) return;
    const node = event.currentTarget;
    const { clientX, clientY } = event;
    let spot = null;
    followPointer(
      (move) => {
        const dx = move.clientX - clientX;
        const dy = move.clientY - clientY;
        if (!spot) {
          if (Math.hypot(dx, dy) < MOVE_THRESHOLD) return;
          node.style.willChange = "transform";
        }
        spot = keepOnDesk({ ...box, x: box.x + dx, y: box.y + dy }, nowRef.current.desk);
        node.style.transform = `translate3d(${spot.x - box.x}px, ${spot.y - box.y}px, 0)`;
      },
      () => {
        if (!spot) return;
        node.style.willChange = "";
        node.style.transform = "translate3d(0, 0, 0)";
        node.style.left = `${spot.x}px`;
        node.style.top = `${spot.y}px`;
        swallowClick();
        update(module.key, { x: spot.x, y: spot.y });
      }
    );
  };

  const openPlayer = useCallback(() => activate({ type: "moviePlayer" }, "open"), [activate]);

  // What each app is given besides its own window.
  const given = {
    terminal: { onClose: close },
    moviePlayer: { onClose: close, onUpdate: update, onOpenLibrary: openVideos, onPlaybackChange: onVideoPlaybackChange },
    library: { onPlay: openPlayer },
    systemInfo: { deviceInfo, deviceName: config?.deviceName },
    settings: { config, deviceInfo, saveConfigToDevice, onRefreshConfig },
  };

  const windowApi = useMemo(
    () => ({ phone, frontKey: topKey, minimize, toggleMaximized, close, leave, startResize }),
    [phone, topKey, minimize, toggleMaximized, close, leave, startResize]
  );

  return (
    <WindowContext.Provider value={windowApi}>
      {ready && !phone ? (
        // The desktop has the logo behind the windows, spinning when it is
        // touched where it shows. It is drawn in 3D, and loaded only for a
        // computer.
        <Box
          sx={{
            position: "absolute",
            inset: 0,
            // Under every window, which starts at 2. The board the windows
            // are on lets the pointer through to it.
            zIndex: 1,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            pointerEvents: "none",
          }}
        >
          <Box sx={{ width: "min(360px, 60vw)", height: "min(260px, 44vh)", pointerEvents: "auto" }}>
            <Suspense fallback={null}>
              <Cloud distance={2.6} />
            </Suspense>
          </Box>
        </Box>
      ) : null}
      <div style={{ padding: phone ? 0 : `0 ${GAP}px` }}>
        {/* What hangs over the bottom edge is cut off there. */}
        <div ref={boardRef} style={{ position: "relative", height: desk.height, overflow: "hidden", pointerEvents: phone ? undefined : "none" }}>
          {open.map((module) => {
            // A player draws its card itself, outside of its window.
            const shown = !module.minimized && !windowless(module, phone) && desk.width > 0 && (!phone || module.key === topKey);
            const box = draft?.key === module.key ? draft.box : windowBox(module, desk, phone);
            return (
              <div
                key={`${module.type}-${module.key}`}
                data-module-key={module.key}
                tabIndex={-1}
                onPointerDownCapture={() => bringToFront(module.key)}
                onPointerDown={(event) => startMove(module, box, event)}
                style={{
                  // One that is put away stays mounted, so that a song or a
                  // film carries on.
                  display: shown ? "flex" : "none",
                  flexDirection: "column",
                  position: "absolute",
                  left: box.x,
                  top: box.y,
                  width: box.w,
                  height: box.h || "auto",
                  maxHeight: desk.height,
                  // The one in use is on top, then the maximized one, then the
                  // rest in the order they were last used. All of it stays
                  // under the toolbar.
                  zIndex: module.key === topKey ? 600 : module.maximized ? 500 : 1 + used.indexOf(module.key) + 1,
                  isolation: "isolate",
                  // A layer of its own keeps a playing video or a moving
                  // progress bar inside it, so that another window can cover it.
                  transform: "translate3d(0, 0, 0)",
                  outline: "none",
                  // The board under it lets the pointer through; a window
                  // takes it.
                  pointerEvents: "auto",
                }}
              >
                <Content module={module} deviceOnline={deviceOnline} {...given[module.type]} />
              </div>
            );
          })}
        </div>
      </div>
    </WindowContext.Provider>
  );
}
