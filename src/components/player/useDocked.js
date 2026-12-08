import { useEffect } from "react";
import { createStore } from "../../utils/live";
import { useSoundOwner } from "../../utils/sound";

// The player of this browser whose small version shows, or "".
const shown = createStore("");

/**
 * useDocked says whether a player's small version is shown: above the tabs of a
 * phone, or floating on a computer.
 * @param {"video"|"music"} name
 * @param {boolean} wanted - Nothing else on the page shows this player.
 */
export function useDocked(name, wanted) {
  const on = useSoundOwner() === name && wanted;
  useEffect(() => {
    if (!on) return undefined;
    shown.set(name);
    return () => {
      if (shown.get() === name) shown.set("");
    };
  }, [on, name]);
  return on;
}

/** useDockTaken is whether one shows. The TV's remote is there when none does. */
export const useDockTaken = () => Boolean(shown.use());
