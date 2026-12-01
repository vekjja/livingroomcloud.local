// Visual source of truth for dashboard cards.
// Size, connection chrome, and playback outline live here so every module
// reads the same numbers instead of copying them into each component.

export const MODULE_SIZES = {
  small: { width: 180, height: 180 },
  medium: { width: 240, height: 240 },
  large: { width: 320, height: 320 },
};

export const MODULE_SIZE_OPTIONS = [
  { value: "small", label: "Small" },
  { value: "medium", label: "Medium" },
  { value: "large", label: "Large" },
  { value: "custom", label: "Custom" },
];

export const CONNECTION_CHROME = {
  connected: { label: "Connected" },
  connecting: { label: "Connecting…" },
  reconnecting: { label: "Reconnecting…" },
  offline: { label: "Offline" },
  error: { label: "Connection unavailable" },
  auth: { label: "Sign in required" },
  disconnected: { label: "Disconnected" },
};

export const MODULE_GUTTER = 10;

// One scrollbar for every module. Hidden until the scroller is hovered,
// then a thin cyan thumb, matching the music player track list.
export const moduleScrollbarSx = {
  scrollbarWidth: "thin",
  scrollbarColor: "transparent transparent",
  "&::-webkit-scrollbar, & *::-webkit-scrollbar": {
    width: 8,
    height: 8,
    background: "transparent",
  },
  "&::-webkit-scrollbar-track, & *::-webkit-scrollbar-track": {
    background: "transparent",
  },
  "&::-webkit-scrollbar-thumb, & *::-webkit-scrollbar-thumb": {
    background: "transparent",
    borderRadius: 8,
  },
  "&:hover, & *:hover": {
    scrollbarColor: "rgba(71, 255, 240, 0.45) transparent",
  },
  "&:hover::-webkit-scrollbar-thumb, & *:hover::-webkit-scrollbar-thumb": {
    backgroundColor: "rgba(71, 255, 240, 0.45)",
  },
};

// Card border-box width. Wide cards fill the board. A custom size is the
// pixels from the resize handle and is not stretched to a column.
export function moduleCardWidth(module) {
  if (!module || module.wide) return null;
  const width = Number(module.width);
  if (module.size === "custom" && width > 0) return Math.round(width);
  if (module.size && MODULE_SIZES[module.size]) return MODULE_SIZES[module.size].width;
  if (module.type === "musicPlayer") return 440;
  if (module.type === "moviePlayer" || module.type === "videoLibrary") return 520;
  if (module.type === "systemInfo") return module.info === "system" ? 560 : 360;
  if (module.type === "logs") return 720;
  if (module.type === "videoConversions") return 440;
  if (module.type === "torrents" || module.type === "torrentDownloads" || module.type === "downloadOptions") return 480;
  return 320;
}

// Outer slot, including the card's horizontal margin, capped to the board.
export function moduleSlotWidth(module, boardWidth) {
  const board = Math.max(0, Math.round(boardWidth || 0));
  if (!board) return 0;
  if (module?.wide) return board;
  const card = moduleCardWidth(module);
  return Math.min(board, card + MODULE_GUTTER * 2);
}

// Card height that fits in the dashboard under the sticky header and toolbar.
// Used as the starting size for a music player until the user resizes it.
export function viewableCardHeight() {
  if (typeof window === "undefined") return 460;
  let chromeBottom = 0;
  const headerPx = parseFloat(
    getComputedStyle(document.documentElement).getPropertyValue(
      "--app-header-height"
    )
  );
  if (Number.isFinite(headerPx)) chromeBottom = headerPx;
  document.querySelectorAll(".MuiPaper-root").forEach((el) => {
    if (getComputedStyle(el).position !== "sticky") return;
    const bottom = el.getBoundingClientRect().bottom;
    if (bottom > chromeBottom) chromeBottom = bottom;
  });
  // Board gap above the cards, plus the card's own top and bottom margin.
  const outside = chromeBottom + 16 + MODULE_GUTTER * 2;
  return Math.max(160, Math.round(window.innerHeight - outside));
}

export function connectionLabel(status) {
  return (
    CONNECTION_CHROME[status]?.label || CONNECTION_CHROME.disconnected.label
  );
}

function fixedFrame(width, height) {
  return {
    width,
    maxWidth: `calc(100% - ${MODULE_GUTTER * 2}px)`,
    minWidth: 0,
    height,
    minHeight: height,
    maxHeight: height,
  };
}

function fluidFrame() {
  return {
    width: "calc(100% - 20px)",
    maxWidth: "calc(100% - 20px)",
    minWidth: 0,
    minHeight: "auto",
  };
}

/**
 * Frame for a module record from config.modules.
 * Custom width/height win, then a named size, then the type layout, then medium.
 */
export function frameSxForModule(moduleConfig) {
  if (!moduleConfig) return fluidFrame();
  const savedWidth =
    moduleConfig.size === "custom" && Number(moduleConfig.width) > 0
      ? Math.round(Number(moduleConfig.width))
      : null;
  const savedHeight =
    moduleConfig.size === "custom" && Number(moduleConfig.height) > 0
      ? Math.round(Number(moduleConfig.height))
      : null;
  // A top or bottom drag saves height only, and a side drag saves width only.
  // Build the card's normal frame, then apply just the axes the user set.
  if (!moduleConfig.maximized && moduleConfig.size === "custom" && (savedWidth || savedHeight)) {
    const frame = frameSxForModule({
      ...moduleConfig,
      size: undefined,
      width: undefined,
      height: undefined,
    });
    return {
      ...frame,
      ...(savedWidth && !moduleConfig.wide
        ? { width: savedWidth, minWidth: savedWidth, maxWidth: savedWidth }
        : null),
      ...(savedHeight
        ? { height: savedHeight, minHeight: savedHeight, maxHeight: savedHeight }
        : null),
    };
  }
  if (moduleConfig.maximized) {
    return {
      width: "100%",
      maxWidth: "100%",
      minWidth: 0,
      height: "100%",
      minHeight: 0,
      maxHeight: "100%",
      margin: 0,
    };
  }

  const customHeight =
    moduleConfig.size === "custom" && Number(moduleConfig.height) > 0
      ? Number(moduleConfig.height)
      : null;

  if (moduleConfig.type === "musicPlayer" && !customHeight) {
    const height = viewableCardHeight();
    if (moduleConfig.wide) {
      return {
        ...fluidFrame(),
        height,
        minHeight: height,
        maxHeight: height,
      };
    }
    return fixedFrame(moduleCardWidth(moduleConfig) || 440, height);
  }

  if (moduleConfig.type === "videoConversions" && !customHeight) {
    const height = viewableCardHeight();
    if (moduleConfig.wide) {
      return {
        ...fluidFrame(),
        height,
        minHeight: height,
        maxHeight: height,
      };
    }
    return fixedFrame(moduleCardWidth(moduleConfig) || 440, height);
  }

  if (moduleConfig.type === "videoLibrary" && !customHeight) {
    const height = viewableCardHeight();
    if (moduleConfig.wide) {
      return {
        ...fluidFrame(),
        height,
        minHeight: height,
        maxHeight: height,
      };
    }
    return fixedFrame(moduleCardWidth(moduleConfig) || 520, height);
  }

  if (moduleConfig.type === "downloadOptions" && !customHeight) {
    const height = 560;
    if (moduleConfig.wide) {
      return {
        ...fluidFrame(),
        height,
        minHeight: height,
        maxHeight: height,
      };
    }
    return fixedFrame(moduleCardWidth(moduleConfig) || 480, height);
  }

  if (moduleConfig.type === "moviePlayer" && !customHeight) {
    const height = 480;
    if (moduleConfig.wide) {
      return {
        ...fluidFrame(),
        height,
        minHeight: height,
        maxHeight: height,
      };
    }
    return fixedFrame(moduleCardWidth(moduleConfig) || 520, height);
  }

  if (moduleConfig.wide) {
    return {
      ...fluidFrame(),
      ...(customHeight
        ? {
            height: customHeight,
            minHeight: customHeight,
            maxHeight: customHeight,
          }
        : null),
    };
  }

  if (moduleConfig.size === "custom") {
    const width = moduleCardWidth(moduleConfig) || MODULE_SIZES.medium.width;
    const height = customHeight || MODULE_SIZES.medium.height;
    return fixedFrame(width, height);
  }

  if (moduleConfig.size && MODULE_SIZES[moduleConfig.size]) {
    const preset = MODULE_SIZES[moduleConfig.size];
    return fixedFrame(preset.width, preset.height);
  }

  if (moduleConfig.type === "logs") {
    const height = 480;
    if (moduleConfig.wide) {
      return {
        ...fluidFrame(),
        height,
        minHeight: height,
        maxHeight: height,
      };
    }
    return fixedFrame(moduleCardWidth(moduleConfig) || 720, height);
  }

  return fluidFrame();
}

// resizedModule is the saved card after an edge drag. The top and bottom
// edges change height, the side edges change width, and a corner changes
// both. x and y move when the drag starts from the top or left edge.
export function resizedModule({ width, height, x, y, edge }) {
  const horizontal = !edge || (edge !== "n" && edge !== "s");
  const vertical = !edge || (edge !== "e" && edge !== "w");
  const next = { size: "custom" };
  if (horizontal && Number(width) > 0) next.width = Math.round(width);
  if (vertical && Number(height) > 0) next.height = Math.round(height);
  if (
    horizontal &&
    (edge === "w" || edge === "nw" || edge === "sw") &&
    Number.isFinite(x)
  ) {
    next.x = Math.round(x);
  }
  if (
    vertical &&
    (edge === "n" || edge === "nw" || edge === "ne") &&
    Number.isFinite(y)
  ) {
    next.y = Math.round(y);
  }
  return next;
}

/**
 * Border and background for a card. Returns null when nothing should override
 * the default: cyan primary outline and secondary.light fill.
 *
 * - online === false: red outline, ahead of play and pause
 * - playback: activity outline only, fill stays the default
 * - connectionStatus: socket cards. Connected is the default look; anything
 *   else is the dim secondary outline and darker fill
 * - active: on/off. Passed only when the caller sets it
 */
export function chromeForModule({
  connectionStatus,
  online,
  active,
  playback,
} = {}) {
  if (online === false) {
    return { borderColor: "error.main" };
  }
  if (playback === "paused") {
    return { borderColor: "activity.paused" };
  }
  if (playback === "playing") {
    return { borderColor: "activity.main" };
  }
  if (connectionStatus) {
    const connected = connectionStatus === "connected";
    return {
      borderColor: connected ? "primary.main" : "secondary.main",
      backgroundColor: connected ? "secondary.light" : "secondary.dark",
    };
  }
  if (active === true || active === false) {
    return {
      borderColor: active ? "primary.main" : "secondary.main",
      backgroundColor: active ? "secondary.light" : "secondary.dark",
    };
  }
  return null;
}
