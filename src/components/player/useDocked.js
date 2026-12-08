import { useSoundOwner } from "../../utils/sound";
import { useTvHosted, useTvStatus } from "../../utils/tv";

const tvPlays = (tv) => (tv?.available && tv.kind ? (tv.kind === "music" ? "music" : "video") : "");

/**
 * useDocked says whether a player's small version is shown: at the bottom of a
 * phone, or floating on a computer. There is one at a time: the TV's remote goes first, and then the
 * player that sounds, or sounded last.
 * @param {"video"|"music"} name
 * @param {boolean} wanted - Nothing else on the page shows this player.
 */
export function useDocked(name, wanted) {
  const owner = useSoundOwner();
  const onTv = useTvStatus(tvPlays);
  const hosted = useTvHosted();
  return wanted && owner === name && !(onTv && !hosted[onTv]);
}
