import { clearAuthToken, getAuthHeader, getAuthToken } from "./auth";

const normalizeProtocol = (protocol) => {
  if (!protocol) return "";
  // Accept "http", "http:", "https", "https:"
  return protocol.endsWith(":") ? protocol : `${protocol}:`;
};

const isPrivateIp = (hostname) => {
  // Basic check for typical LAN ranges; good enough for routing logic.
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(hostname || "");
  if (!m) return false;
  const a = Number(m[1]);
  const b = Number(m[2]);
  if (a === 10) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  return false;
};

// Callers pass the device's name as a host. That name is what the user typed
// in settings, such as "Living Room Cloud", so it is only used as a host when
// it could be one. Anything else falls back to the usual API address.
const hostOrNull = (name) => {
  const host = String(name || "").trim();
  return /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/i.test(host) ? host : null;
};

// The dashboard dev server also listens on 3000. Opening it by this
// computer's LAN address is not the device, so the API stays pointed at the
// device host.
const apiPort = () =>
  process.env.REACT_APP_API_PORT ||
  (process.env.NODE_ENV === "development" ? "8080" : "80");

const isDevServerOrigin = () => {
  if (typeof window === "undefined") return false;
  return (
    process.env.NODE_ENV === "development" && window.location.port === "3000"
  );
};

const isDeviceHostedOrigin = () => {
  if (isDevServerOrigin()) return false;
  const hostname = (window.location.hostname || "").toLowerCase();
  const isLocalhost =
    hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1";
  const isCloudHost =
    hostname === "livingroom.cloud" || hostname.endsWith(".livingroom.cloud");

  // If you're viewing the UI from the device itself (mDNS `.local` or direct LAN IP),
  // always prefer same-origin. This avoids breakage when the device hostname changes
  // (e.g. livingroom.local -> spark.local) and avoids relying on baked env vars.
  return (
    !isLocalhost &&
    !isCloudHost &&
    (hostname.endsWith(".local") || isPrivateIp(hostname))
  );
};

/**
 * Get the API base URL for HTTP requests
 * Uses environment variables or falls back to localhost:80
 * @returns {string} The API base URL
 */
export const getApiUrl = () => {
  // When served from the device, always use same-origin (relative URLs).
  if (isDeviceHostedOrigin()) return "";

  // Allow explicit API override even in production (e.g. app on livingroom.cloud,
  // API on livingroom.local).
  const forcedHost = process.env.REACT_APP_API_HOST;
  if (forcedHost) {
    const forcedPort = apiPort();
    const forcedProtocol = normalizeProtocol(
      process.env.REACT_APP_API_PROTOCOL ||
        // If we're explicitly pointing at a device host, default to HTTP
        // even when the dashboard is served over HTTPS (livingroom.cloud).
        "http:"
    );
    // If the page is HTTPS but the forced API protocol is HTTP, browsers will
    // block it as mixed content (especially on mobile). In that case, fall back
    // to same-origin URLs (which our App can then handle gracefully).
    if (window.location.protocol === "https:" && forcedProtocol === "http:") {
      return "";
    }
    return `${forcedProtocol}//${forcedHost}:${forcedPort}`;
  }

  // Default production behavior: use relative URLs (same-origin)
  if (process.env.NODE_ENV === "production") return "";

  // Local development talks to the Go server. Production uses the page origin.
  const hostname = process.env.REACT_APP_API_HOST || "localhost";
  const port = apiPort();
  return `http://${hostname}:${port}`;
};

/**
 * Build a full API URL
 * @param {string} path - The API endpoint path (e.g., "/api/info")
 * @param {string} mdnsHostname - Optional mDNS hostname to use instead of default hostname
 * @returns {string} The full API URL
 */
export const buildApiUrl = (path, mdnsHostname = null) => {
  // If an API host is explicitly forced, always use it (even if a caller passes
  // an mDNS hostname). This keeps behavior consistent across the app.
  if (process.env.REACT_APP_API_HOST) {
    return `${getApiUrl()}${path}`;
  }

  // A page served by the device talks to the device it came from.
  const host = isDeviceHostedOrigin() ? null : hostOrNull(mdnsHostname);

  // If mDNS hostname is provided, use it with port 80
  if (host) {
    const protocol = normalizeProtocol(
      process.env.REACT_APP_API_PROTOCOL || "http:"
    );
    return `${protocol}//${host}:80${path}`;
  }

  // Always use getApiUrl() - it handles both development and production correctly
  return `${getApiUrl()}${path}`;
};

/**
 * Get default fetch options with authentication headers
 * @param {Object} options - Additional fetch options to merge
 * @returns {Object} Fetch options with auth headers
 */
export const getFetchOptions = (options = {}) => {
  const authHeader = getAuthHeader();
  const headers = { ...options.headers };

  // Only set Content-Type if not already set and body is not FormData
  if (!headers["Content-Type"] && !(options.body instanceof FormData)) {
    headers["Content-Type"] = "application/json";
  }

  if (authHeader) {
    headers["Authorization"] = authHeader;
  }

  return {
    ...options,
    headers,
  };
};

// The server answers 401 when it wants a sign-in: the token is missing, a
// day old, or the password has changed. The app listens for this to show
// the sign-in window again.
export const UNAUTHORIZED_EVENT = "livingroom:unauthorized";

// When the dashboard is opened through livingroom.cloud, the relay in
// between can also answer 401: its own session ran out. That is not this
// device asking for its password, so the page goes back to the site, which
// signs the person in again and returns them here.
let returningToSite = false;

function returnToSite(address) {
  if (returningToSite) return;
  returningToSite = true;
  try {
    window.location.assign(address);
  } catch {
    // ignore
  }
}

function reportUnauthorized() {
  clearAuthToken();
  try {
    window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
  } catch {
    // ignore
  }
}

/**
 * Call the API and read the JSON it answers with.
 * Throws an Error that carries the server's message and the HTTP status.
 * @param {string} path - The endpoint, such as "/api/info"
 * @param {Object} options - fetch options, plus timeoutMs (default 10000)
 */
export async function apiJson(path, options = {}) {
  const { timeoutMs = 10000, signal, ...rest } = options;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onAbort = () => controller.abort();
  if (signal) signal.addEventListener("abort", onAbort, { once: true });
  let res;
  try {
    res = await fetch(
      `${getApiUrl()}${path}`,
      getFetchOptions({ ...rest, signal: controller.signal })
    );
  } catch (err) {
    const failure = new Error(
      err?.name === "AbortError" && !signal?.aborted ? "Request timed out" : "Cannot reach the server"
    );
    failure.status = 0;
    throw failure;
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener("abort", onAbort);
  }
  if (res.status === 401) {
    const relayLogin = res.headers.get("X-Relay-Login");
    if (relayLogin) returnToSite(relayLogin);
    else reportUnauthorized();
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const failure = new Error(body?.error || `HTTP ${res.status}`);
    failure.status = res.status;
    failure.body = body;
    throw failure;
  }
  return body;
}

/**
 * Add the sign-in token to an address the browser loads by itself. A player,
 * a link, or a new tab cannot send a header, so the token rides in the query.
 */
export function withToken(url) {
  const token = getAuthToken();
  if (!token || token === "null" || token === "undefined") return url;
  return `${url}${url.includes("?") ? "&" : "?"}token=${encodeURIComponent(token)}`;
}
