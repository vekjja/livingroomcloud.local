import { useEffect, useState } from "react";
import { posterSrc, shortCode, stripExtension } from "../modules/movie/libraryModel";
import { parseTrack } from "../modules/music/musicUi";
import { fetchVideos } from "../../utils/videoLibrary";

function baseName(path) {
  return String(path || "").split("/").filter(Boolean).pop() || "";
}

// describe is the two lines and the picture for what the TV plays. A video
// takes them from the library; a song from its file name.
function describe(status, video) {
  if (status.kind === "music") {
    const info = parseTrack({ name: baseName(status.path), path: status.path }, "");
    return { title: info.title || baseName(status.path), detail: info.artist, info };
  }
  if (!video) return { title: stripExtension(baseName(status.path)), detail: "" };
  const code = shortCode(video);
  const title = video.title || stripExtension(video.name || baseName(status.path));
  const detail = code ? [code, video.episodeTitle].filter(Boolean).join(" · ") : video.year ? String(video.year) : "";
  const art = code && video.showPoster ? posterSrc(video.showPoster, video.showPosterStamp) : posterSrc(video.poster, video.posterStamp);
  return { title, detail, art };
}

/**
 * useTvMedia names what the TV is playing: `title`, a second line `detail`,
 * a poster `art` for a video, and `info` for a song's coloured tile. It is
 * null while the TV plays nothing. `status` is what useTvStatus returns.
 */
export function useTvMedia(status) {
  const [video, setVideo] = useState(null);
  const playing = Boolean(status?.available && status.kind);
  const path = playing ? status.path : "";
  const videoPath = playing && status.kind === "video" ? path : "";

  // The library knows the title and the poster of the video on the TV.
  useEffect(() => {
    if (!videoPath) {
      setVideo(null);
      return undefined;
    }
    let cancelled = false;
    fetchVideos()
      .then(({ items }) => {
        if (!cancelled) setVideo(items.find((item) => item.path === videoPath) || null);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [videoPath]);

  if (!playing) return null;
  return describe(status, video && video.path === path ? video : null);
}
