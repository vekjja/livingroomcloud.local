import { createRequest } from "../../../utils/request";
import { requestModuleOpen } from "../moduleFocus";

/** Which page the video library is asked to show: a show or a movie, as groupLibrary has them. */
export const libraryPage = createRequest();

/** openLibraryPage brings the video library forward, at the page of a show or a movie. */
export function openLibraryPage(item) {
  libraryPage.send(item);
  requestModuleOpen({ type: "videoLibrary" });
}
