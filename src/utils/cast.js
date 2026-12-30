// Casting: playing on the devices of the home network, such as a Chromecast,
// or a TV or speaker that speaks DLNA. The device itself finds them and sends
// them what to play, so every phone and computer gets the same list, also an
// iPhone, whose browser only knows AirPlay.
//
// What plays on one of them is steered like the TV plugged into the device:
// utils/tv.js reports it, with `device` naming where it is, and sends the
// presses.

import { apiJson } from "./api";
import { createLive } from "./live";

/**
 * liveCastDevices is { devices, scanning }, kept current for as long as
 * somebody watches it. Each device is { id, name, kind, model, soundOnly },
 * with kind "chromecast" or "dlna". Asking is what has the device look
 * around, so it is only watched while the list is open.
 */
export const liveCastDevices = createLive(() => apiJson("/api/cast/devices", { timeoutMs: 8000 }));

/** castName is the name of the network device a TV status says is playing, or "". */
export const castName = (tv) => tv?.device?.name || "";

/** castId is its id, or "". */
export const castId = (tv) => tv?.device?.id || "";

/** whereOn is "On the TV", or "On Living Room TV" while a device of the network plays. */
export const whereOn = (tv) => (castName(tv) ? `On ${castName(tv)}` : "On the TV");

// What this browser calls its own way of sending to another device. Safari
// has AirPlay. Chrome has its own list, which is what the device's is for,
// so it is only offered where it is AirPlay.
const airPlay = typeof window !== "undefined" && "WebKitPlaybackTargetAvailabilityEvent" in window;

/**
 * ownCast is this browser's own picker for a <video> or <audio>, or null
 * when it has none worth offering: { label, pick }. `pick` opens it.
 * @param {HTMLMediaElement|null} element
 */
export function ownCast(element) {
  if (!airPlay || !element || element.disableRemotePlayback) return null;
  if (typeof element.webkitShowPlaybackTargetPicker === "function") {
    return { label: "AirPlay", pick: async () => element.webkitShowPlaybackTargetPicker() };
  }
  if (element.remote) return { label: "AirPlay", pick: () => element.remote.prompt() };
  return null;
}
