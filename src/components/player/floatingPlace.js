// Where the player's card is, and how big. It is kept in this browser.

import { safeGetItem, safeSetItem } from "../../utils/storage";

const KEY = "livingroom.miniPlayer";

// The names, the bar and the buttons always fit.
const MIN = { w: 340, h: 132 };
// How far it stays from the edges of the page.
const EDGE = 8;

// How big each opens until it is resized: music and the TV with their
// picture, and a film with room for it at the shape of a screen.
const USUAL = { music: { w: 380, h: 420 }, tv: { w: 420, h: 380 }, video: { w: 560, h: 452 } };

// In the corner at the bottom right.
const START = { x: 20, y: 20, right: true, bottom: true };

const number = (value) => Number.isFinite(value);
const between = (value, low, high) => Math.round(Math.max(low, Math.min(high, value)));

/** readPlace is { at, sizes }: one place for all of them, as one shows at a time, and a size for each. */
export function readPlace() {
  try {
    const { at, sizes } = JSON.parse(safeGetItem(KEY) || "{}");
    return { at: number(at?.x) && number(at?.y) ? at : START, sizes: sizes && typeof sizes === "object" ? sizes : {} };
  } catch {
    return { at: START, sizes: {} };
  }
}

export const savePlace = (place) => safeSetItem(KEY, JSON.stringify(place));

/** keepInView holds a box inside the page. */
export function keepInView(box, view) {
  const w = between(box.w, MIN.w, Math.max(MIN.w, view.w - EDGE * 2));
  const h = between(box.h, MIN.h, Math.max(MIN.h, view.h - EDGE * 2));
  return { x: between(box.x, EDGE, Math.max(EDGE, view.w - w - EDGE)), y: between(box.y, EDGE, Math.max(EDGE, view.h - h - EDGE)), w, h };
}

/** boxOf is where the player of one kind is drawn: { x, y, w, h }. */
export function boxOf({ at, sizes }, kind, view) {
  const size = number(sizes[kind]?.w) && number(sizes[kind]?.h) ? sizes[kind] : USUAL[kind];
  const { w, h } = keepInView({ x: 0, y: 0, ...size }, view);
  return keepInView({ x: at.right ? view.w - at.x - w : at.x, y: at.bottom ? view.h - at.y - h : at.y, w, h }, view);
}

/** belowFor is where messages start to be clear of the box, when it is in their corner, and 0 when it is not. */
export function belowFor(box, view) {
  const there = box.x + box.w > view.w - 420 && box.y < 200;
  const below = box.y + box.h + 10;
  // A player that is as tall as the page leaves them nowhere to go.
  return there && below < view.h - 160 ? below : 0;
}

/**
 * placeOf is what to remember of a box. It is counted from the edges it is
 * nearest to, so it stays in its corner when the page gets another size, or a
 * player of another size takes its place.
 */
export function placeOf(box, view) {
  const right = box.x + box.w / 2 > view.w / 2;
  const bottom = box.y + box.h / 2 > view.h / 2;
  return { right, bottom, x: right ? view.w - box.x - box.w : box.x, y: bottom ? view.h - box.y - box.h : box.y };
}

/**
 * grown is a box made as big as its kind opens, where it was made smaller
 * than that. It grows away from the corner it is in.
 */
export function grown(box, kind, view) {
  const w = Math.max(box.w, USUAL[kind].w);
  const h = Math.max(box.h, USUAL[kind].h);
  const { right, bottom } = placeOf(box, view);
  return keepInView({ x: right ? box.x + box.w - w : box.x, y: bottom ? box.y + box.h - h : box.y, w, h }, view);
}

/** pulled is a box with the edge or corner named by `edge` pulled by dx and dy. The opposite side stays. */
export function pulled({ x, y, w, h }, edge, dx, dy, view) {
  const right = x + w;
  const bottom = y + h;
  if (edge.includes("e")) w = between(w + dx, MIN.w, view.w - EDGE - x);
  if (edge.includes("w")) w = between(w - dx, MIN.w, right - EDGE);
  if (edge.includes("s")) h = between(h + dy, MIN.h, view.h - EDGE - y);
  if (edge.includes("n")) h = between(h - dy, MIN.h, bottom - EDGE);
  return { x: edge.includes("w") ? right - w : x, y: edge.includes("n") ? bottom - h : y, w, h };
}
