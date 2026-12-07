import { useEffect, useRef, useState } from "react";
import { useLive } from "../../utils/live";
import { liveTorrents, removedByUser } from "../../utils/torrents";
import { liveVideos } from "../../utils/videoLibrary";
import { notify } from "../../utils/notify";
import { releaseName } from "../../utils/releaseName";

export function mediaActivity(state) {
  if (!state?.isPlaying) return "";
  return state.isPaused ? "paused" : "processing";
}

/** downloadRunning says whether a download is running now. */
export const downloadRunning = (item) => Boolean(item.active && !item.paused && !item.stopped);

/**
 * downloadPaused says whether a download counts as paused: one that was
 * paused, and also one that has made some progress and is not downloading
 * now. One that was stopped, or has not started, is not.
 */
export function downloadPaused(item) {
  if (!item || item.stopped) return false;
  if (item.paused) return true;
  const progress = Number(item.progress) || 0;
  return !item.active && progress > 0 && progress < 1;
}

function downloadActivity(items) {
  if (items.some(downloadRunning)) return "processing";
  return items.some(downloadPaused) ? "paused" : "";
}

/**
 * isConversion says whether a video is in the conversion queue: asked to be
 * converted, and waiting, converting, paused, or failed. A download still
 * arriving ("copying") is not one, and neither is a video that is only being
 * filed in the library under its name, or could not be ("filing").
 */
export const isConversion = (item) =>
  !item.filing && ["queued", "converting", "paused", "failed"].includes(item.status);

export function conversionActivity(items) {
  let paused = false;
  for (const item of items) {
    if (!isConversion(item)) continue;
    if (item.status === "converting") return "processing";
    if (item.status === "paused") paused = true;
  }
  return paused ? "paused" : "";
}

// A readable name: "South Park · S1 · E5 · Pinkeye" instead of the file name.
function shortName(name) {
  const parsed = releaseName(name);
  return [parsed.title, parsed.detail].filter(Boolean).join(" · ") ||
    String(name || "").replace(/^.*\//, "").replace(/\.[^./]+$/, "");
}

// How often the toolbar looks, for the colors of its buttons.
const EVERY_MS = 3000;

/**
 * useActivity follows a list for its button's color. The same answers say
 * when something finished, so the user hears about it without having that
 * window open. `announce` is given what it returned the last time, which is
 * null on the first answer after connecting: nothing is said of work that
 * ended while away.
 */
function useActivity(live, enabled, activityOf, announce) {
  const [activity, setActivity] = useState("");
  const before = useRef(null);
  useLive(live, {
    every: EVERY_MS,
    enabled,
    onData: (list) => {
      before.current = announce(before.current, list);
      setActivity(activityOf(list.items));
    },
    onError: () => setActivity(""),
  });
  useEffect(() => {
    if (enabled) return;
    before.current = null;
    setActivity("");
  }, [enabled]);
  return activity;
}

// The server takes a finished download off the list. One that was running on
// the last read and is gone on this one, without being removed here, is done.
function announceDownloads(running, { configured, error, items }) {
  // An error comes with an empty list. That is not a list of finished downloads.
  if (!configured || error) return running;
  const present = new Set(items.map((item) => item.hash));
  (running || []).forEach(({ hash, name }) => {
    if (!present.has(hash) && !removedByUser(hash)) {
      notify(shortName(name), { severity: "success", title: "Download finished" });
    }
  });
  return items.filter(downloadRunning);
}

function announceConversions(converting, { items }) {
  if (converting?.size) {
    items.forEach((item) => {
      if (!converting.has(item.path)) return;
      const name = shortName(item.path || item.name);
      if (item.status === "ready") notify(name, { severity: "success", title: "Ready to watch" });
      if (item.status === "failed") {
        notify(item.error ? `${name}. ${item.error}` : name, { severity: "error", title: "Conversion failed" });
      }
    });
  }
  return new Set(items.filter((item) => item.status === "converting").map((item) => item.path));
}

export const useDownloadActivity = (enabled) => useActivity(liveTorrents, enabled, downloadActivity, announceDownloads);

export const useConversionActivity = (enabled) =>
  useActivity(liveVideos, enabled, conversionActivity, announceConversions);
