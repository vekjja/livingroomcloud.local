// Full screen, which browsers do in three ways: the page's player fills the
// screen, with its own controls; or the <video> does; or, on an iPhone, the
// video opens in the phone's own player.

import { useEffect, useState } from "react";

const filling = () => document.fullscreenElement || document.webkitFullscreenElement;

// attempt calls a method that may be missing, throw, or answer with a promise
// that fails. It answers whether the method is there, and calls `onRefused`
// when it did not work.
function attempt(target, names, onRefused) {
  const name = names.find((candidate) => typeof target?.[candidate] === "function");
  if (!name) return false;
  try {
    target[name]()?.catch?.((err) => onRefused?.(err));
  } catch (err) {
    onRefused?.(err);
  }
  return true;
}

export function leaveFullscreen(video) {
  if (filling()) attempt(document, ["exitFullscreen", "webkitExitFullscreen"]);
  attempt(video, ["webkitExitFullscreen"]);
}

export function toggleFullscreen(stage, video) {
  if (filling() || video?.webkitDisplayingFullscreen) {
    leaveFullscreen(video);
    return;
  }
  // Phones reject full screen on a page element. The video's own request is
  // the one they accept, and iOS only provides the webkit method. Its player
  // can refuse as well, for one, before the video has loaded.
  const own = () => attempt(video, ["webkitEnterFullscreen"], (err) => console.warn("🎬 Full screen:", err?.message || err));
  const onVideo = () => attempt(video, ["requestFullscreen", "webkitRequestFullscreen"], own) || own();
  attempt(stage, ["requestFullscreen", "webkitRequestFullscreen"], onVideo) || onVideo();
}

/** useFullscreen says whether the player fills the screen, in any of the three ways. */
export function useFullscreen(stageRef, videoRef) {
  const [full, setFull] = useState(false);
  useEffect(() => {
    const stage = stageRef.current;
    const video = videoRef.current;
    const onChange = () => setFull([stage, video].includes(filling()));
    const onBegin = () => setFull(true);
    const onEnd = () => setFull(false);
    document.addEventListener("fullscreenchange", onChange);
    document.addEventListener("webkitfullscreenchange", onChange);
    video.addEventListener("webkitbeginfullscreen", onBegin);
    video.addEventListener("webkitendfullscreen", onEnd);
    return () => {
      document.removeEventListener("fullscreenchange", onChange);
      document.removeEventListener("webkitfullscreenchange", onChange);
      video.removeEventListener("webkitbeginfullscreen", onBegin);
      video.removeEventListener("webkitendfullscreen", onEnd);
    };
  }, [stageRef, videoRef]);
  return full;
}
