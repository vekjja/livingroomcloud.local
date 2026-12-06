import { createContext } from "react";

// How a card asks the dashboard about its place on the board while it is
// resized.
export const ModuleLayoutContext = createContext({
  maxCardWidth: () => 0,
  boardWidth: () => 0,
  origin: () => ({ x: 0, y: 0 }),
  previewResize: () => {},
});

// What a window needs to know about the desktop it is on: whether this is a
// phone, where an app fills the screen and has no window buttons; which
// window is in front; and how to minimize one.
export const WindowContext = createContext({
  phone: false,
  frontKey: null,
  minimize: () => {},
});
