import { createContext } from "react";

// What a window asks of the desktop it is on.
//   phone      - an app fills the screen there and has no window buttons
//   frontKey   - the key of the window in front
//   minimize, toggleMaximized, close - each takes a window's key
//   leave      - on a phone, from a player back to the app it lies over
//   startResize(key, edge, event) - an edge or corner was pressed
export const WindowContext = createContext({
  phone: false,
  frontKey: null,
  minimize: () => {},
  toggleMaximized: () => {},
  close: () => {},
  leave: () => {},
  startResize: () => {},
});

/** The top bar of a player on a phone lies over the player, which keeps this much clear. */
export const OVER_BAR = 48;

/**
 * A press on one of these in a title bar belongs to it. It does not move the
 * window, and two of them do not maximize it.
 */
export const TITLE_BAR_CONTROLS = ".window-buttons, input, textarea, select, button, a, label";
