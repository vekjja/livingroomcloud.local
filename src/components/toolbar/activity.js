import { useEffect, useState } from "react";
import { fetchTorrents } from "../../utils/torrents";
import { fetchVideos } from "../../utils/videoLibrary";

export function mediaActivity(state) {
  if (!state?.isPlaying) return "";
  return state.isPaused ? "paused" : "processing";
}

export function downloadActivity(items) {
  const list = Array.isArray(items) ? items : [];
  if (list.some((item) => item.active && !item.paused)) return "processing";
  if (list.some((item) => item.paused)) return "paused";
  return "";
}

export function conversionActivity(items) {
  const list = Array.isArray(items) ? items : [];
  if (list.some((item) => item.status === "converting")) return "processing";
  if (list.some((item) => item.status === "paused")) return "paused";
  return "";
}

function usePolledActivity(enabled, read) {
  const [activity, setActivity] = useState("");
  useEffect(() => {
    if (!enabled) {
      setActivity("");
      return undefined;
    }
    let cancelled = false;
    const tick = async () => {
      try {
        const next = await read();
        if (!cancelled) setActivity(next || "");
      } catch {
        if (!cancelled) setActivity("");
      }
    };
    tick();
    const timer = setInterval(tick, 3000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [enabled, read]);
  return activity;
}

async function readDownloadActivity() {
  const next = await fetchTorrents();
  return downloadActivity(next.items);
}

async function readConversionActivity() {
  const next = await fetchVideos();
  return conversionActivity(next.items);
}

export function useDownloadActivity(enabled) {
  return usePolledActivity(enabled, readDownloadActivity);
}

export function useConversionActivity(enabled) {
  return usePolledActivity(enabled, readConversionActivity);
}
