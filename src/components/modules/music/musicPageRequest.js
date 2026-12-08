import { createRequest } from "../../../utils/request";
import { requestModuleOpen } from "../moduleFocus";

/** Which page the music library is asked to show: { kind, key }. */
export const musicPage = createRequest();

/** openMusicPage brings the music library forward, at the page of an album, an artist or a playlist. */
export function openMusicPage(item) {
  musicPage.send(item);
  requestModuleOpen({ type: "musicLibrary" });
}
