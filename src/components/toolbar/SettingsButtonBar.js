import React, { useCallback, useEffect, useMemo, useState, useRef } from "react";
import { Stack, Paper, Box, useMediaQuery } from "@mui/material";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  SortableContext,
  rectSortingStrategy,
  useSortable,
  arrayMove,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import DeviceSettingsButton from "../deviceSettings/DeviceSettingsButton";
import LogsButton from "./logs/LogsButton";
import FileBrowserButton from "./files/FileBrowserButton";
import {
  ConversionsButton,
  DownloadsButton,
  LibraryButton,
  MusicButton,
  PlayerButton,
  SearchButton,
  SystemButton,
} from "./DashboardViews";
import { CHROME, ToolbarViewContext, announceToolbarView, emptyChromeClick } from "./toolbarView";
import { useIsAdmin } from "../../utils/access";

// Buttons for what only an admin may use: finding and downloading
// torrents, the conversion queue, and the log. A viewer does not see them.
const ADMIN_BUTTONS = new Set(["search", "downloads", "conversions", "logs"]);

// Storage keys for persisting button configuration. A phone and a wide
// window each keep their own order. The keys are new with the two starting
// orders below, so every browser begins from them once.
const STORAGE_KEY = "settingsButtonOrder.v2";
const MOBILE_STORAGE_KEY = "settingsButtonOrder.mobile.v2";
const ENABLED_KEY = "settingsButtonEnabled.v1";

// Button IDs that cannot be removed from the bar
const NON_REMOVABLE_IDS = new Set(["deviceSettings"]);

// The order a new browser starts with. A wide window leads with what is
// watched and listened to.
const DEFAULT_ORDER_PRIORITY = [
  "player",
  "library",
  "music",
  "files",
  "search",
  "downloads",
  "conversions",
  "logs",
  "system",
  "deviceSettings",
];

// A phone shows six buttons to a row: the tools on the first row, the
// players on the second.
const MOBILE_ORDER_PRIORITY = [
  "files",
  "downloads",
  "conversions",
  "logs",
  "system",
  "deviceSettings",
  "player",
  "library",
  "music",
  "search",
];

/**
 * Compute default button order based on priority list
 * @param {string[]} ids - Available button IDs
 * @returns {string[]} Ordered button IDs
 */
function computeDefaultOrder(ids, priority = DEFAULT_ORDER_PRIORITY) {
  const remaining = new Set(ids);
  const out = [];
  for (const id of priority) {
    if (remaining.has(id)) {
      out.push(id);
      remaining.delete(id);
    }
  }
  // Append any other buttons in their existing/available order
  for (const id of ids) {
    if (remaining.has(id)) {
      out.push(id);
      remaining.delete(id);
    }
  }
  return out;
}

function readSavedOrder(key) {
  try {
    const raw = window.localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : null;
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * The order a window starts with: the one the user arranged, else the default
 * for its size.
 * @param {boolean} mobile - A phone-width window
 * @param {string[]} ids - Available button IDs
 * @returns {string[]} Ordered button IDs
 */
function loadOrder(mobile, ids) {
  const saved = readSavedOrder(mobile ? MOBILE_STORAGE_KEY : STORAGE_KEY);
  return saved || computeDefaultOrder(ids, mobile ? MOBILE_ORDER_PRIORITY : DEFAULT_ORDER_PRIORITY);
}

/**
 * Ensure non-removable buttons are in preferred positions
 * @param {string[]} list - Current button list
 * @returns {string[]} List with non-removables positioned correctly
 */
function ensureNonRemovablesInPreferredPositions(list) {
  let next = Array.isArray(list) ? [...list] : [];

  if (!next.includes("deviceSettings")) {
    next = [...next, "deviceSettings"];
  }

  return next;
}

/**
 * Sortable wrapper for button bar items
 * Provides drag-and-drop functionality
 * @param {Object} props - Component props
 * @param {string} props.id - Button ID
 * @param {React.ReactNode} props.children - Button component
 */
function SortableBarItem({ id, children }) {
  // The sortable attributes would make this wrapper a second, unnamed button
  // in the tab order ahead of the real one. Reordering is pointer-only, so
  // only the pointer listeners are used.
  const {
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.6 : 1,
  };

  return (
    <Box
      ref={setNodeRef}
      style={style}
      {...listeners}
      sx={{
        // Allow vertical scrolling while still supporting long-press drag
        touchAction: "pan-y",
        cursor: "grab",
        "@media (max-width: 599.95px)": {
          // The buttons wrap to two rows here, and the bar itself never
          // scrolls. Without this a drag to the other row is taken as a scroll.
          touchAction: "none",
          flex: "1 1 calc((100% - 40px) / 6)",
          width: "auto",
          minWidth: 0,
          maxWidth: "100%",
        },
      }}
    >
      {children}
    </Box>
  );
}

/**
 * Settings button bar component with drag-and-drop reordering
 * Features:
 * - Drag-and-drop button reordering
 * - Persistent storage of button order
 * - Conditional button rendering based on device capabilities
 *
 * @param {Object} props - Component props
 * @param {Object} props.config - Global configuration object
 * @param {boolean} props.deviceOnline - Device connectivity status
 * @param {Function} props.saveConfig - Function to update local config
 * @param {Function} props.saveConfigToDevice - Function to save config to device
 */
export default function SettingsButtonBar({
  config,
  deviceOnline,
  serverStatus = "connecting",
  saveConfig,
  saveConfigToDevice,
  onRefreshConfig,
  onSystemInfoWatch,
  deviceInfo = null,
  musicPlayback = null,
  videoPlayback = null,
}) {
  // Track previous visible IDs to detect newly available buttons
  const prevVisibleIdsRef = useRef(new Set());
  /**
   * Build list of available buttons based on device capabilities
   * Some buttons (camera) only appear if the device has that module.
   *
   * While the server is not answering (deviceOnline=false), buttons that
   * need it are disabled until it is back.
   */
  const offlineTitle =
    serverStatus === "connecting"
      ? "Connecting…"
      : serverStatus === "offline"
      ? "This device is offline"
      : "Reconnecting…";

  const availableButtons = useMemo(() => {
    const items = [];
    const logsCapable = deviceOnline;

    items.push({
      id: "deviceSettings",
      render: () => (
        <DeviceSettingsButton
          config={config}
          deviceOnline={deviceOnline}
          offlineTitle={offlineTitle}
          saveConfigToDevice={saveConfigToDevice}
          onRefreshConfig={onRefreshConfig}
          onSystemInfoWatch={onSystemInfoWatch}
          deviceInfo={deviceInfo}
        />
      ),
    });

    items.push({
        id: "search",
        render: () => (
          <SearchButton
            config={config}
            deviceOnline={deviceOnline}
            offlineTitle={offlineTitle}
            saveConfig={saveConfig}
            saveConfigToDevice={saveConfigToDevice}
          />
        ),
      });

    items.push({
        id: "library",
        render: () => (
          <LibraryButton
            config={config}
            deviceOnline={deviceOnline}
            offlineTitle={offlineTitle}
            saveConfig={saveConfig}
            saveConfigToDevice={saveConfigToDevice}
          />
        ),
      });

    items.push({
      id: "player",
      render: () => (
        <PlayerButton
          config={config}
          deviceOnline={deviceOnline}
          offlineTitle={offlineTitle}
          playback={videoPlayback}
        />
      ),
    });

    items.push({
        id: "music",
        render: () => (
          <MusicButton
            config={config}
            deviceOnline={deviceOnline}
            offlineTitle={offlineTitle}
            saveConfig={saveConfig}
            saveConfigToDevice={saveConfigToDevice}
            playback={musicPlayback}
          />
        ),
      });

    items.push({
        id: "downloads",
        render: () => (
          <DownloadsButton
            config={config}
            deviceOnline={deviceOnline}
            offlineTitle={offlineTitle}
            saveConfig={saveConfig}
            saveConfigToDevice={saveConfigToDevice}
          />
        ),
      });

    items.push({
        id: "conversions",
        render: () => (
          <ConversionsButton
            config={config}
            deviceOnline={deviceOnline}
            offlineTitle={offlineTitle}
            saveConfig={saveConfig}
            saveConfigToDevice={saveConfigToDevice}
          />
        ),
      });

    items.push({
        id: "system",
        render: () => (
          <SystemButton
            config={config}
            deviceOnline={deviceOnline}
            offlineTitle={offlineTitle}
            saveConfig={saveConfig}
            saveConfigToDevice={saveConfigToDevice}
            deviceInfo={deviceInfo}
            onSystemInfoWatch={onSystemInfoWatch}
          />
        ),
      });

    items.push({
      id: "logs",
      render: () => (
        <LogsButton
          config={config}
          deviceOnline={logsCapable}
          offlineTitle={offlineTitle}
          saveConfig={saveConfig}
          saveConfigToDevice={saveConfigToDevice}
        />
      ),
    });

    items.push({
      id: "files",
      render: () => (
        <FileBrowserButton
          config={config}
          deviceInfo={deviceInfo}
          deviceOnline={deviceOnline}
          offlineTitle={offlineTitle}
        />
      ),
    });

    return items;
  }, [
    config,
    deviceOnline,
    saveConfig,
    saveConfigToDevice,
    onRefreshConfig,
    onSystemInfoWatch,
    offlineTitle,
    deviceInfo,
    musicPlayback,
    videoPlayback,
  ]);

  const visibleIds = useMemo(
    () => availableButtons.map((b) => b.id),
    [availableButtons]
  );

  /**
   * Load enabled button IDs from localStorage
   * Defaults to all visible buttons
   */
  const [enabledIds, setEnabledIds] = useState(() => {
    try {
      const raw = window.localStorage.getItem(ENABLED_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      return Array.isArray(parsed) ? parsed : visibleIds;
    } catch {
      return visibleIds;
    }
  });

  /**
   * Load button order from localStorage
   * Defaults to computed default order
   */
  const isMobile = useMediaQuery("(max-width: 599.95px)", { noSsr: true });
  const mode = isMobile ? "mobile" : "desktop";
  const [orders, setOrders] = useState(() => ({
    desktop: loadOrder(false, visibleIds),
    mobile: loadOrder(true, visibleIds),
  }));
  const order = orders[mode];
  const setOrder = useCallback(
    (update) =>
      setOrders((prev) => {
        const next = typeof update === "function" ? update(prev[mode]) : update;
        const same = next.length === prev[mode].length && next.every((id, index) => id === prev[mode][index]);
        return same ? prev : { ...prev, [mode]: next };
      }),
    [mode]
  );

  /**
   * Reconcile enabled buttons when available buttons change
   * (e.g., camera/bluetooth appears/disappears based on device capabilities)
   */
  useEffect(() => {
    setEnabledIds((prev) => {
      const prevList = Array.isArray(prev) ? prev : [];
      const prevVisibleIds = prevVisibleIdsRef.current;
      const currentVisibleIds = new Set(visibleIds);

      // Filter out buttons that are no longer available
      const next = prevList.filter((id) => currentVisibleIds.has(id));

      // Auto-enable newly available buttons (like camera when module is added)
      for (const id of visibleIds) {
        if (!prevVisibleIds.has(id) && !next.includes(id)) {
          // This is a newly available button, auto-enable it
          next.push(id);
        }
      }

      // Always ensure non-removable buttons are enabled
      for (const id of NON_REMOVABLE_IDS) {
        if (currentVisibleIds.has(id) && !next.includes(id)) {
          next.push(id);
        }
      }

      // Update the ref for next comparison
      prevVisibleIdsRef.current = currentVisibleIds;

      // First run: if nothing loaded, default to all available.
      if (next.length === 0) return visibleIds;
      return next;
    });
  }, [visibleIds]);

  /**
   * Keep button order in sync with enabled and available buttons
   */
  useEffect(() => {
    setOrder((prev) => {
      const prevList = Array.isArray(prev) ? prev : [];
      const enabledSet = new Set(
        enabledIds.filter((id) => visibleIds.includes(id))
      );
      const next = prevList.filter((id) => enabledSet.has(id));
      for (const id of enabledIds) {
        if (enabledSet.has(id) && !next.includes(id)) next.push(id);
      }
      // Ensure required ids are present without forcing them to the front.
      return ensureNonRemovablesInPreferredPositions(next);
    });
  }, [enabledIds, visibleIds, setOrder]);

  /**
   * Persist button order to localStorage
   */
  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(orders.desktop));
      window.localStorage.setItem(MOBILE_STORAGE_KEY, JSON.stringify(orders.mobile));
    } catch {
      // ignore
    }
  }, [orders]);

  /**
   * Persist enabled button list to localStorage
   */
  useEffect(() => {
    try {
      window.localStorage.setItem(ENABLED_KEY, JSON.stringify(enabledIds));
    } catch {
      // ignore
    }
  }, [enabledIds]);

  /**
   * Configure drag sensors
   * Long-press prevents accidental drags while allowing button clicks
   */
  const sensors = useSensors(
    useSensor(PointerSensor, {
      // 250ms delay prevents accidental drags, 6px tolerance allows small movements
      activationConstraint: { delay: 250, tolerance: 6 },
    })
  );

  /**
   * Get buttons in current order
   */
  const isAdmin = useIsAdmin();
  const orderedButtons = useMemo(() => {
    const map = new Map(availableButtons.map((b) => [b.id, b]));
    return order
      .map((id) => map.get(id))
      .filter((button) => button && (isAdmin || !ADMIN_BUTTONS.has(button.id)));
  }, [availableButtons, order, isAdmin]);

  const barRef = useRef(null);
  const [activeView, setActiveView] = useState(null);
  const toggleView = useCallback((id) => {
    setActiveView((current) => (current === id ? null : id));
  }, []);
  const openView = useCallback((id) => setActiveView(id), []);
  const closeView = useCallback((id) => {
    setActiveView((current) => (current === id ? null : current));
  }, []);
  const toolbarViews = useMemo(
    () => ({
      active: activeView,
      isMobile,
      toggle: toggleView,
      open: openView,
      close: closeView,
    }),
    [activeView, isMobile, toggleView, openView, closeView]
  );

  useEffect(() => {
    announceToolbarView(activeView);
  }, [activeView]);

  // A click on an empty part of the header, the toolbar, or the TV remote
  // closes the open view. A button there keeps its own job: the same one
  // closes its view and another one swaps it.
  useEffect(() => {
    if (!activeView) return undefined;
    const onClick = (event) => {
      if (emptyChromeClick(event.target)) setActiveView(null);
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, [activeView]);


  useEffect(() => {
    const el = barRef.current;
    if (!el) return undefined;
    const set = () => {
      const bottom = Math.round(el.getBoundingClientRect().bottom);
      document.documentElement.style.setProperty("--app-chrome-bottom", `${bottom}px`);
    };
    set();
    const ro = new ResizeObserver(set);
    ro.observe(el);
    window.addEventListener("resize", set);
    window.addEventListener("scroll", set, { passive: true });
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", set);
      window.removeEventListener("scroll", set);
    };
  }, []);

  /**
   * Phones get a five-across grid so every control stays on screen in two
   * short rows. Wider windows keep the centered row of round buttons.
   */
  return (
    <ToolbarViewContext.Provider value={toolbarViews}>
    <Paper
      ref={barRef}
      elevation={0}
      {...{ [CHROME]: "" }}
      sx={{
        position: "sticky",
        top: "var(--app-header-height, 52px)",
        flexShrink: 0,
        // On a wider screen the toolbar stays above an open view, so another
        // button can be pressed without closing it first. Dialogs are 1300.
        zIndex: { xs: 1000, sm: 1305 },
        backgroundColor: "background.paper",
        borderRadius: 0,
        p: 1,
        pl: "max(8px, env(safe-area-inset-left))",
        pr: "max(8px, env(safe-area-inset-right))",
      }}
    >
      <DndContext
        sensors={sensors}
        onDragEnd={({ active, over }) => {
          if (!over || active.id === over.id) return;

          setOrder((items) => {
            const oldIndex = items.indexOf(active.id);
            const newIndex = items.indexOf(over.id);
            if (oldIndex === -1 || newIndex === -1) return items;
            return arrayMove(items, oldIndex, newIndex);
          });
        }}
      >
        <Stack
          direction="row"
          spacing={0}
          justifyContent="center"
          alignItems="center"
          sx={{
            flexWrap: "wrap",
            gap: "6px",
            minHeight: 48,
            "@media (max-width: 599.95px)": {
              display: "flex",
              gap: "8px",
              minHeight: 46,
              justifyContent: "stretch",
            },
          }}
        >
          <SortableContext items={order} strategy={rectSortingStrategy}>
            {orderedButtons.map((btn) => (
              <SortableBarItem key={btn.id} id={btn.id}>
                {btn.render()}
              </SortableBarItem>
            ))}
          </SortableContext>

          <DragOverlay />
        </Stack>
      </DndContext>
    </Paper>
    </ToolbarViewContext.Provider>
  );
}
