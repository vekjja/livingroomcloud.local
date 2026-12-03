import { getApiUrl, getFetchOptions } from "./api";

export async function fetchWifi() {
  const res = await fetch(`${getApiUrl()}/api/wifi`, getFetchOptions());
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || "Could not read the Wi-Fi connection");
  return body;
}

export async function scanWifi() {
  const res = await fetch(
    `${getApiUrl()}/api/wifi/scan`,
    getFetchOptions({ method: "POST" })
  );
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || "Could not search for Wi-Fi networks");
  return Array.isArray(body.networks) ? body.networks : [];
}

export async function startAccessPoint(password) {
  const res = await fetch(
    `${getApiUrl()}/api/wifi/ap`,
    getFetchOptions({
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password }),
    })
  );
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || "Could not start the access point");
  return body;
}

// hidden marks a network that does not broadcast its name. The player
// can only rejoin such a network by itself when it is saved that way.
export async function joinWifi(ssid, password, hidden = false) {
  const res = await fetch(
    `${getApiUrl()}/api/wifi/join`,
    getFetchOptions({
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ssid, password, hidden }),
    })
  );
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || "Could not join that network");
  return body;
}
