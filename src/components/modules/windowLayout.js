// Where the windows are on the desktop, and what is remembered about them.
// The desktop is the space under the toolbar. It does not scroll: a window
// that hangs over its bottom edge is cut off there, as on a computer.

import { PLAYERS, appFor } from "../apps";
import { safeGetItem, safeSetItem } from "../../utils/storage";

// The gap around each window. A window's box is the window and this gap.
export const GAP = 10;
const MIN_WIDTH = 280;
const MIN_HEIGHT = 180;
// How much of a window always stays above the bottom edge: its title bar, so
// it can be grabbed and brought back.
const KEEP_IN_VIEW = 58;
// How far each new window opens from the middle, so that the ones under it
// can still be seen and grabbed.
const STEP = 36;

// The size each app's window opens at, until it is resized: wide enough for
// what the app shows, and no taller than the desktop. The System window has
// no height of its own. It is as tall as what it shows.
const SIZES = {
  moviePlayer: { width: 760, height: 520 },
  musicPlayer: { width: 760, height: 520 },
  library: { width: 900, height: 660 },
  files: { width: 820, height: 580 },
  torrents: { width: 560, height: 620 },
  torrentDownloads: { width: 500, height: 580 },
  videoConversions: { width: 500, height: 580 },
  logs: { width: 860, height: 540 },
  // Room for 80 columns and 24 rows, with some to spare.
  terminal: { width: 780, height: 520 },
  settings: { width: 760, height: 680 },
  systemInfo: { width: 560, about: 560 },
};

const placed = (module) => Number.isFinite(module.x) && Number.isFinite(module.y);

function boxSize(module, desk) {
  const usual = SIZES[module.type] || SIZES.videoConversions;
  const chosen = module.size === "custom" ? module : {};
  const width = Number(chosen.width) > 0 ? Number(chosen.width) : usual.width;
  let height = Number(chosen.height) > 0 ? Number(chosen.height) : 0;
  if (!height && usual.height) height = Math.min(usual.height, desk.height - GAP * 2 - 16);
  return {
    w: Math.min(desk.width, Math.round(width) + GAP * 2),
    // Zero is as tall as what it shows.
    h: height ? Math.min(desk.height, Math.round(height) + GAP * 2) : 0,
  };
}

// keepOnDesk holds a box inside the width of the desktop, not above its top,
// which is the toolbar's bottom edge, and with its title bar above the
// bottom. A box that starts one gap above the desktop puts the window itself
// right against the toolbar.
export function keepOnDesk(box, desk) {
  return {
    ...box,
    x: Math.min(Math.max(0, desk.width - box.w), Math.max(0, Math.round(box.x))),
    y: Math.min(Math.max(0, desk.height - KEEP_IN_VIEW), Math.max(-GAP, Math.round(box.y))),
  };
}

// centered is the place a window opens at: whole, in the middle, with a gap
// above it, and `steps` down and to the right.
function centered(module, desk, steps) {
  const { w, h } = boxSize(module, desk);
  const tall = h || Math.min(desk.height, SIZES[module.type].about + GAP * 2);
  const shift = steps * STEP;
  const y = Math.min((desk.height - tall) / 2 + shift, Math.max(0, desk.height - tall));
  return keepOnDesk({ x: (desk.width - w) / 2 + shift, y: Math.max(0, y), w, h }, desk);
}

/** openingPlace gives a new window its place among the ones that show. */
export function openingPlace(module, others, desk) {
  if (placed(module) || !desk.width) return module;
  const showing = others.filter((other) => !other.minimized && placed(other)).length;
  const { x, y } = centered(module, desk, (showing % 5) - 1);
  return { ...module, x, y };
}

/** windowBox is where a window that shows is drawn: { x, y, w, h }. */
export function windowBox(module, desk, full) {
  if (full || module.maximized) return { x: 0, y: 0, w: desk.width, h: desk.height };
  if (!placed(module)) return centered(module, desk, 0);
  return keepOnDesk({ x: module.x, y: module.y, ...boxSize(module, desk) }, desk);
}

/**
 * resizedBox is `box` with the edge or corner named by `edge` ("n", "se" and
 * so on) pulled by dx and dy. The opposite side stays where it is.
 */
export function resizedBox(box, edge, dx, dy, desk) {
  let { x, y, w, h } = box;
  const right = x + w;
  const bottom = y + h;
  if (/[ew]/.test(edge)) {
    w = edge.includes("e") ? Math.min(desk.width - x, w + dx) : Math.min(right, w - dx);
    w = Math.round(Math.max(MIN_WIDTH + GAP * 2, w));
    if (edge.includes("w")) x = Math.max(0, right - w);
  }
  if (/[ns]/.test(edge)) {
    h = edge.includes("s") ? h + dy : Math.min(bottom + GAP, h - dy);
    h = Math.round(Math.max(MIN_HEIGHT + GAP * 2, Math.min(desk.height, h)));
    if (edge.includes("n")) y = Math.max(-GAP, bottom - h);
  }
  return { x, y, w, h };
}

/**
 * savedSize is what to remember of a box that was resized. The top and bottom
 * edges set only the height, and the sides only the width.
 */
export function savedSize(box, edge) {
  const size = { size: "custom", x: box.x, y: box.y };
  if (/[ew]/.test(edge)) size.width = box.w - GAP * 2;
  if (/[ns]/.test(edge)) size.height = box.h - GAP * 2;
  return size;
}

// The windows that are open, and where a closed one was, are kept in this
// browser. They never go to the device.
const WINDOWS_KEY = "livingroom.browserModules";
const PLACES_KEY = "livingroom.moduleLayout";

function readJson(key) {
  try {
    const parsed = JSON.parse(safeGetItem(key) || "null");
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

// The videos and the music had a library each. Either one that was open is
// the library now.
const RENAMED = { videoLibrary: "library", musicLibrary: "library" };

// The one of `list` that shows, else the first.
const oneOf = (list) => list.find((module) => !module.minimized) || list[0];

/** loadWindows reads the windows that were open. A kind that is gone is left out, and there is one player and one library. */
export function loadWindows() {
  const saved = readJson(WINDOWS_KEY)?.modules;
  if (!Array.isArray(saved)) return [];
  const known = saved.map((module) => (RENAMED[module?.type] ? { ...module, type: RENAMED[module.type] } : module));
  const player = oneOf(known.filter((module) => PLAYERS[module?.type]));
  const library = oneOf(known.filter((module) => module?.type === "library"));
  return known
    .filter((module) => appFor(module?.type, module?.info) && (!PLAYERS[module.type] || module === player) && (module.type !== "library" || module === library))
    .map((module, index) => (typeof module.key === "number" ? module : { ...module, key: index }));
}

export function saveWindows(modules) {
  safeSetItem(WINDOWS_KEY, JSON.stringify({ modules }));
}

const placeKey = (module) => (PLAYERS[module.type] ? "player" : module.info ? `${module.type}:${module.info}` : module.type);

/** rememberPlace keeps where a window was, for when it is opened again. */
export function rememberPlace({ x, y, size, width, height, ...module }) {
  safeSetItem(
    PLACES_KEY,
    JSON.stringify({ ...readJson(PLACES_KEY), [placeKey(module)]: { x, y, size, width, height } })
  );
}

export function withRememberedPlace(module) {
  const { x, y, size, width, height } = readJson(PLACES_KEY)?.[placeKey(module)] || {};
  return { ...module, x, y, size, width, height };
}
