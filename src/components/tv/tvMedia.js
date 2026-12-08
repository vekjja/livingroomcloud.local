import { useEffect, useState } from "react";
import { posterArt, stripExtension, titleParts } from "../modules/movie/libraryModel";
import { parseTrack } from "../modules/music/musicUi";
import { coverUrl, liveSongs } from "../../utils/musicLibrary";
import { liveVideos } from "../../utils/videoLibrary";

function baseName(path) {
  return String(path || "").split("/").filter(Boolean).pop() || "";
}

// describe is the two lines and the picture for what the TV plays. They are
// from its library, or else from the name of the file.
function describe(status, item) {
  if (status.kind === "music") {
    const info = item || parseTrack({ name: baseName(status.path), path: status.path }, "");
    return { title: info.title || baseName(status.path), detail: info.artist || "", info, art: coverUrl(item?.cover) };
  }
  if (!item) return { title: stripExtension(baseName(status.path)), detail: "" };
  const { title, subtitle } = titleParts(item);
  return { title, detail: subtitle, art: posterArt(item) };
}

const libraries = {
  music: () => liveSongs.get().then(({ songs }) => songs),
  video: () => liveVideos.get().then(({ items }) => items),
};

/**
 * useTvMedia names what the TV is playing: `title`, a second line `detail`,
 * a picture `art`, and `info` for the coloured tile of a song that has none.
 * It is null while the TV plays nothing. `status` is what useTvStatus returns.
 */
export function useTvMedia(status) {
  const [item, setItem] = useState(null);
  const kind = status?.available ? (status.kind === "music" ? "music" : status.kind ? "video" : "") : "";
  const path = kind ? status.path : "";

  useEffect(() => {
    if (!path) return undefined;
    let cancelled = false;
    libraries[kind]()
      .then((list) => {
        if (!cancelled) setItem(list.find((entry) => entry.path === path) || null);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [kind, path]);

  if (!kind) return null;
  return describe(status, item?.path === path ? item : null);
}
