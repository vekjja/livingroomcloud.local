// USB drives plugged into the device, and where downloads and new videos go.

import { getApiUrl, getFetchOptions } from "./api";

/**
 * fetchDrives answers { drives, device, downloads, videos, power }: each
 * drive with its name, mount, space and whether it can be written to, the
 * device's own space, the drive picked for downloads and for new videos by
 * mount ("" is this device), and whether USB is short of power.
 */
export async function fetchDrives() {
  const res = await fetch(`${getApiUrl()}/api/drives`, getFetchOptions());
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || "Couldn't check the drives");
  return body;
}
