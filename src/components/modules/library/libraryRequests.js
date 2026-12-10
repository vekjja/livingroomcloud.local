import { createRequest } from "../../../utils/request";
import { requestModuleOpen } from "../moduleFocus";

/** Which part of the library to show: "videos" or "music". */
export const libraryKind = createRequest();

/** openLibrary brings the library forward, showing the videos or the music. */
export function openLibrary(kind) {
  libraryKind.send(kind);
  requestModuleOpen({ type: "library" });
}
