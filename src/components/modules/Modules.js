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
import { ModuleLayoutContext } from "./moduleLayoutContext";
import { rememberModuleLayout, withRememberedLayout } from "./moduleLayout";
import { subscribeModuleFocus } from "./moduleFocus";
import { subscribeDownload } from "./torrents/downloadRequest";
import { requestLibrary, subscribePlayer } from "./movie/videoPlayRequest";
import {
  MODULE_GUTTER,
  MODULE_SIZES,
  moduleSlotWidth,
  viewableCardHeight,
} from "./moduleConfig";

// Buttons, fields, and sliders keep their own gestures. Everything else on
// the card can start a move. A finger on a scrolling list still scrolls.
const CONTROL_SELECTOR =
  "[data-no-dnd], input, textarea, select, button, a, label, .MuiSlider-root, .MuiIconButton-root, .MuiSwitch-root, .MuiCheckbox-root";
const MOVE_THRESHOLD = 4;

function estimateHeight(module) {
  let height = 280;
  if (module.type === "systemInfo") {
    height = module.info === "system" ? 720 : module.info === "storage" ? 760 : 460;
  } else if (
    module.type === "musicPlayer" ||
    module.type === "moviePlayer" ||
    module.type === "videoLibrary" ||
    module.type === "videoConversions"
  ) {
    height = viewableCardHeight();
  } else if (module.type === "logs") {
    height = 520;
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
  if (item.type === "videoConversions" && !customHeight && !item.maximized) {
    natural = viewableCardHeight() + MODULE_GUTTER * 2;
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

function clampSlot(x, y, w, h, board) {
  const width = Math.max(1, Math.min(w, Math.max(1, board || w)));
  const maxX = Math.max(0, (board || width) - width);
  return {
    x: Math.min(maxX, Math.max(0, Math.round(x))),
    y: Math.max(0, Math.round(y)),
    w: width,
    h: Math.max(1, h),
  };
}

// A phone is too narrow for cards to sit beside each other. Stack them in
// one column and leave the saved positions for a wider screen.
const STACK_WIDTH = 1000;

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

function stackWidth(item, board, preview) {
  if (!item || item.wide || item.maximized) return board;
  const previewWidth =
    preview && item.key === preview.key && Number(preview.width) > 0
      ? Number(preview.width)
      : 0;
  const savedWidth =
    !previewWidth && item.size === "custom" && Number(item.width) > 0
      ? Number(item.width)
      : 0;
  const width = previewWidth || savedWidth;
  if (!width) return board;
  return Math.min(board, Math.max(1, Math.round(width) + MODULE_GUTTER * 2));
}

function stackModules(items, heights, board, preview) {
  const boxes = new Map();
  let y = 0;
  items.forEach((item) => {
    const viewHeight = Number(preview?.viewHeight) || 0;
    const previewHeight =
      preview && item.key === preview.key && Number(preview.height) > 0
        ? Math.max(1, Math.round(preview.height) + MODULE_GUTTER * 2)
        : 0;
    let h = previewHeight || moduleHeight(item, heights, viewHeight);
    if (viewHeight > 0) h = Math.min(h, Math.round(viewHeight));
    boxes.set(item.key, { x: 0, y, w: stackWidth(item, board, preview), h });
    y += h;
  });
  return { boxes, height: y, stacked: true };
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
  const y = origin + view / 2 - top - h / 2 + shift;
  return clampSlot(x, y, w, h, board);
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

function layoutModules(items, heights, boardWidth, preview, boardTop, viewTop, viewHeight) {
  const board = Math.max(0, Math.round(boardWidth || 0));
  const boxes = new Map();
  if (!board) return { boxes, height: 0, stacked: false };
  const cover = (item) =>
    item?.maximized ? visibleDashboardBox(board, boardTop, viewTop, viewHeight) : null;
  if (board < STACK_WIDTH) {
    const stacked = stackModules(items, heights, board, { ...preview, viewHeight });
    items.forEach((item) => {
      const box = cover(item);
      if (!box) return;
      stacked.boxes.set(item.key, box);
      stacked.height = Math.max(stacked.height, box.y + box.h);
    });
    return stacked;
  }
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
    boxes.set(item.key, clampSlot(item.x, item.y, w, h, board));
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
    boxes.set(preview.key, clampSlot(preview.x, preview.y, w, h, board));
  }
  let height = 0;
  boxes.forEach((box) => {
    height = Math.max(height, box.y + box.h);
  });
  return { boxes, height, stacked: false };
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
    (module.type === "videoConversions" &&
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
  controlWs,
  onVideoPlaybackChange,
}) {
  const [modules, setModules] = useState([]);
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
    const next = modules.map((module) => {
      const index = newcomers.findIndex((item) => item.key === module.key);
      if (index < 0) return module;
      const box = centerSlot(module, heights, boardWidth, boardTop, viewTop, viewportHeight, index);
      return { ...module, x: box.x, y: box.y };
    });
    markSeen();
    setModules(next);
    saveConfig({ modules: next });
  }, [modules, boardWidth, heights, boardTop, viewTop, viewportHeight, saveConfig, bringToFront]);

  // Use useMemo to ensure stable references
  const moduleItems = useMemo(() => modules, [modules]);
  metricsRef.current = { items: moduleItems, heights, boardWidth };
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
    if (metricsRef.current.items.some((item) => item.key === key && item.maximized)) return;
    if (!event.isPrimary || event.button !== 0) return;
    const target = event.target;
    if (!(target instanceof Element)) return;
    if (target.closest(CONTROL_SELECTOR)) return;
    if (event.pointerType === "touch" && target.closest("[data-dnd-scroll]")) return;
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
        metricsRef.current.boardWidth
      );
      current.slot = slot;
      if (current.node) {
        const dragX = slot.x - current.x;
        const dragY = slot.y - current.y;
        current.node.dataset.dragX = String(dragX);
        current.node.dataset.dragY = String(dragY);
        current.node.style.transform = `translate3d(${dragX}px, ${dragY}px, 0)`;
      }
      const board = boardRef.current;
      if (board) {
        const needed = slot.y + current.h;
        if (needed > board.clientHeight) board.style.height = `${needed}px`;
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
        if (current.slot && !layoutRef.current.stacked) {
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
      const items = metricsRef.current.items;
      if (layoutRef.current.stacked) {
        const visibleIdx = [];
        items.forEach((item, index) => {
          if (!item.minimized) visibleIdx.push(index);
        });
        const visible = visibleIdx.map((index) => items[index]);
        const moving = visible.find((item) => item.key === key);
        if (!moving) return;
        const others = visible.filter((item) => item.key !== key);
        let insert = others.length;
        let stackY = 0;
        for (let i = 0; i < others.length; i += 1) {
          const h = moduleHeight(others[i], metricsRef.current.heights);
          if (current.slot.y < stackY + h / 2) {
            insert = i;
            break;
          }
          stackY += h;
        }
        const nextVisible = others.slice();
        nextVisible.splice(insert, 0, moving);
        const next = items.slice();
        nextVisible.forEach((item, index) => {
          next[visibleIdx[index]] = item;
        });
        const orderChanged = nextVisible.some((item, index) => item.key !== visible[index].key);
        if (!orderChanged) return;
        setModules(next);
        saveConfig({ modules: next });
        return;
      }
      const active = items.find((item) => item.key === key);
      if (!active) return;
      if (active.x === current.slot.x && active.y === current.slot.y) return;
      const next = items.map((item) =>
        item.key === key ? { ...item, x: current.slot.x, y: current.slot.y } : item
      );
      setModules(next);
      saveConfig({ modules: next });
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
  };

  const openDownloadOptions = (hit) => {
    if (!hit?.url) return;
    if (modules.some((item) => item.type === "downloadOptions" && item.url === hit.url)) return;
    const maxKey = modules.reduce(
      (max, item) => Math.max(max, typeof item.key === "number" ? item.key : -1),
      -1
    );
    const next = [
      ...modules,
      withRememberedLayout({
        type: "downloadOptions",
        name: hit.name || "Download",
        key: maxKey + 1,
        url: hit.url,
        torrentName: hit.name || "",
      }),
    ];
    setModules(next);
    saveConfig({ modules: next });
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

  useEffect(() => {
    return subscribeModuleFocus((target) => {
      const existing = modules.find(
        (module) => module.type === target.type && (target.info == null || module.info === target.info)
      );
      if (!existing) return;
      // A maximized card covers the dashboard. The toolbar button for another
      // card only has to put that card in front of it.
      const covered = modules.some((module) => module.maximized);
      if (!covered && !existing.minimized && frontKey === existing.key) {
        const next = modules.map((module) =>
          module.key === existing.key ? hideModule(module) : module
        );
        pendingFocusRef.current = null;
        setFrontKey(null);
        setModules(next);
        saveConfig({ modules: next });
        return;
      }
      const next = modules.map((module) =>
        module.key === existing.key ? showModule(module) : module
      );
      const changed = next.some((module, index) => module !== modules[index]);
      if (changed) {
        setModules(next);
        saveConfig({ modules: next });
      }
      pendingFocusRef.current = existing.key;
      bringToFront(existing.key);
    });
  }, [modules, saveConfig, frontKey]);

  const openVideoLibrary = () => {
    const existing = modules.find((module) => module.type === "videoLibrary");
    if (existing) {
      if (existing.minimized) {
        const next = modules.map((module) => {
          if (module.key === existing.key) return showModule(module);
          if (module.maximized && existing.restoreMaximized) return { ...module, maximized: false };
          return module;
        });
        setModules(next);
        saveConfig({ modules: next });
      }
      pendingFocusRef.current = existing.key;
      bringToFront(existing.key);
      return;
    }
    requestLibrary();
  };

  const playFromLibrary = (_file, videoDir) => {
    setModules((current) => {
      if (current.some((module) => module.type === "moviePlayer")) return current;
      const next = [
        ...current,
        withRememberedLayout({
          type: "moviePlayer",
          name: "Video Player",
          videoDir: videoDir || "/Videos",
          key:
            current.reduce(
              (max, module) => Math.max(max, typeof module.key === "number" ? module.key : -1),
              -1
            ) + 1,
        }),
      ];
      saveConfig({ modules: next });
      return next;
    });
  };

  const openVideoPlayer = (_file, videoDir) => {
    if (modules.some((module) => module.type === "moviePlayer")) return;
    const maxKey = modules.reduce(
      (max, module) => Math.max(max, typeof module.key === "number" ? module.key : -1),
      -1
    );
    const next = [
      ...modules,
      withRememberedLayout({
        type: "moviePlayer",
        name: "Video Player",
        videoDir: videoDir || "/Videos",
        key: maxKey + 1,
      }),
    ];
    setModules(next);
    saveConfig({ modules: next });
  };

  useEffect(() => subscribeDownload(openDownloadOptions), [modules]);
  useEffect(() => subscribePlayer(() => openVideoPlayer()), [modules]);

  const updateModule = (moduleKey, moduleState) => {
    const updatedModules = modules.map((module) => {
      if (module.key === moduleKey) {
        return { ...module, ...moduleState };
      }
      if (moduleState.maximized && module.maximized) {
        return { ...module, maximized: false };
      }
      return module;
    });

    setModules(updatedModules);
    saveConfig({ modules: updatedModules });
    if (moduleState.maximized) bringToFront(moduleKey);
  };

  const deleteModule = (moduleKey) => {
    const removed = modules.find((module) => module.key === moduleKey);
    if (removed) rememberModuleLayout(removed);
    const updatedModules = modules.filter((module) => module.key !== moduleKey);
    // A later card can reuse this key. It must open as a new card and must
    // not inherit this one's place in the stack.
    seenModuleKeysRef.current?.delete(moduleKey);
    setRecent((prev) => prev.filter((key) => key !== moduleKey));
    setModules(updatedModules);
    saveConfig({ modules: updatedModules });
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
      setViewportHeight(view && view.height > 0 ? view.height : window.innerHeight);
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
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, { passive: true });
    scroller?.addEventListener("scroll", update, { passive: true });
    return () => {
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
  const layout = useMemo(
    () =>
      layoutModules(
        placedItems,
        heights,
        boardWidth,
        resizePreview,
        boardTop,
        viewTop,
        viewportHeight
      ),
    [placedItems, heights, boardWidth, resizePreview, boardTop, viewTop, viewportHeight]
  );
  layoutRef.current = layout;

  const renderModule = (module) => {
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
          front={module.key === frontKey}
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
          onOpenDownload={openDownloadOptions}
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
        front={module.key === frontKey}
        rank={recent.indexOf(module.key) + 1}
        onSelect={bringToFront}
        onMoveStart={startMove}
      >
        {child}
      </PlacedModule>
    );
  };

  const boardHeight = layout.height;

  return (
    <ModuleLayoutContext.Provider value={layoutApi}>
      <div
        className="module-board"
        style={{
          width: "100%",
          marginTop: 0,
          boxSizing: "border-box",
          paddingLeft: MODULE_GUTTER,
          paddingRight: MODULE_GUTTER,
        }}
      >
        <div
          ref={boardRef}
          style={{
            position: "relative",
            width: "100%",
            height: boardHeight,
            minHeight: "100px",
          }}
        >
          {moduleItems.map((module) => renderModule(module))}
        </div>
      </div>
    </ModuleLayoutContext.Provider>
  );
}
