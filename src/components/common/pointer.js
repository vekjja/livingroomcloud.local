// Moving and resizing with the pointer, for the windows and the mini player.

import React from "react";

/** How far the pointer has to go before a press is a move. */
export const MOVE_THRESHOLD = 4;

/** followPointer calls onMove until the pointer is let go, wherever it goes. */
export function followPointer(onMove, onEnd) {
  const stop = (event) => {
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", stop);
    window.removeEventListener("pointercancel", stop);
    onEnd(event);
  };
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", stop);
  window.addEventListener("pointercancel", stop);
}

/** swallowClick keeps letting go of what was moved from being a click on what is under it. */
export function swallowClick() {
  const swallow = (event) => {
    event.preventDefault();
    event.stopPropagation();
  };
  const events = ["click", "dblclick"];
  events.forEach((name) => window.addEventListener(name, swallow, true));
  setTimeout(() => events.forEach((name) => window.removeEventListener(name, swallow, true)), 400);
}

/**
 * EdgeHandles are the strips along the edges and the corners that resize what
 * they lie on. onGrab is told which was pressed: "n", "se" and so on.
 */
export function EdgeHandles({ edge = 6, corner = 14, onGrab }) {
  const along = { ns: { left: corner, right: corner, height: edge, cursor: "ns-resize" }, ew: { top: corner, bottom: corner, width: edge, cursor: "ew-resize" } };
  const at = (cursor) => ({ width: corner, height: corner, cursor });
  return [
    ["n", { top: 0, ...along.ns }],
    ["s", { bottom: 0, ...along.ns }],
    ["w", { left: 0, ...along.ew }],
    ["e", { right: 0, ...along.ew }],
    ["nw", { top: 0, left: 0, ...at("nwse-resize") }],
    ["ne", { top: 0, right: 0, ...at("nesw-resize") }],
    ["sw", { bottom: 0, left: 0, ...at("nesw-resize") }],
    ["se", { bottom: 0, right: 0, ...at("nwse-resize") }],
  ].map(([name, style]) => (
    <div key={name} data-edge={name} onPointerDown={(event) => onGrab(name, event)} style={{ position: "absolute", zIndex: name.length === 1 ? 6 : 7, touchAction: "none", ...style }} />
  ));
}
