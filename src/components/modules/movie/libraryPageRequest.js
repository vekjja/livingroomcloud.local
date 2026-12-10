import { createRequest } from "../../../utils/request";
import { requestModuleOpen } from "../moduleFocus";

/** Which page of the videos the library is asked to show: a show or a movie, as groupLibrary has them. */
export const libraryPage = createRequest();

/** openLibraryPage brings the library forward, at the page of a show or a movie. */
export function openLibraryPage(item) {
  libraryPage.send(item);
  requestModuleOpen({ type: "library" });
}
