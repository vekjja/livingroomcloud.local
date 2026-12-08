// Moving videos and songs from the device to a USB drive. The device does it
// in the background, and tells how far it is.

import { useState } from "react";
import { apiJson } from "./api";
import { liveDrives } from "./drives";
import { plural } from "./format";
import { useLive } from "./live";
import { liveKept, liveSongs } from "./musicLibrary";
import { notify } from "./notify";
import { polled } from "./polled";
import { liveVideos } from "./videoLibrary";

const liveMoves = polled("/api/moves", "what is being moved");

const MOVING_MS = 1000;
const IDLE_MS = 15000;

// How far it was when it was last heard of, or null while nothing moves.
let heard = null;

// Both libraries listen. Whoever hears of it first says it.
function hear(status) {
  if (status.moving) {
    if (heard !== null && heard !== status.done) refreshLists();
    heard = status.done;
    return;
  }
  if (heard === null) return;
  heard = null;
  refreshLists();
  const { done, drive, problems, stopped } = status;
  if (problems.length) {
    const more = problems.length > 3 ? ` And ${plural(problems.length - 3, "other")}.` : "";
    notify(`${problems.slice(0, 3).join(". ")}.${more}`, { severity: done ? "warning" : "error", title: done ? "Some of it stayed here" : "Nothing was moved" });
  } else if (stopped) {
    notify(done ? `${done} made it to ${drive}. The rest is still on the device.` : "Everything is still on the device.", { title: "Stopped moving" });
  } else {
    notify(`${done === 1 ? "It's" : `All ${done} are`} on ${drive} now.`, { severity: "success", title: "Moved" });
  }
}

function refreshLists() {
  [liveVideos, liveSongs, liveKept, liveDrives].forEach((live) => live.refresh().catch(() => {}));
}

/** useMoves is how far the moving is, or null while nothing moves. */
export function useMoves(enabled) {
  const [status, setStatus] = useState(null);
  useLive(liveMoves, {
    every: status ? MOVING_MS : IDLE_MS,
    enabled,
    onData: (next) => {
      hear(next);
      setStatus(next.moving ? next : null);
    },
    onError: () => {},
  });
  return enabled ? status : null;
}

/** startMoving has the device move `paths`, of "videos" or "music", to the drive that is mounted at `drive`. */
export async function startMoving(kind, paths, drive) {
  const status = await apiJson("/api/moves", { json: { kind, paths, drive }, timeoutMs: 60000, fallback: "Could not move that" });
  // A small file is there before anybody has asked how far it is.
  heard = status.done;
  liveMoves.refresh().catch(() => {});
}

export const stopMoving = () => apiJson("/api/moves/stop", { json: {}, fallback: "Could not stop it" }).then(() => liveMoves.refresh().catch(() => {}));
