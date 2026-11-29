import React, { useState, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import {
  DndContext,
  DragOverlay,
  closestCenter,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  SortableContext,
} from "@dnd-kit/sortable";
import { useSortable } from "@dnd-kit/sortable";
import MusicPlayerModule from "./music/MusicPlayerModule";
import MoviePlayerModule from "./movie/MoviePlayerModule";
import VideoCatalogModule from "./movie/VideoCatalogModule";
import SystemInfoModule from "./systemInfo/SystemInfoModule";
import LogsModule from "./logs/LogsModule";
import VideoConversionsModule from "./conversions/VideoConversionsModule";
import TorrentModule from "./torrents/TorrentModule";
import TorrentDownloadsModule from "./torrents/TorrentDownloadsModule";
import DownloadOptionsModule from "./torrents/DownloadOptionsModule";
import { ModuleLayoutContext } from "./Module";
import { SECTIONS } from "../common/SectionTitle";
import { fetchVideos } from "../../utils/videoLibrary";
import { fetchTorrents } from "../../utils/torrents";
import {
  MODULE_GUTTER,
  MODULE_SIZES,
  moduleSlotWidth,
  viewableCardHeight,
} from "./moduleConfig";

// A scroll or a control inside a module must not start a drag. dnd-kit's
// PointerSensor otherwise treats the first 8px of a finger scroll as a move.
class ModulePointerSensor extends PointerSensor {
  static activators = [
    {
      eventName: "onPointerDown",
      handler: ({ nativeEvent: event }) => {
        if (!event.isPrimary || event.button !== 0) return false;
        const target = event.target;
        if (!(target instanceof Element)) return false;
        if (
          target.closest(
            "[data-no-dnd], input, textarea, select, button, a, label, .MuiSlider-root, .MuiIconButton-root, .MuiSwitch-root, .MuiCheckbox-root"
          )
        ) {
          return false;
        }
        return true;
      },
    },
  ];
}

function estimateHeight(module) {
  let height = 280;
  if (module.type === "systemInfo") {
    height = module.info === "system" ? 720 : module.info === "storage" ? 760 : 460;
  } else if (
    module.type === "musicPlayer" ||
    module.type === "moviePlayer" ||
    module.type === "videoCatalog"
  ) {
    height = viewableCardHeight();
  } else if (module.type === "logs") {
    height = 520;
  }
  return height + 20;
}

function moduleHeight(item, heights) {
  const measured = heights[String(item.key)];
  const customHeight =
    item.size === "custom" && Number(item.height) > 0
      ? Math.round(Number(item.height) + MODULE_GUTTER * 2)
      : 0;
  const presetHeight =
    !customHeight && item.size && MODULE_SIZES[item.size] && !item.wide
      ? MODULE_SIZES[item.size].height + MODULE_GUTTER * 2
      : 0;
  const preferred = customHeight || presetHeight || 0;
  return Math.max(preferred, measured || 0) || estimateHeight(item);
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

function stackModules(items, heights, board, preview) {
  const boxes = new Map();
  let y = 0;
  items.forEach((item) => {
    const h =
      preview && item.key === preview.key
        ? Math.max(1, Math.round(preview.height) + MODULE_GUTTER * 2)
        : moduleHeight(item, heights);
    boxes.set(item.key, { x: 0, y, w: board, h });
    y += h;
  });
  return { boxes, height: y, stacked: true };
}

function slotSize(item, heights, board, size) {
  if (size) {
    const w = item?.wide
      ? board
      : Math.min(board, Math.max(1, Math.round(size.width)) + MODULE_GUTTER * 2);
    return {
      w: Math.max(1, w),
      h: Math.max(1, Math.round(size.height) + MODULE_GUTTER * 2),
    };
  }
  return {
    w: Math.max(1, moduleSlotWidth(item, board) || board || 1),
    h: moduleHeight(item, heights),
  };
}

// A new module opens in the middle of the visible dashboard. Later ones sit
// a little aside so they can be grabbed. Nothing is packed into a column.
function centerSlot(item, heights, board, boardTop, stagger) {
  const { w, h } = slotSize(item, heights, board);
  const shift = (stagger || 0) * 36;
  const top = Number.isFinite(boardTop) ? boardTop : 0;
  const x = (board - w) / 2 + shift;
  const y = (typeof window === "undefined" ? 0 : window.innerHeight) / 2 - top - h / 2 + shift;
  return clampSlot(x, y, w, h, board);
}

function layoutModules(items, heights, boardWidth, preview, boardTop) {
  const board = Math.max(0, Math.round(boardWidth || 0));
  const boxes = new Map();
  if (!board) return { boxes, height: 0, stacked: false };
  if (board < STACK_WIDTH) return stackModules(items, heights, board, preview);
  let stagger = 0;
  items.forEach((item) => {
    if (preview && item.key === preview.key) return;
    if (hasAnchor(item)) return;
    boxes.set(item.key, centerSlot(item, heights, board, boardTop, stagger));
    stagger += 1;
  });
  items.forEach((item) => {
    if (preview && item.key === preview.key) return;
    if (!hasAnchor(item)) return;
    const { w, h } = slotSize(item, heights, board);
    boxes.set(item.key, clampSlot(item.x, item.y, w, h, board));
  });
  if (preview) {
    const item = items.find((entry) => entry.key === preview.key) || {};
    const { w, h } = slotSize(item, heights, board, {
      width: preview.width,
      height: preview.height,
    });
    boxes.set(preview.key, clampSlot(preview.x, preview.y, w, h, board));
  }
  let height = 0;
  boxes.forEach((box) => {
    height = Math.max(height, box.y + box.h);
  });
  return { boxes, height, stacked: false };
}

function queueAction(ids, seenRef) {
  const list = (ids || []).filter(Boolean);
  const first = seenRef.current == null;
  const prev = seenRef.current || new Set();
  const added = list.some((id) => !prev.has(id));
  seenRef.current = new Set(list);
  if (list.length === 0) return "remove";
  if (first || added) return "add";
  return "keep";
}

function conversionAction(ids, seenRef) {
  const list = (ids || []).filter(Boolean);
  const first = seenRef.current == null;
  const prev = seenRef.current || new Set();
  const added = list.some((id) => !prev.has(id));
  seenRef.current = new Set(list);
  if (added) return "add";
  if (!first && prev.size > 0 && list.length === 0) return "remove";
  return "keep";
}

function applyQueue(modules, type, name, action, keepManual = false) {
  const found = modules.filter((module) => module.type === type);
  if (action === "remove") {
    if (!found.length) return modules;
    // A card the user added has no auto flag, so an empty queue leaves it up.
    if (keepManual) {
      if (!found.some((module) => module.auto)) return modules;
      return modules.filter((module) => module.type !== type || !module.auto);
    }
    return modules.filter((module) => module.type !== type);
  }
  if (action === "add" && !found.length) {
    const maxKey = modules.reduce(
      (max, module) => Math.max(max, typeof module.key === "number" ? module.key : -1),
      -1
    );
    return [
      ...modules,
      { type, name, key: maxKey + 1, ...(keepManual ? { auto: true } : {}) },
    ];
  }
  return modules;
}

function SortableModule({ module, box, hidden, front, onSelect, children }) {
  const { attributes, listeners, setNodeRef } = useSortable({
    id: `module-${module.key}`,
    animateLayoutChanges: () => false,
  });
  const { onPointerDown, ...restListeners } = listeners || {};

  const style = {
    position: "absolute",
    left: box.x,
    top: box.y,
    width: box.w,
    zIndex: hidden ? 0 : front ? 4 : 1,
    opacity: hidden ? 0 : 1,
    boxSizing: "border-box",
    display: "flow-root",
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      data-module-key={module.key}
      {...attributes}
      {...restListeners}
      onPointerDown={(event) => {
        onSelect?.(module.key);
        onPointerDown?.(event);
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
  onMusicPlaybackChange,
  onVideoPlaybackChange,
}) {
  const [modules, setModules] = useState([]);
  const boardRef = useRef(null);
  const [boardWidth, setBoardWidth] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(() =>
    typeof window === "undefined" ? 0 : window.innerHeight
  );
  const [heights, setHeights] = useState({});
  const [resizePreview, setResizePreview] = useState(null);
  const [dragKey, setDragKey] = useState(null);
  const [frontKey, setFrontKey] = useState(null);
  const [dropSlot, setDropSlot] = useState(null);
  const [dragSize, setDragSize] = useState(null);
  const dragKeyRef = useRef(null);
  const dropSlotRef = useRef(null);
  const seenModuleKeysRef = useRef(null);
  const downloadIDsRef = useRef(null);
  const convertIDsRef = useRef(null);
  const previewRef = useRef(null);
  const layoutRef = useRef({ boxes: new Map() });
  const metricsRef = useRef({ items: [], heights: {}, boardWidth: 0 });

  // Configure sensors for drag detection with activation constraints
  const sensors = useSensors(
    useSensor(ModulePointerSensor, {
      activationConstraint: {
        distance: 8,
      },
    })
  );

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

      setModules(modulesArray);
    }
  }, [config]);

  // A module that was just added opens in the center. Its position is saved
  // so a later layout leaves it where it was put, including after a drag.
  useEffect(() => {
    if (!modules.length) return;
    const keys = modules.map((module) => module.key);
    if (seenModuleKeysRef.current == null) {
      seenModuleKeysRef.current = new Set(keys);
      return;
    }
    const newcomers = modules.filter(
      (module) =>
        !seenModuleKeysRef.current.has(module.key) && !hasAnchor(module)
    );
    if (!newcomers.length || !boardWidth || dragKeyRef.current != null) {
      if (!newcomers.length) seenModuleKeysRef.current = new Set(keys);
      return;
    }
    const boardTop = boardRef.current?.getBoundingClientRect().top ?? 0;
    const next = modules.map((module) => {
      const index = newcomers.findIndex((item) => item.key === module.key);
      if (index < 0) return module;
      const box = centerSlot(module, heights, boardWidth, boardTop, index);
      return { ...module, x: box.x, y: box.y };
    });
    seenModuleKeysRef.current = new Set(keys);
    setModules(next);
    saveConfig({ modules: next });
  }, [modules, boardWidth, heights, saveConfig]);

  // A download card opened by a transfer closes when the queue is empty. One
  // the user added stays open. The converter opens only while a conversion
  // is running, and stays closed for a queue.
  useEffect(() => {
    if (!deviceOnline) return undefined;
    let cancelled = false;
    const tick = async () => {
      let downloadAction = "keep";
      let convertAction = "keep";
      try {
        const downloads = await fetchTorrents();
        if (cancelled) return;
        if (downloads.configured) {
          downloadAction = queueAction(
            (downloads.items || []).map((item) => item.hash),
            downloadIDsRef
          );
        }
      } catch (err) {
        console.warn("🧲 Could not watch downloads:", err?.message || err);
      }
      try {
        const videos = await fetchVideos();
        if (cancelled) return;
        convertAction = conversionAction(
          (videos.items || [])
            .filter((item) => item.status === "converting" || item.status === "paused")
            .map((item) => item.path),
          convertIDsRef
        );
      } catch (err) {
        console.warn("🎬 Could not watch conversions:", err?.message || err);
      }
      if (cancelled || (downloadAction === "keep" && convertAction === "keep")) return;
      setModules((current) => {
        const next = applyQueue(
          applyQueue(current, "torrentDownloads", SECTIONS.downloads.title, downloadAction, true),
          "videoConversions",
          SECTIONS.conversions.title,
          convertAction
        );
        if (next === current) return current;
        saveConfig({ modules: next });
        return next;
      });
    };
    tick();
    const timer = setInterval(tick, 2000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [deviceOnline, saveConfig]);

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
      previewResize(key, size) {
        setResizePreview((prev) => {
          if (!size) return null;
          if (
            prev &&
            prev.key === key &&
            prev.width === size.width &&
            prev.height === size.height
          ) {
            return prev;
          }
          if (prev && prev.key === key) {
            return { ...prev, width: size.width, height: size.height };
          }
          const box = layoutRef.current.boxes.get(key) || { x: 0, y: 0 };
          return {
            key,
            x: box.x,
            y: box.y,
            width: size.width,
            height: size.height,
          };
        });
      },
    }),
    []
  );

  const clearDrag = () => {
    dragKeyRef.current = null;
    dropSlotRef.current = null;
    setDragKey(null);
    setDropSlot(null);
    setDragSize(null);
  };

  const handleDragStart = (event) => {
    if (layoutRef.current.stacked) return;
    const key = moduleItems.find(
      (module) => `module-${module.key}` === String(event.active?.id)
    )?.key;
    if (key == null) return;
    const current = layoutRef.current.boxes.get(key) || null;
    dragKeyRef.current = key;
    dropSlotRef.current = current;
    setDragKey(key);
    setDropSlot(current);
    const initial = event.active?.rect?.current?.initial;
    if (initial) setDragSize({ width: initial.width, height: initial.height });
  };

  const handleDragMove = (event) => {
    const key = dragKeyRef.current;
    const boardNode = boardRef.current;
    if (key == null || !boardNode) return;
    const rect =
      event.active?.rect?.current?.translated ||
      event.active?.rect?.current?.initial;
    if (!rect) return;
    const { items, heights: packedHeights, boardWidth: width } = metricsRef.current;
    const active = items.find((item) => item.key === key);
    if (!active) return;
    const origin = boardNode.getBoundingClientRect();
    const { w, h } = slotSize(active, packedHeights, width);
    const slot = clampSlot(
      rect.left - origin.left,
      rect.top - origin.top,
      w,
      h,
      width
    );
    const prev = dropSlotRef.current;
    if (
      prev &&
      prev.x === slot.x &&
      prev.y === slot.y &&
      prev.w === slot.w &&
      prev.h === slot.h
    ) {
      return;
    }
    dropSlotRef.current = slot;
    setDropSlot(slot);
  };

  const handleDragEnd = () => {
    const key = dragKeyRef.current;
    const slot = dropSlotRef.current;
    const items = metricsRef.current.items;
    clearDrag();
    if (key == null || !slot) return;
    const active = items.find((item) => item.key === key);
    if (!active) return;
    if (active.x === slot.x && active.y === slot.y) return;
    const next = items.map((item) =>
      item.key === key ? { ...item, x: slot.x, y: slot.y } : item
    );
    setModules(next);
    saveConfig({ modules: next });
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
      {
        type: "downloadOptions",
        name: hit.name || "Download",
        key: maxKey + 1,
        url: hit.url,
        torrentName: hit.name || "",
      },
    ];
    setModules(next);
    saveConfig({ modules: next });
  };

  const openVideoCatalog = (videoDir) => {
    const existing = modules.find((module) => module.type === "videoCatalog");
    if (existing) {
      setFrontKey(existing.key);
      boardRef.current
        ?.querySelector(`[data-module-key="${existing.key}"]`)
        ?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      return;
    }
    const maxKey = modules.reduce(
      (max, module) => Math.max(max, typeof module.key === "number" ? module.key : -1),
      -1
    );
    const next = [
      ...modules,
      {
        type: "videoCatalog",
        name: SECTIONS.catalog.title,
        videoDir: videoDir || "/Videos",
        key: maxKey + 1,
      },
    ];
    setModules(next);
    saveConfig({ modules: next });
  };

  const openVideoPlayer = (_file, videoDir) => {
    if (modules.some((module) => module.type === "moviePlayer")) return;
    const maxKey = modules.reduce(
      (max, module) => Math.max(max, typeof module.key === "number" ? module.key : -1),
      -1
    );
    const next = [
      ...modules,
      {
        type: "moviePlayer",
        name: "Video Player",
        videoDir: videoDir || "/Videos",
        key: maxKey + 1,
      },
    ];
    setModules(next);
    saveConfig({ modules: next });
  };

  const updateModule = (moduleKey, moduleState) => {
    // Update local state immediately
    const updatedModules = modules.map((module) => {
      if (module.key === moduleKey) {
        return { ...module, ...moduleState };
      }
      return module;
    });

    setModules(updatedModules);

    saveConfig({ modules: updatedModules });
  };

  const deleteModule = (moduleKey) => {
    console.log("🗑️ Modules.deleteModule called with moduleKey:", moduleKey);
    console.log("🗑️ Current modules:", modules);
    const updatedModules = modules.filter((module) => module.key !== moduleKey);
    console.log("🗑️ Updated modules after filter:", updatedModules);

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
    const onResize = () => setViewportHeight(window.innerHeight);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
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
            dragKeyRef.current != null &&
            String(key) === String(dragKeyRef.current)
          ) {
            return;
          }
          const height = Math.round(entry.target.offsetHeight);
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

  const layout = useMemo(
    () =>
      layoutModules(
        moduleItems,
        heights,
        boardWidth,
        resizePreview,
        boardRef.current?.getBoundingClientRect().top
      ),
    [moduleItems, heights, boardWidth, resizePreview, viewportHeight]
  );
  layoutRef.current = layout;

  const renderModule = (module) => {
    let child = null;
    if (module.type === "musicPlayer") {
      child = (
        <MusicPlayerModule
          config={module}
          globalConfig={config}
          onUpdate={updateModule}
          onDelete={deleteModule}
          deviceOnline={deviceOnline}
          saveConfigToDevice={saveConfigToDevice}
          controlWs={controlWs}
          onMusicPlaybackChange={onMusicPlaybackChange}
        />
      );
    } else if (module.type === "moviePlayer") {
      child = (
        <MoviePlayerModule
          config={module}
          onUpdate={updateModule}
          onDelete={deleteModule}
          onOpenCatalog={() => openVideoCatalog(module.videoDir || module.movieDir)}
          deviceOnline={deviceOnline}
          onVideoPlaybackChange={onVideoPlaybackChange}
        />
      );
    } else if (module.type === "videoCatalog") {
      child = (
        <VideoCatalogModule
          config={module}
          onUpdate={updateModule}
          onDelete={deleteModule}
          onPlay={openVideoPlayer}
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
      <SortableModule
        key={`${module.type}-${module.key}`}
        module={module}
        box={box}
        hidden={module.key === dragKey}
        front={module.key === frontKey || module.key === dragKey}
        onSelect={setFrontKey}
      >
        {child}
      </SortableModule>
    );
  };

  const moduleIds = moduleItems.map((module) => `module-${module.key}`);
  const dropBox = dragKey != null ? dropSlot : null;
  const boardHeight = Math.max(
    layout.height,
    dropBox ? dropBox.y + dropBox.h : 0
  );

  return (
    <ModuleLayoutContext.Provider value={layoutApi}>
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragStart={handleDragStart}
        onDragMove={handleDragMove}
        onDragEnd={handleDragEnd}
        onDragCancel={clearDrag}
      >
        <div
          style={{
            width: "100%",
            marginTop: 16,
            boxSizing: "border-box",
            paddingLeft: MODULE_GUTTER,
            paddingRight: MODULE_GUTTER,
          }}
        >
          <SortableContext items={moduleIds} strategy={() => null}>
            <div
              ref={boardRef}
              style={{
                position: "relative",
                width: "100%",
                height: boardHeight,
                minHeight: "100px",
              }}
            >
              {dropBox ? (
                <div
                  style={{
                    position: "absolute",
                    left: dropBox.x + MODULE_GUTTER,
                    top: dropBox.y + MODULE_GUTTER,
                    width: Math.max(0, dropBox.w - MODULE_GUTTER * 2),
                    height: Math.max(0, dropBox.h - MODULE_GUTTER * 2),
                    border: "1px dashed rgba(71, 255, 240, 0.75)",
                    borderRadius: 5,
                    background: "rgba(71, 255, 240, 0.06)",
                    pointerEvents: "none",
                    zIndex: 2,
                  }}
                />
              ) : null}
              {moduleItems.map((module) => renderModule(module))}
            </div>
          </SortableContext>
          <DragOverlay dropAnimation={null}>
            {dragKey != null && dragSize ? (
              <div
                style={{
                  width: dragSize.width,
                  height: dragSize.height,
                  border: "1px solid rgba(71, 255, 240, 0.9)",
                  borderRadius: 5,
                  background: "rgba(18, 18, 18, 0.55)",
                  boxSizing: "border-box",
                }}
              />
            ) : null}
          </DragOverlay>
        </div>
      </DndContext>
    </ModuleLayoutContext.Provider>
  );
}
