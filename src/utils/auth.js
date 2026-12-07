/**
 * Authentication utilities for managing tokens and auth state
 */

import { safeGetItem, safeRemoveItem, safeSetItem } from "./storage";

const TOKEN_KEY = "livingroom_auth_token";

/**
 * Get the stored authentication token
 * @returns {string|null} The authentication token or null if not found
 */
export const getAuthToken = () => {
  const token = safeGetItem(TOKEN_KEY);
  // An earlier version could store these words in place of no token.
  return token && token !== "null" && token !== "undefined" ? token : null;
};

/**
 * Store the authentication token
 * @param {string} token - The authentication token to store
 */
export const setAuthToken = (token) => {
  if (token) {
    safeSetItem(TOKEN_KEY, token);
  } else {
    safeRemoveItem(TOKEN_KEY);
  }
};

/**
 * Clear authentication token (logout)
 */
export const clearAuthToken = () => {
  safeRemoveItem(TOKEN_KEY);
};

/**
 * Get Authorization header value
 * @returns {string|null} Bearer token string or null
 */
export const getAuthHeader = () => {
  const token = getAuthToken();
  return token ? `Bearer ${token}` : null;
};
