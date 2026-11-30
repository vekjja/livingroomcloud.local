import { createContext } from "react";

// The board publishes how wide a card can grow and a live size preview so
// neighbors move while the corner is dragged, before the size is saved.
export const ModuleLayoutContext = createContext({
  maxCardWidth: () => 0,
  boardWidth: () => 0,
  origin: () => ({ x: 0, y: 0 }),
  previewResize: () => {},
});
