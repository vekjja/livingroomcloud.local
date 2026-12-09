import { apiJson } from "./api";

// Remote access: reaching this dashboard from outside the home network,
// through livingroom.cloud.

export const fetchRemote = (options) => apiJson("/api/remote", options);

// Turning it on first checks the name with livingroom.cloud, which can take a
// moment.
export const setRemoteEnabled = (enabled) => apiJson("/api/remote", { json: { enabled }, timeoutMs: 25000 });

// Asks for a code to type in at livingroom.cloud. It links the device to
// the account of whoever enters it.
export const requestPairing = () => apiJson("/api/remote/pairing", { method: "POST", timeoutMs: 20000 });

export const unlinkRemote = () => apiJson("/api/remote/unlink", { method: "POST", timeoutMs: 20000 });

// The couch: the people the owner lets open this dashboard from
// livingroom.cloud, by the address of their Google account. It answers
// { guests, roles, max }, where roles is "admin", "downloader" or "viewer" for each
// address. An admin reads and changes it, at home or through
// livingroom.cloud.
export const fetchCouch = () => apiJson("/api/remote/guests", { timeoutMs: 20000 });

// seatGuest adds somebody as an admin, a downloader or a viewer, or changes the role of
// somebody already there.
export const seatGuest = (email, role = "viewer") =>
  apiJson("/api/remote/guests", { json: { email, role }, timeoutMs: 20000 });

export const unseatGuest = (email) =>
  apiJson("/api/remote/guests/remove", { json: { email }, timeoutMs: 20000 });

// What the switch row says under its label.
export function remoteSummary(status) {
  if (!status) return "Checking…";
  if (!status.enabled) return "Off · only devices on your network can open this dashboard";
  switch (status.state) {
    case "online":
      return status.linked ? "On · connected" : "On · connected, not linked to an account yet";
    case "connecting":
      return "On · connecting…";
    default:
      return `On · not connected. ${status.error || "Trying again"}`;
  }
}

// The address without the "https://", as people say it.
export function plainAddress(url) {
  return String(url || "").replace(/^https?:\/\//, "");
}
