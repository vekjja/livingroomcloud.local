import { useEffect, useState } from "react";
import { fetchTorrents, removedByUser } from "../../utils/torrents";
import { fetchVideos } from "../../utils/videoLibrary";
import { notify } from "../../utils/notify";
import { releaseName } from "../../utils/releaseName";

export function mediaActivity(state) {
  if (!state?.isPlaying) return "";
  return state.isPaused ? "paused" : "processing";
}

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

export function downloadActivity(items) {
  const list = Array.isArray(items) ? items : [];
  if (list.some((item) => item.active && !item.paused && !item.stopped)) return "processing";
  if (list.some(downloadPaused)) return "paused";
  return "";
}

/**
 * isConversion says whether a video is in the conversion queue: asked to be
 * converted, and waiting, converting, paused, or failed. A download still
 * arriving ("copying") is not one, and neither is a video that is only being
 * filed in the library under its name, or could not be ("filing").
 */
export function isConversion(item) {
  if (!item || item.filing) return false;
  return item.status === "queued" || item.status === "converting" || item.status === "paused" || item.status === "failed";
}

export function conversionActivity(items) {
  const list = (Array.isArray(items) ? items : []).filter(isConversion);
  if (list.some((item) => item.status === "converting")) return "processing";
  if (list.some((item) => item.status === "paused")) return "paused";
  return "";
}

function usePolledActivity(enabled, read, reset) {
  const [activity, setActivity] = useState("");
  useEffect(() => {
    if (!enabled) {
      setActivity("");
      reset?.();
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
  }, [enabled, read, reset]);
  return activity;
}

// A readable name: "South Park · S1 · E5 · Pinkeye" instead of the file name.
function shortName(name) {
  const parsed = releaseName(name);
  return [parsed.title, parsed.detail].filter(Boolean).join(" · ") ||
    String(name || "").replace(/^.*\//, "").replace(/\.[^./]+$/, "");
}

// The toolbar already polls these lists for its button colors. The same
// reads say when something finished, so the user hears about it without
// having the card open. The first read after connecting only sets the
// baseline; nothing is announced for work that ended while away.
let lastDownloads = null;
let lastConversions = null;

// The server takes a finished download off the list. One that was running
// on the last read and is gone on this one, without being removed here, is done.
export function finishedDownloads(before, items) {
  if (!before) return [];
  const present = new Set(items.map((item) => item.hash));
  return [...before.values()].filter(
    (item) => item.running && !present.has(item.hash) && !removedByUser(item.hash)
  );
}

export function conversionChanges(before, items) {
  if (!before) return [];
  const out = [];
  for (const item of items) {
    if (before.get(item.path) !== "converting") continue;
    if (item.status === "ready") out.push({ item, failed: false });
    else if (item.status === "failed") out.push({ item, failed: true });
  }
  return out;
}

async function readDownloadActivity() {
  const next = await fetchTorrents();
  // An error comes back as an empty list. That is not a list of finished downloads.
  if (next.configured && !next.error) {
    for (const item of finishedDownloads(lastDownloads, next.items)) {
      notify(shortName(item.name), { severity: "success", title: "Download finished" });
    }
    lastDownloads = new Map(
      next.items.map((item) => [
        item.hash,
        { hash: item.hash, name: item.name, running: Boolean(item.active) && !item.paused && !item.stopped },
      ])
    );
  }
  return downloadActivity(next.items);
}

async function readConversionActivity() {
  const next = await fetchVideos();
  for (const { item, failed } of conversionChanges(lastConversions, next.items)) {
    const name = shortName(item.path || item.name);
    if (failed) {
      notify(item.error ? `${name}. ${item.error}` : name, { severity: "error", title: "Conversion failed" });
    } else {
      notify(name, { severity: "success", title: "Ready to watch" });
    }
  }
  lastConversions = new Map(next.items.map((item) => [item.path, item.status]));
  return conversionActivity(next.items);
}

function forgetDownloads() {
  lastDownloads = null;
}

function forgetConversions() {
  lastConversions = null;
}

export function useDownloadActivity(enabled) {
  return usePolledActivity(enabled, readDownloadActivity, forgetDownloads);
}

export function useConversionActivity(enabled) {
  return usePolledActivity(enabled, readConversionActivity, forgetConversions);
}
