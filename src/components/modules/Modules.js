import React, { useState, useEffect, useLayoutEffect, useMemo, useRef, useCallback } from "react";
import { MusicPlayerSlot } from "./music/MusicPlayerHost";
import MoviePlayerModule from "./movie/MoviePlayerModule";
import VideoLibraryModule from "./movie/VideoLibraryModule";
import SystemInfoModule from "./systemInfo/SystemInfoModule";
import LogsModule from "./logs/LogsModule";
import VideoConversionsModule from "./conversions/VideoConversionsModule";
import TorrentModule from "./torrents/TorrentModule";
import TorrentDownloadsModule from "./torrents/TorrentDownloadsModule";
import DownloadOptionsModule from "./torrents/DownloadOptionsModule";
import FilesModule from "./files/FilesModule";
import SettingsModule from "./settings/SettingsModule";
import { Box, Typography, useMediaQuery } from "@mui/material";
import WidgetsOutlinedIcon from "@mui/icons-material/WidgetsOutlined";
import { ModuleLayoutContext, WindowContext } from "./moduleLayoutContext";
import { rememberModuleLayout, withRememberedLayout } from "./moduleLayout";
import { announceWindows, subscribeModuleToggle } from "./moduleFocus";
import { useIsAdmin } from "../../utils/access";
import { subscribeLibrary, subscribePlayer } from "./movie/videoPlayRequest";
import { KEEPS_PLAYING, appFor } from "../apps";
import {
  MODULE_GUTTER,
  MODULE_SIZES,
  moduleSlotWidth,
  windowHeight,
} from "./moduleConfig";

// Cards for what only an admin may use. A viewer's dashboard leaves them out.
const ADMIN_MODULES = new Set(["torrents", "downloadOptions", "torrentDownloads", "videoConversions", "logs"]);

// A window is moved by its title bar. Buttons in the bar keep their own
// gestures.
const CONTROL_SELECTOR =
  "[data-no-dnd], input, textarea, select, button, a, label, .MuiSlider-root, .MuiIconButton-root, .MuiSwitch-root, .MuiCheckbox-root";
const MOVE_THRESHOLD = 4;

function estimateHeight(module) {
  let height = windowHeight(module.type) || 280;
  if (module.type === "systemInfo") {
    height = module.info === "system" ? 720 : module.info === "storage" ? 760 : 460;
  }
  return height + 20;
}

function moduleHeight(item, heights, viewHeight) {
  const measured = heights[String(item.key)];
  const customHeight =
    item.size === "custom" && Number(item.height) > 0
      ? Math.round(Number(item.height) + MODULE_GUTTER * 2)
      : 0;
  // The queue can be taller than the screen. Keep the opening card at the
  // visible dashboard instead of measuring every file into the slot.
  let natural;
  if (windowHeight(item.type) > 0 && !customHeight && !item.maximized) {
    natural = windowHeight(item.type) + MODULE_GUTTER * 2;
  } else if (customHeight) {
    natural = customHeight;
  } else {
    const presetHeight =
      item.size && MODULE_SIZES[item.size] && !item.wide
        ? MODULE_SIZES[item.size].height + MODULE_GUTTER * 2
        : 0;
    natural = Math.max(presetHeight, measured || 0) || estimateHeight(item);
  }
  // A card taller than the area under the toolbar would make the page scroll
  // and slide the card's top under the toolbar. Keep the slot on screen.
  if (viewHeight > 0) return Math.min(natural, Math.round(viewHeight));
  return natural;
}

function hasAnchor(item) {
  return Number.isFinite(item?.x) && Number.isFinite(item?.y);
}

// How much of a window always stays on the desktop at its bottom edge: its
// title bar, so it can be grabbed and brought back.
const KEEP_IN_VIEW = 58;

// clampSlot keeps a window on the desktop: inside its width, not above its
// top, which is the toolbar's bottom edge, and with its title bar above the
// bottom when the height of the desktop is given. A slot is the window and
// the gap around it, so a slot that starts one gap above the desktop puts
// the window itself right against the toolbar.
function clampSlot(x, y, w, h, board, viewHeight) {
  const width = Math.max(1, Math.min(w, Math.max(1, board || w)));
  const maxX = Math.max(0, (board || width) - width);
  const maxY = viewHeight > 0 ? Math.max(0, Math.round(viewHeight) - KEEP_IN_VIEW) : Infinity;
  return {
    x: Math.min(maxX, Math.max(0, Math.round(x))),
    y: Math.min(maxY, Math.max(-MODULE_GUTTER, Math.round(y))),
    w: width,
    h: Math.max(1, h),
  };
}

function hideModule(module) {
  return {
    ...module,
    minimized: true,
    restoreMaximized: !!module.maximized,
    maximized: false,
  };
}

function showModule(module) {
  if (!module.minimized) return module;
  return {
    ...module,
    minimized: false,
    maximized: !!module.restoreMaximized,
    restoreMaximized: false,
  };
}

function slotSize(item, heights, board, size, viewHeight) {
  const base = {
    w: Math.max(1, moduleSlotWidth(item, board) || board || 1),
    h: moduleHeight(item, heights, viewHeight),
  };
  if (!size) return base;
  const w = item?.wide
    ? board
    : Number(size.width) > 0
      ? Math.min(board, Math.max(1, Math.round(size.width)) + MODULE_GUTTER * 2)
      : base.w;
  let h =
    Number(size.height) > 0
      ? Math.max(1, Math.round(size.height) + MODULE_GUTTER * 2)
      : base.h;
  if (viewHeight > 0) h = Math.min(h, Math.round(viewHeight));
  return { w: Math.max(1, w), h };
}

// A new module opens in the middle of the visible dashboard. Later ones sit
// a little aside so they can be grabbed. Nothing is packed into a column.
function centerSlot(item, heights, board, boardTop, viewTop, viewHeight, stagger) {
  const { w, h } = slotSize(item, heights, board, null, viewHeight);
  const shift = (stagger || 0) * 36;
  const origin = Number.isFinite(viewTop) ? viewTop : 0;
  const top = Number.isFinite(boardTop) ? boardTop : origin;
  const view =
    viewHeight > 0 ? viewHeight : typeof window === "undefined" ? 800 : window.innerHeight;
  const x = (board - w) / 2 + shift;
  // A window opens whole: the step aside never pushes it off the bottom of
  // what is on screen.
  const lowest = origin + view - top - h;
  const y = Math.min(origin + view / 2 - top - h / 2 + shift, Math.max(origin - top, lowest));
  // A new window opens with a gap above it, not against the toolbar.
  return clampSlot(x, Math.max(0, y), w, h, board);
}

// A maximized card fills the dashboard below the toolbar and stays there
// while that area scrolls. Its saved x/y/size are left alone for minimize.
function visibleDashboardBox(board, boardTop, viewTop, viewHeight) {
  const origin = Number.isFinite(viewTop) ? viewTop : 0;
  const top = Number.isFinite(boardTop) ? boardTop : origin;
  const y = Math.max(0, Math.round(origin - top));
  const view = viewHeight > 0 ? viewHeight : 800;
  return {
    x: 0,
    y,
    w: Math.max(1, board),
    h: Math.max(160, Math.round(view)),
  };
}

function layoutModules(items, heights, boardWidth, preview, boardTop, viewTop, viewHeight, pageKey) {
  const board = Math.max(0, Math.round(boardWidth || 0));
  const boxes = new Map();
  if (!board) return { boxes, height: 0 };
  // On a phone one app is a page that fills the dashboard.
  if (pageKey != null) {
    const box = visibleDashboardBox(board, boardTop, viewTop, viewHeight);
    boxes.set(pageKey, box);
    return { boxes, height: box.y + box.h };
  }
  const cover = (item) =>
    item?.maximized ? visibleDashboardBox(board, boardTop, viewTop, viewHeight) : null;
  let stagger = 0;
  items.forEach((item) => {
    if (cover(item)) return;
    if (preview && item.key === preview.key) return;
    if (hasAnchor(item)) return;
    boxes.set(item.key, centerSlot(item, heights, board, boardTop, viewTop, viewHeight, stagger));
    stagger += 1;
  });
  items.forEach((item) => {
    const full = cover(item);
    if (full) {
      boxes.set(item.key, full);
      return;
    }
    if (preview && item.key === preview.key) return;
    if (!hasAnchor(item)) return;
    const { w, h } = slotSize(item, heights, board, null, viewHeight);
    boxes.set(item.key, clampSlot(item.x, item.y, w, h, board, viewHeight));
  });
  if (preview && !items.some((entry) => entry.key === preview.key && entry.maximized)) {
    const item = items.find((entry) => entry.key === preview.key) || {};
    const { w, h } = slotSize(
      item,
      heights,
      board,
      {
        width: preview.width,
        height: preview.height,
      },
      viewHeight
    );
    boxes.set(preview.key, clampSlot(preview.x, preview.y, w, h, board, viewHeight));
  }
  // The desktop is what is on screen under the toolbar. It does not grow
  // with its windows and does not scroll: a window that hangs over the
  // bottom edge is cut off there, as on a computer's screen.
  return { boxes, height: Math.max(0, Math.round(viewHeight)) };
}

// topWindow is the key of the window in front: the one last brought there
// when it is showing, else the one used most recently, else any that shows.
function topWindow(items, frontKey, recent) {
  const visible = items.filter((item) => !item.minimized);
  if (!visible.length) return null;
  if (visible.some((item) => item.key === frontKey)) return frontKey;
  for (let i = recent.length - 1; i >= 0; i -= 1) {
    if (visible.some((item) => item.key === recent[i])) return recent[i];
  }
  return visible[visible.length - 1].key;
}

// On a phone, opening an app puts the others away: a player is minimized
// and plays on, and anything else is closed.
function putAway(items, keepKey) {
  return items.flatMap((item) => {
    if (item.key === keepKey) return [item];
    if (KEEPS_PLAYING.has(item.type)) return [item.minimized ? item : hideModule(item)];
    rememberModuleLayout(item);
    return [];
  });
}

// The card in use is on top, then a maximized card, then the rest in the
// order they were last used. All of it stays under the toolbar and its sheets.
const FRONT_Z = 600;
const MAXIMIZED_Z = 500;

function PlacedModule({ module, box, front, rank = 0, onSelect, onMoveStart, children }) {
  const nodeRef = useRef(null);
  // A flat translate keeps the card's own composited contents (a playing
  // video, a download progress bar) inside this layer so a higher z-index
  // sibling can cover them. Drag replaces it with the move offset.
  useLayoutEffect(() => {
    const node = nodeRef.current;
    if (!node) return;
    if (node.dataset.dragging === "true") {
      node.style.transform = `translate3d(${node.dataset.dragX || 0}px, ${node.dataset.dragY || 0}px, 0)`;
      return;
    }
    node.style.transform = "translate3d(0, 0, 0)";
  });

  const lockHeight =
    module.maximized ||
    (windowHeight(module.type) > 0 &&
      !(module.size === "custom" && Number(module.height) > 0));
  const style = {
    position: "absolute",
    left: box.x,
    top: box.y,
    width: box.w,
    ...(lockHeight ? { height: box.h, overflow: "hidden" } : null),
    zIndex: front ? FRONT_Z : module.maximized ? MAXIMIZED_Z : 1 + rank,
    isolation: "isolate",
    boxSizing: "border-box",
    display: module.minimized ? "none" : "flow-root",
    outline: "none",
  };

  return (
    <div
      ref={nodeRef}
      style={style}
      data-module-key={module.key}
      data-minimized={module.minimized ? "true" : "false"}
      tabIndex={-1}
      onPointerDownCapture={() => {
        onSelect?.(module.key);
      }}
      onPointerDown={(event) => {
        onMoveStart?.(module.key, box, event);
      }}
    >
      {children}
    </div>
  );
}

export default function Modules({
  config,
  saveConfig,
  saveConfigToDevice,
  deviceOnline = true,
  deviceInfo = null,
  onVideoPlaybackChange,
  onRefreshConfig,
}) {
  const [modules, setModules] = useState([]);
  const phone = useMediaQuery("(max-width:599.95px)", { noSsr: true });
  const boardRef = useRef(null);
  const [boardWidth, setBoardWidth] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(() =>
    typeof window === "undefined" ? 0 : window.innerHeight
  );
  const [viewTop, setViewTop] = useState(0);
  const [boardTop, setBoardTop] = useState(0);
  const [heights, setHeights] = useState({});
  const [resizePreview, setResizePreview] = useState(null);
  const [frontKey, setFrontKey] = useState(null);
  // Keys in the order the cards were last used, most recent last. A card that
  // loses the front stays above the ones used before it.
  const [recent, setRecent] = useState([]);
  const bringToFront = useCallback((key) => {
    setFrontKey(key);
    if (key == null) return;
    setRecent((prev) =>
      prev[prev.length - 1] === key ? prev : [...prev.filter((item) => item !== key), key]
    );
  }, []);
  const pendingFocusRef = useRef(null);
  const modulesRef = useRef(modules);
  modulesRef.current = modules;
  const frontRef = useRef({ key: frontKey, recent, phone });
  frontRef.current = { key: frontKey, recent, phone };

  // Every change to the windows goes through here. Two changes can land in
  // the same moment, such as the library bringing the player forward and
  // the player noting which video it holds. The list in hand is updated at
  // once, so the second is made from the first's result and not from the
  // list as it was last drawn.
  const commit = useCallback(
    (next) => {
      modulesRef.current = next;
      setModules(next);
      saveConfig({ modules: next });
    },
    [saveConfig]
  );

  const moveRef = useRef(null);
  const seenModuleKeysRef = useRef(null);
  const previewRef = useRef(null);
  const layoutRef = useRef({ boxes: new Map() });
  const metricsRef = useRef({ items: [], heights: {}, boardWidth: 0 });

  // Update modules from config when it changes
  useEffect(() => {
    if (config) {
      let modulesArray = [];

      // Handle new unified modules format
      if (config.modules && Array.isArray(config.modules)) {
        modulesArray = config.modules
          .filter(
            (mod) =>
              mod.type !== "pin" &&
              mod.type !== "webSocket" &&
              mod.type !== "camera"
          )
          .map((mod, idx) => ({
            ...mod,
            key: typeof mod.key === "number" ? mod.key : idx,
          }));
      }

      // The cards saved in this browser are not new. Anything after the first
      // load is, including the first card on an empty dashboard. A key that
      // left the config is forgotten so a later card can reuse it.
      const configKeys = new Set(modulesArray.map((mod) => mod.key));
      const seen = seenModuleKeysRef.current;
      if (seen == null) {
        seenModuleKeysRef.current = configKeys;
      } else {
        seen.forEach((key) => {
          if (!configKeys.has(key)) seen.delete(key);
        });
      }
      setModules(modulesArray);
    }
  }, [config]);

  // A module that was just added opens in the center. Its position is saved
  // so a later layout leaves it where it was put, including after a drag.
  // It also comes to the front and scrolls into view, so a card that returns
  // to a remembered spot below the fold is not added out of sight.
  useEffect(() => {
    const seen = seenModuleKeysRef.current;
    if (seen == null) return;
    // This can run on a module list older than the config that set `seen`,
    // so keys are only added here. Removal is handled where a card leaves.
    const markSeen = () => modules.forEach((module) => seen.add(module.key));
    const added = modules.filter((module) => !seen.has(module.key) && !module.minimized);
    if (added.length) {
      const latest = added[added.length - 1].key;
      pendingFocusRef.current = latest;
      bringToFront(latest);
    }
    const newcomers = modules.filter(
      (module) => !seen.has(module.key) && !hasAnchor(module)
    );
    if (!newcomers.length || !boardWidth || moveRef.current != null) {
      if (!newcomers.length) markSeen();
      return;
    }
    const boardTop = boardRef.current?.getBoundingClientRect().top ?? 0;
    // Each new window opens a step down and to the right of the last, so
    // the ones under it can still be seen and grabbed.
    const showing = modules.filter((module) => !module.minimized && hasAnchor(module)).length;
    const next = modules.map((module) => {
      const index = newcomers.findIndex((item) => item.key === module.key);
      if (index < 0) return module;
      const step = ((showing + index) % 5) - 1;
      const box = centerSlot(module, heights, boardWidth, boardTop, viewTop, viewportHeight, step);
      return { ...module, x: box.x, y: box.y };
    });
    markSeen();
    commit(next);
  }, [modules, boardWidth, heights, boardTop, viewTop, viewportHeight, commit, bringToFront]);

  // Use useMemo to ensure stable references
  const isAdmin = useIsAdmin();
  const moduleItems = useMemo(
    () => (isAdmin ? modules : modules.filter((module) => !ADMIN_MODULES.has(module.type))),
    [modules, isAdmin]
  );
  metricsRef.current = { items: moduleItems, heights, boardWidth, viewHeight: viewportHeight };
  previewRef.current = resizePreview;

  const layoutApi = useMemo(
    () => ({
      maxCardWidth(key) {
        const board = metricsRef.current.boardWidth;
        if (!board) return 0;
        const preview = previewRef.current;
        const x =
          preview && preview.key === key
            ? preview.x
            : layoutRef.current.boxes.get(key)?.x || 0;
        return Math.max(1, board - x - MODULE_GUTTER * 2);
      },
      boardWidth() {
        return metricsRef.current.boardWidth || 0;
      },
      origin(key) {
        const preview = previewRef.current;
        if (preview && preview.key === key) return { x: preview.x, y: preview.y };
        const box = layoutRef.current.boxes.get(key);
        return { x: box?.x || 0, y: box?.y || 0 };
      },
      previewResize(key, size) {
        setResizePreview((prev) => {
          if (!size) return null;
          const box = layoutRef.current.boxes.get(key) || { x: 0, y: 0 };
          const next = {
            key,
            x: Number.isFinite(size.x) ? size.x : prev?.key === key ? prev.x : box.x,
            y: Number.isFinite(size.y) ? size.y : prev?.key === key ? prev.y : box.y,
            width: size.width,
            height: size.height,
          };
          if (
            prev &&
            prev.key === next.key &&
            prev.x === next.x &&
            prev.y === next.y &&
            prev.width === next.width &&
            prev.height === next.height
          ) {
            return prev;
          }
          return next;
        });
      },
    }),
    []
  );

  const startMove = (key, box, event) => {
    if (phone) return;
    if (metricsRef.current.items.some((item) => item.key === key && item.maximized)) return;
    if (!event.isPrimary || event.button !== 0) return;
    const target = event.target;
    if (!(target instanceof Element)) return;
    if (!target.closest(".window-titlebar") || target.closest(CONTROL_SELECTOR)) return;
    const drag = {
      key,
      x: box.x,
      y: box.y,
      px: event.clientX,
      py: event.clientY,
      w: box.w,
      h: box.h,
      active: false,
      slot: null,
    };
    moveRef.current = drag;

    const onMove = (ev) => {
      const current = moveRef.current;
      if (!current || current.key !== key) return;
      const dx = ev.clientX - current.px;
      const dy = ev.clientY - current.py;
      if (!current.active) {
        if (Math.hypot(dx, dy) < MOVE_THRESHOLD) return;
        current.active = true;
        const node = boardRef.current?.querySelector(
          `[data-module-key="${key}"]`
        );
        current.node = node;
        if (node) {
          node.dataset.dragging = "true";
          node.style.willChange = "transform";
        }
        bringToFront(key);
      }
      const slot = clampSlot(
        current.x + dx,
        current.y + dy,
        current.w,
        current.h,
        metricsRef.current.boardWidth,
        metricsRef.current.viewHeight
      );
      current.slot = slot;
      if (current.node) {
        const dragX = slot.x - current.x;
        const dragY = slot.y - current.y;
        current.node.dataset.dragX = String(dragX);
        current.node.dataset.dragY = String(dragY);
        current.node.style.transform = `translate3d(${dragX}px, ${dragY}px, 0)`;
      }
    };

    const finish = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
      const current = moveRef.current;
      moveRef.current = null;
      if (current?.node) {
        delete current.node.dataset.dragging;
        delete current.node.dataset.dragX;
        delete current.node.dataset.dragY;
        current.node.style.willChange = "";
        current.node.style.transform = "translate3d(0, 0, 0)";
        if (current.slot) {
          current.node.style.left = `${current.slot.x}px`;
          current.node.style.top = `${current.slot.y}px`;
        }
      }
      if (!current?.active || !current.slot) return;
      const suppressClick = (click) => {
        click.preventDefault();
        click.stopPropagation();
      };
      window.addEventListener("click", suppressClick, true);
      window.addEventListener("dblclick", suppressClick, true);
      setTimeout(() => {
        window.removeEventListener("click", suppressClick, true);
        window.removeEventListener("dblclick", suppressClick, true);
      }, 400);
      const items = modulesRef.current;
      const active = items.find((item) => item.key === key);
      if (!active) return;
      if (active.x === current.slot.x && active.y === current.slot.y) return;
      commit(items.map((item) => (item.key === key ? { ...item, x: current.slot.x, y: current.slot.y } : item)));
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
  };

  useEffect(() => {
    const key = pendingFocusRef.current;
    if (key == null) return undefined;
    const node = boardRef.current?.querySelector(`[data-module-key="${key}"]`);
    if (!node || node.dataset.minimized === "true") return undefined;
    pendingFocusRef.current = null;
    node.scrollIntoView({ behavior: "smooth", block: "nearest" });
    node.focus({ preventScroll: true });
    return undefined;
  }, [modules, frontKey]);

  // Minimizing a window hands the front to the one used before it.
  const minimize = useCallback(
    (key) => {
      const next = modulesRef.current.map((module) => (module.key === key ? hideModule(module) : module));
      pendingFocusRef.current = null;
      setFrontKey(topWindow(next, null, frontRef.current.recent.filter((item) => item !== key)));
      commit(next);
    },
    [commit]
  );

  // A press on an app's toolbar button, or an app asking for another one.
  // "toggle" works as a taskbar does: open it, bring it to the front, or
  // minimize it when it is already in front. "open" never minimizes.
  const activate = useCallback(
    (target, mode) => {
      const current = modulesRef.current;
      const onPhone = frontRef.current.phone;
      const existing = current.find(
        (module) => module.type === target.type && (target.info == null || module.info === target.info)
      );
      if (!existing) {
        const app = appFor(target.type, target.info);
        const key =
          current.reduce((max, module) => Math.max(max, typeof module.key === "number" ? module.key : -1), -1) + 1;
        const fresh = withRememberedLayout({ ...(app ? app.module : null), ...target, key });
        // The effect that greets a new window brings it to the front.
        commit([...(onPhone ? putAway(current, null) : current), { ...fresh, minimized: false }]);
        return;
      }
      const top = topWindow(current, frontRef.current.key, frontRef.current.recent);
      if (mode === "toggle" && !onPhone && !existing.minimized && top === existing.key) {
        minimize(existing.key);
        return;
      }
      let next = current.map((module) => (module.key === existing.key ? showModule(module) : module));
      if (onPhone) next = putAway(next, existing.key);
      if (next.length !== current.length || next.some((module, index) => module !== current[index])) commit(next);
      pendingFocusRef.current = existing.key;
      bringToFront(existing.key);
    },
    [commit, minimize, bringToFront]
  );

  useEffect(() => subscribeModuleToggle(activate), [activate]);
  useEffect(() => subscribePlayer(() => activate({ type: "moviePlayer" }, "open")), [activate]);
  useEffect(() => subscribeLibrary(() => activate({ type: "videoLibrary" }, "open")), [activate]);

  const openVideoLibrary = () => activate({ type: "videoLibrary" }, "open");
  const playFromLibrary = (_file, videoDir) =>
    activate({ type: "moviePlayer", ...(videoDir ? { videoDir } : null) }, "open");

  // A phone shows one app. Windows left open side by side on a wider screen
  // are put away behind the one in front.
  useEffect(() => {
    if (!phone) return;
    if (modules.filter((module) => !module.minimized).length < 2) return;
    const keep = topWindow(modules, frontKey, recent);
    commit(modules.map((module) => (module.minimized || module.key === keep ? module : hideModule(module))));
  }, [phone, modules, frontKey, recent, commit]);

  // The toolbar shows which app is in front.
  const topKey = topWindow(modules, frontKey, recent);
  useEffect(() => {
    const top = modules.find((module) => module.key === topKey);
    announceWindows({ frontType: top?.type || "", frontInfo: top?.info || "", phone });
  }, [modules, topKey, phone]);

  const desk = useMemo(() => ({ phone, frontKey: topKey, minimize }), [phone, topKey, minimize]);

  const updateModule = (moduleKey, moduleState) => {
    const updatedModules = modulesRef.current.map((module) => {
      if (module.key === moduleKey) {
        return { ...module, ...moduleState };
      }
      if (moduleState.maximized && module.maximized) {
        return { ...module, maximized: false };
      }
      return module;
    });

    commit(updatedModules);
    if (moduleState.maximized) bringToFront(moduleKey);
  };

  const deleteModule = (moduleKey) => {
    const removed = modulesRef.current.find((module) => module.key === moduleKey);
    if (removed) rememberModuleLayout(removed);
    const updatedModules = modulesRef.current.filter((module) => module.key !== moduleKey);
    // A later card can reuse this key. It must open as a new card and must
    // not inherit this one's place in the stack.
    seenModuleKeysRef.current?.delete(moduleKey);
    setRecent((prev) => prev.filter((key) => key !== moduleKey));
    if (frontKey === moduleKey) setFrontKey(null);
    commit(updatedModules);
  };

  useLayoutEffect(() => {
    const board = boardRef.current;
    if (!board) return undefined;
    const updateWidth = () => setBoardWidth(board.clientWidth);
    updateWidth();
    const ro = new ResizeObserver(updateWidth);
    ro.observe(board);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const scroller = boardRef.current?.closest(".dashboard-scroll") || null;
    const update = () => {
      const view = scroller ? scroller.getBoundingClientRect() : null;
      // The room the scroller leaves at its bottom for the TV's remote is
      // not part of what a page or a maximized window may cover.
      const pad = scroller ? parseFloat(getComputedStyle(scroller).paddingBottom) || 0 : 0;
      setViewportHeight(view && view.height > 0 ? Math.max(160, view.height - pad) : window.innerHeight);
      setViewTop((prev) => {
        const next = view ? view.top : 0;
        return Math.abs(prev - next) < 1 ? prev : next;
      });
      const top = boardRef.current?.getBoundingClientRect().top;
      if (Number.isFinite(top)) {
        setBoardTop((prev) => (Math.abs(prev - top) < 1 ? prev : top));
      }
    };
    update();
    const sized = scroller && typeof ResizeObserver === "function" ? new ResizeObserver(update) : null;
    sized?.observe(scroller);
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, { passive: true });
    scroller?.addEventListener("scroll", update, { passive: true });
    return () => {
      sized?.disconnect();
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update);
      scroller?.removeEventListener("scroll", update);
    };
  }, []);

  useEffect(() => {
    const board = boardRef.current;
    if (!board) return undefined;
    const ro = new ResizeObserver((entries) => {
      setHeights((prev) => {
        let changed = false;
        const next = { ...prev };
        entries.forEach((entry) => {
          if (entry.target.hasAttribute("data-resizing")) return;
          const key = entry.target.getAttribute("data-module-key");
          if (key == null) return;
          if (
            moveRef.current?.active &&
            String(key) === String(moveRef.current.key)
          ) {
            return;
          }
          if (entry.target.dataset.minimized === "true") return;
          const height = Math.round(entry.target.offsetHeight);
          if (height < 1) return;
          if (Math.abs((next[key] || 0) - height) > 4) {
            next[key] = height;
            changed = true;
          }
        });
        return changed ? next : prev;
      });
    });
    const watch = () => {
      board.querySelectorAll("[data-module-key]").forEach((node) => ro.observe(node));
    };
    watch();
    const mo = new MutationObserver(watch);
    mo.observe(board, { childList: true, subtree: true });
    return () => {
      ro.disconnect();
      mo.disconnect();
    };
  }, [moduleItems]);

  const placedItems = useMemo(
    () => moduleItems.filter((item) => !item.minimized),
    [moduleItems]
  );
  const pageKey = phone ? topWindow(moduleItems, frontKey, recent) : null;
  const layout = useMemo(
    () =>
      layoutModules(
        placedItems,
        heights,
        boardWidth,
        resizePreview,
        boardTop,
        viewTop,
        viewportHeight,
        pageKey
      ),
    [placedItems, heights, boardWidth, resizePreview, boardTop, viewTop, viewportHeight, pageKey]
  );
  layoutRef.current = layout;

  const renderModule = (saved) => {
    // On a phone the app in front is a page: it fills the dashboard as a
    // maximized window does. What is saved for a wider screen is left alone.
    const module = phone && !saved.minimized ? { ...saved, maximized: true } : saved;
    let child = null;
    if (module.type === "musicPlayer") {
      child = (
        <MusicPlayerSlot
          config={module}
          onUpdate={updateModule}
          onDelete={deleteModule}
        />
      );
    } else if (module.type === "moviePlayer") {
      child = (
        <MoviePlayerModule
          config={module}
          front={module.key === topKey}
          onUpdate={updateModule}
          onDelete={deleteModule}
          onOpenLibrary={openVideoLibrary}
          deviceOnline={deviceOnline}
          onVideoPlaybackChange={onVideoPlaybackChange}
        />
      );
    } else if (module.type === "videoLibrary") {
      child = (
        <VideoLibraryModule
          config={module}
          onUpdate={updateModule}
          onDelete={deleteModule}
          onPlay={playFromLibrary}
          deviceOnline={deviceOnline}
        />
      );
    } else if (module.type === "videoConversions") {
      child = (
        <VideoConversionsModule
          module={module}
          deviceOnline={deviceOnline}
          onUpdate={updateModule}
          onDelete={deleteModule}
        />
      );
    } else if (module.type === "torrents") {
      child = (
        <TorrentModule
          module={module}
          deviceOnline={deviceOnline}
          onUpdate={updateModule}
          onDelete={deleteModule}
        />
      );
    } else if (module.type === "downloadOptions") {
      child = (
        <DownloadOptionsModule
          module={module}
          onUpdate={updateModule}
          onDelete={deleteModule}
        />
      );
    } else if (module.type === "torrentDownloads") {
      child = (
        <TorrentDownloadsModule
          module={module}
          deviceOnline={deviceOnline}
          onUpdate={updateModule}
          onDelete={deleteModule}
        />
      );
    } else if (module.type === "systemInfo") {
      child = (
        <SystemInfoModule
          module={module}
          config={config}
          deviceInfo={deviceInfo}
          deviceOnline={deviceOnline}
          onUpdate={updateModule}
          onDelete={deleteModule}
        />
      );
    } else if (module.type === "files") {
      child = (
        <FilesModule
          module={module}
          config={config}
          deviceOnline={deviceOnline}
          onUpdate={updateModule}
          onDelete={deleteModule}
        />
      );
    } else if (module.type === "settings") {
      child = (
        <SettingsModule
          module={module}
          config={config}
          deviceInfo={deviceInfo}
          deviceOnline={deviceOnline}
          saveConfigToDevice={saveConfigToDevice}
          onRefreshConfig={onRefreshConfig}
          onUpdate={updateModule}
          onDelete={deleteModule}
        />
      );
    } else if (module.type === "logs") {
      child = (
        <LogsModule
          module={module}
          config={config}
          deviceOnline={deviceOnline}
          saveConfig={saveConfig}
          saveConfigToDevice={saveConfigToDevice}
          onUpdate={updateModule}
          onDelete={deleteModule}
        />
      );
    }
    if (!child) return null;
    const box = layout.boxes.get(module.key) || {
      x: 0,
      y: 0,
      w: moduleSlotWidth(module, boardWidth) || boardWidth,
    };
    return (
      <PlacedModule
        key={`${module.type}-${module.key}`}
        module={module}
        box={box}
        front={module.key === topKey}
        rank={recent.indexOf(module.key) + 1}
        onSelect={bringToFront}
        onMoveStart={startMove}
      >
        {child}
      </PlacedModule>
    );
  };

  const boardHeight = layout.height;

  const nothingShown = config && !moduleItems.some((module) => !module.minimized);

  return (
    <ModuleLayoutContext.Provider value={layoutApi}>
      <WindowContext.Provider value={desk}>
      {nothingShown ? (
        <Box
          sx={{
            position: "absolute",
            inset: 0,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            gap: 1,
            px: 3,
            textAlign: "center",
            color: "rgba(255, 255, 255, 0.38)",
            pointerEvents: "none",
          }}
        >
          <WidgetsOutlinedIcon sx={{ fontSize: 44, opacity: 0.7 }} />
          <Typography sx={{ fontWeight: 600, color: "rgba(255, 255, 255, 0.6)" }}>
            {moduleItems.length ? "Everything's tucked away" : "Nothing open yet"}
          </Typography>
          <Typography variant="body2">
            {phone ? "Pick something from the bar below." : "Pick something from the toolbar to open it in a window."}
          </Typography>
        </Box>
      ) : null}
      <div
        className="module-board"
        style={{
          width: "100%",
          marginTop: 0,
          boxSizing: "border-box",
          paddingLeft: phone ? 0 : MODULE_GUTTER,
          paddingRight: phone ? 0 : MODULE_GUTTER,
        }}
      >
        <div
          ref={boardRef}
          style={{
            position: "relative",
            width: "100%",
            height: boardHeight,
            minHeight: "100px",
            // What hangs over the bottom edge is cut off, so the desktop
            // never scrolls its windows up under the toolbar.
            overflow: "hidden",
          }}
        >
          {moduleItems.map((module) => renderModule(module))}
        </div>
      </div>
      </WindowContext.Provider>
    </ModuleLayoutContext.Provider>
  );
}
