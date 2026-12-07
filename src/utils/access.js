// What the person using this dashboard may do: "admin" or "viewer".
//
// The device decides it, from the password they typed or, through
// livingroom.cloud, from what the device's owner made them. The dashboard
// only hides what a viewer cannot use; the device turns it away anyway.
// Until the device has said, the dashboard shows everything.

import { createStore } from "./live";
import { safeGetItem, safeSetItem } from "./storage";

const ROLE_KEY = "livingroom.role";

const clean = (value) => (value === "viewer" || value === "admin" ? value : null);

const role = createStore(clean(safeGetItem(ROLE_KEY)));

/** setRole is told the role the device answered with. */
export function setRole(next) {
  const value = clean(next);
  if (!value || value === role.get()) return;
  safeSetItem(ROLE_KEY, value);
  role.set(value);
}

/** useIsAdmin is false for a viewer, and true otherwise. */
export const useIsAdmin = () => role.use() !== "viewer";
