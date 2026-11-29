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
  SearchButton,
  SystemButton,
} from "./DashboardViews";
import { hasDashboardModule } from "./placeModule";
import { ToolbarViewContext } from "./toolbarView";

// Storage keys for persisting button configuration
const STORAGE_KEY = "settingsButtonOrder.v1";
const ENABLED_KEY = "settingsButtonEnabled.v1";

// Button IDs that cannot be removed from the bar
const NON_REMOVABLE_IDS = new Set(["deviceSettings"]);

// Default button order priority for initial setup
const DEFAULT_ORDER_PRIORITY = [
  "deviceSettings",
  "search",
  "library",
  "music",
  "downloads",
  "conversions",
  "system",
  "files",
  "logs",
];

/**
 * Compute default button order based on priority list
 * @param {string[]} ids - Available button IDs
 * @returns {string[]} Ordered button IDs
 */
function computeDefaultOrder(ids) {
  const remaining = new Set(ids);
  const out = [];
  for (const id of DEFAULT_ORDER_PRIORITY) {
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

/**
 * Ensure non-removable buttons are in preferred positions
 * @param {string[]} list - Current button list
 * @returns {string[]} List with non-removables positioned correctly
 */
function ensureNonRemovablesInPreferredPositions(list) {
  let next = Array.isArray(list) ? [...list] : [];

  if (!next.includes("deviceSettings")) {
    next = ["deviceSettings", ...next];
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
  const {
    attributes,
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
      {...attributes}
      {...listeners}
      sx={{
        // Allow vertical scrolling while still supporting long-press drag
        touchAction: "pan-y",
        cursor: "grab",
        "@media (max-width: 599.95px)": {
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
  controlStatus = "disconnected",
  saveConfig,
  saveConfigToDevice,
  onRefreshConfig,
  onSystemInfoWatch,
  logsText = "",
  logsError = "",
  onRequestLogs = null,
  controlConnected = false,
  deviceInfoOverride = null,
  controlWs = null,
  onMusicPlaybackChange = null,
  musicPlayback = null,
}) {
  // Track previous visible IDs to detect newly available buttons
  const prevVisibleIdsRef = useRef(new Set());
  /**
   * Build list of available buttons based on device capabilities
   * Some buttons (camera) only appear if the device has that module.
   *
   * When the control socket is down (deviceOnline=false), buttons that talk
   * to the device are disabled until it reconnects.
   */
  const offlineTitle =
    controlStatus === "reconnecting" || controlStatus === "connecting"
      ? "Reconnecting…"
      : "Control socket disconnected";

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
          deviceInfoOverride={deviceInfoOverride}
        />
      ),
    });

    if (!hasDashboardModule(config, "torrents")) {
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
    }

    if (!hasDashboardModule(config, "videoCatalog")) {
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
    }

    if (!hasDashboardModule(config, "musicPlayer")) {
      items.push({
        id: "music",
        render: () => (
          <MusicButton
            config={config}
            deviceOnline={deviceOnline}
            offlineTitle={offlineTitle}
            saveConfig={saveConfig}
            saveConfigToDevice={saveConfigToDevice}
            controlWs={controlWs}
            onMusicPlaybackChange={onMusicPlaybackChange}
            playback={musicPlayback}
          />
        ),
      });
    }

    if (!hasDashboardModule(config, "torrentDownloads")) {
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
    }

    if (!hasDashboardModule(config, "videoConversions")) {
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
    }

    if (!hasDashboardModule(config, "systemInfo", "system")) {
      items.push({
        id: "system",
        render: () => (
          <SystemButton
            config={config}
            deviceOnline={deviceOnline}
            offlineTitle={offlineTitle}
            saveConfig={saveConfig}
            saveConfigToDevice={saveConfigToDevice}
            deviceInfo={deviceInfoOverride}
            onSystemInfoWatch={onSystemInfoWatch}
          />
        ),
      });
    }

    const logsOnDashboard = (config?.modules || []).some(
      (mod) => mod.type === "logs"
    );
    if (!logsOnDashboard) {
    items.push({
      id: "logs",
      render: () => (
        <LogsButton
          config={config}
          deviceOnline={logsCapable}
          offlineTitle={offlineTitle}
          saveConfig={saveConfig}
          saveConfigToDevice={saveConfigToDevice}
          controlConnected={controlConnected}
          logsText={logsText}
          logsError={logsError}
          onRequestLogs={onRequestLogs}
        />
      ),
    });
    }

    items.push({
      id: "files",
      render: () => (
        <FileBrowserButton
          config={config}
          deviceInfo={deviceInfoOverride}
          deviceOnline={deviceOnline}
          offlineTitle={offlineTitle}
          controlWs={controlWs}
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
    logsText,
    logsError,
    onRequestLogs,
    controlConnected,
    offlineTitle,
    deviceInfoOverride,
    controlWs,
    onMusicPlaybackChange,
    musicPlayback,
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
  const [order, setOrder] = useState(() => {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      return Array.isArray(parsed) ? parsed : computeDefaultOrder(visibleIds);
    } catch {
      return computeDefaultOrder(visibleIds);
    }
  });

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
  }, [enabledIds, visibleIds]);

  /**
   * Persist button order to localStorage
   */
  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(order));
    } catch {
      // ignore
    }
  }, [order]);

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
  const orderedButtons = useMemo(() => {
    const map = new Map(availableButtons.map((b) => [b.id, b]));
    return order.map((id) => map.get(id)).filter(Boolean);
  }, [availableButtons, order]);

  const barRef = useRef(null);
  const isMobile = useMediaQuery("(max-width: 599.95px)", { noSsr: true });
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
    if (!isMobile) setActiveView(null);
  }, [isMobile]);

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
      sx={{
        position: "sticky",
        top: "var(--app-header-height, 52px)",
        zIndex: 1000,
        backgroundColor: "background.paper",
        borderRadius: 0,
        borderBottom: "1px solid rgba(71, 255, 240, 0.14)",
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
