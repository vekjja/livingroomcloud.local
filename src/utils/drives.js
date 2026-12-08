// USB drives plugged into the device, and where downloads and new videos go.

import { apiJson } from "./api";

/**
 * fetchDrives answers { drives, device, downloads, videos, music, power }: each
 * drive with its name, mount, space and whether it can be written to, the
 * device's own space, the drive picked for downloads, new videos and music by
 * mount ("" is this device), and whether USB is short of power.
 */
export const fetchDrives = () => apiJson("/api/drives", { fallback: "Couldn't check the drives" });
