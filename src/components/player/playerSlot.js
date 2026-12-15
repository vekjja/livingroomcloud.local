import { createStore } from "../../utils/live";

/** The place in a phone's bar where the music's row goes: over the tabs. Null where there is no such bar. */
export const playerSlot = createStore(null);

/** The look of a phone's bar, which the tabs and the music's row share. */
export const barSx = {
  backgroundColor: "background.paper",
  backgroundImage: "linear-gradient(rgba(255, 255, 255, 0.06), rgba(255, 255, 255, 0.06))",
};
