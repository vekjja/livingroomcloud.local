import { getAuthHeader, getAuthToken } from "./auth";

const normalizeProtocol = (protocol) => {
  if (!protocol) return "";
  // Accept "http", "http:", "https", "https:" (same for ws/wss)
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
// computer's LAN address is not the device, so API and sockets stay pointed
// at the device host.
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
 * Get the WebSocket base URL
 * Converts HTTP protocol to WebSocket protocol
 * @param {string} mdnsHostname - Optional mDNS hostname
 * @returns {string} The WebSocket base URL
 */
export const getWebSocketUrl = (mdnsHostname = null) => {
  const hasForcedApiHost = Boolean(process.env.REACT_APP_API_HOST);
  let protocol = normalizeProtocol(
    process.env.REACT_APP_WS_PROTOCOL ||
      // If we're explicitly pointing at a device host, default to WS (not WSS)
      // even when the dashboard is served over HTTPS.
      (hasForcedApiHost
        ? "ws:"
        : window.location.protocol === "https:"
        ? "wss:"
        : "ws:")
  );
  // Browsers block ws:// from https:// pages. If we're on https, force wss://
  // to avoid Mixed Content / SecurityError spam.
  if (window.location.protocol === "https:" && protocol === "ws:") {
    protocol = "wss:";
  }

  // When the UI is served from the device, always use same-origin.
  // This keeps control/camera sockets working even if the device hostname changes.
  if (isDeviceHostedOrigin()) {
    return `${protocol}//${window.location.host}`;
  }

  // The built dashboard on localhost is this server. Players still pass the
  // device hostname, and the production port defaults to 80, so a media
  // socket would leave the port the page is actually on. The dev server on
  // :3000 is left alone so it can keep talking to the API.
  if (!isDevServerOrigin() && !hasForcedApiHost) {
    const pageHost = (window.location.hostname || "").toLowerCase();
    if (
      pageHost === "localhost" ||
      pageHost === "127.0.0.1" ||
      pageHost === "::1"
    ) {
      return `${protocol}//${window.location.host}`;
    }
  }

  // If an API host is explicitly forced, prefer it over any passed hostname.
  // This keeps WS behavior consistent with HTTP requests when the dashboard is
  // served from a different origin (e.g. livingroom.cloud).
  const forcedHost = process.env.REACT_APP_API_HOST;

  // Same rationale as getApiUrl(): on HTTPS pages, do not attempt ws:// to a
  // forced host (it will be blocked). Prefer same-origin wss:// instead.
  const canUseForcedHost =
    Boolean(forcedHost) &&
    !(
      window.location.protocol === "https:" &&
      normalizeProtocol(process.env.REACT_APP_WS_PROTOCOL || "ws:") === "ws:"
    );

  // Use the hostname as given. Callers may already pass a full name.
  // Otherwise use environment variables, falling back to the current page host.
  const hostname =
    (canUseForcedHost ? forcedHost : null) || hostOrNull(mdnsHostname) || null;

  // If we're not forcing a host, use window.location.host so port matches the
  // current origin (important for https :443).
  if (!hostname) {
    return `${protocol}//${window.location.host}`;
  }

  const port = apiPort();
  return `${protocol}//${hostname}:${port}`;
};

/**
 * Build a full API URL
 * @param {string} path - The API endpoint path (e.g., "/config", "/camera/snapshot")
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
 * Build a full WebSocket URL
 * @param {string} path - The WebSocket endpoint path (e.g., "/ws/media", "/ws/control")
 * @param {string} mdnsHostname - Optional mDNS hostname
 * @returns {string} The full WebSocket URL
 */
export const buildWebSocketUrl = (path, mdnsHostname = null) => {
  const wsUrl = getWebSocketUrl(mdnsHostname);
  let url = `${wsUrl}${path}`;

  // WebSocket API doesn't allow setting custom headers.
  // The WebSocket API cannot set headers, so the token travels in the query string.
  const token = getAuthToken();

  // Only add token parameter if we have a valid token
  if (
    token &&
    token !== "null" &&
    token !== "undefined" &&
    token.trim() !== ""
  ) {
    const sep = url.includes("?") ? "&" : "?";
    url = `${url}${sep}token=${encodeURIComponent(token)}`;
  }

  return url;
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
