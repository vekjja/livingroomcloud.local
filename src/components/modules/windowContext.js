import { createContext } from "react";

// What a window asks of the desktop it is on.
//   phone      - an app fills the screen there and has no window buttons
//   frontKey   - the key of the window in front
//   minimize, toggleMaximized, close - each takes a window's key
//   startResize(key, edge, event) - an edge or corner was pressed
export const WindowContext = createContext({
  phone: false,
  frontKey: null,
  minimize: () => {},
  toggleMaximized: () => {},
  close: () => {},
  startResize: () => {},
});

/**
 * A press on one of these in a title bar belongs to it. It does not move the
 * window, and two of them do not maximize it.
 */
export const TITLE_BAR_CONTROLS = ".window-buttons, input, textarea, select, button, a, label";
