import { useEffect, useState } from "react";
import { fetchVideoTracks } from "../../../utils/videoLibrary";

/**
 * useVideoTracks reads what is in a video file: its picture, sound and
 * subtitles. It is null until that is known. Without a path it reads nothing.
 */
export function useVideoTracks(path) {
  const [read, setRead] = useState({ path: "", tracks: null });
  useEffect(() => {
    if (!path) return undefined;
    let current = true;
    fetchVideoTracks(path).then(
      (tracks) => current && setRead({ path, tracks }),
      (err) => console.warn("🎬 Could not read the tracks:", err.message)
    );
    return () => {
      current = false;
    };
  }, [path]);
  return read.path === path ? read.tracks : null;
}
