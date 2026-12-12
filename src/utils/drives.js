// USB drives plugged into the device, and where downloads and new videos go.

import { useState } from "react";
import { apiJson } from "./api";
import { createLive, steady, useLive } from "./live";

/**
 * fetchDrives answers { drives, device, downloads, videos, music, power, folders }:
 * each drive with its name, mount, space and whether it can be written to, the
 * device's own space, the drive picked for downloads, new videos and music by
 * mount ("" is this device), whether USB is short of power, and your own
 * folders: { path, name, videos, music, disk, home, there, looked, videoCount,
 * songCount }.
 */
export const fetchDrives = () => apiJson("/api/drives", { fallback: "Couldn't check the drives" });

const same = steady();

/** The same, kept current. */
export const liveDrives = createLive(() => fetchDrives().then(same));

const NONE = { drives: [] };

/**
 * useDrivesToMoveTo is { drives, videos, music }: the drives that something can
 * be moved to now, and which is picked for new videos and for music.
 */
export function useDrivesToMoveTo(enabled) {
  const [storage, setStorage] = useState(NONE);
  useLive(liveDrives, {
    every: 10000,
    enabled,
    onData: (next) => setStorage({ ...next, drives: (next.drives || []).filter((drive) => drive.writable) }),
    onError: () => {},
  });
  return enabled ? storage : NONE;
}
