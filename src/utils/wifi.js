import { apiJson } from "./api";

export const fetchWifi = () => apiJson("/api/wifi", { fallback: "Could not read the Wi-Fi connection" });

// Searching and joining wait for the radio, so they take as long as they take.
export async function scanWifi() {
  const body = await apiJson("/api/wifi/scan", {
    method: "POST",
    timeoutMs: 0,
    fallback: "Could not search for Wi-Fi networks",
  });
  return Array.isArray(body.networks) ? body.networks : [];
}

export const startAccessPoint = (password) =>
  apiJson("/api/wifi/ap", { json: { password }, timeoutMs: 0, fallback: "Could not start the access point" });

// hidden marks a network that does not broadcast its name. The player
// can only rejoin such a network by itself when it is saved that way.
export const joinWifi = (ssid, password, hidden = false) =>
  apiJson("/api/wifi/join", { json: { ssid, password, hidden }, timeoutMs: 0, fallback: "Could not join that network" });
