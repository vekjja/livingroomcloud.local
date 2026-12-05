// What the person using this dashboard may do: "admin" or "viewer".
//
// The device decides it, from the password they typed or, through
// livingroom.cloud, from what the device's owner made them. The dashboard
// only hides what a viewer cannot use; the device turns it away anyway.
// Until the device has said, the dashboard shows everything.

import { useEffect, useState } from "react";
import { safeGetItem, safeSetItem } from "./storage";

const ROLE_KEY = "livingroom.role";

function clean(value) {
  return value === "viewer" ? "viewer" : value === "admin" ? "admin" : null;
}

let role = clean(safeGetItem(ROLE_KEY));
const listeners = new Set();

/** setRole is told the role the device answered with. */
export function setRole(next) {
  const value = clean(next);
  if (!value || value === role) return;
  role = value;
  safeSetItem(ROLE_KEY, value);
  listeners.forEach((listener) => listener(role));
}

/** isViewer says whether this person may only watch and listen. */
export function isViewer() {
  return role === "viewer";
}

/** useIsAdmin is false for a viewer, and true otherwise. */
export function useIsAdmin() {
  const [value, setValue] = useState(role);
  useEffect(() => {
    listeners.add(setValue);
    setValue(role);
    return () => {
      listeners.delete(setValue);
    };
  }, []);
  return value !== "viewer";
}
