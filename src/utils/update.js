// The dashboard's view of updates: one copy of the server's update status,
// shared by the popup and the settings screen, and the calls that act on it.

import { useEffect, useState } from "react";
import { getApiUrl, getFetchOptions } from "./api";
import { notify } from "./notify";
import { safeGetItem, safeRemoveItem, safeSetItem } from "./storage";

// How often to ask when nothing is happening, and while something is.
const IDLE_MS = 5 * 60 * 1000;
const BUSY_MS = 1000;
// A restart takes a few seconds. Past this, say that it has not come back.
const RESTART_LIMIT_MS = 2 * 60 * 1000;

const DISMISSED_KEY = "livingroom.update.dismissed";
const INSTALLED_KEY = "livingroom.update.installed";

let status = null;
let watchers = 0;
let timer = null;
let loading = false;
let restartSince = 0;
let restartWarned = false;
const listeners = new Set();

function emit() {
  listeners.forEach((listener) => listener(status));
}

function busy(next) {
  return Boolean(next && (next.checking || next.phase || next.system?.running));
}

function schedule() {
  clearTimeout(timer);
  timer = null;
  if (watchers <= 0) return;
  timer = setTimeout(load, busy(status) ? BUSY_MS : IDLE_MS);
}

// accept takes a status from the server. A different running version means
// the server was updated, by this tab or by anyone else, and the page in
// this tab is the old dashboard. Load the new one.
function accept(next) {
  if (!next || typeof next !== "object") return;
  if (status && status.current && next.current && status.current !== next.current) {
    safeSetItem(INSTALLED_KEY, next.current);
    window.location.reload();
    return;
  }
  restartSince = 0;
  restartWarned = false;
  status = next;
  emit();
}

// The server goes away while it restarts into the new version. Keep showing
// that instead of an error, and keep asking until it answers.
function unreachable() {
  if (!status || (status.phase !== "installing" && status.phase !== "restarting")) return;
  if (status.phase !== "restarting") {
    status = { ...status, phase: "restarting", progress: 0 };
    emit();
  }
  if (!restartSince) restartSince = Date.now();
  if (!restartWarned && Date.now() - restartSince > RESTART_LIMIT_MS) {
    restartWarned = true;
    notify("The device hasn't come back after the update yet. Check that it's still plugged in.", {
      severity: "error",
      title: "Update",
    });
  }
}

async function load() {
  if (loading) return;
  loading = true;
  try {
    const res = await fetch(`${getApiUrl()}/api/update`, getFetchOptions());
    if (res.ok) accept(await res.json());
    else if (res.status >= 500) unreachable();
  } catch {
    unreachable();
  } finally {
    loading = false;
    schedule();
  }
}

async function post(path, fallback) {
  const res = await fetch(`${getApiUrl()}${path}`, getFetchOptions({ method: "POST" }));
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || fallback);
  accept(body);
  schedule();
  return body;
}

/** Ask GitHub for the latest release now. */
export function checkForUpdate() {
  status = status ? { ...status, checking: true } : status;
  emit();
  return post("/api/update/check", "Could not check for updates.");
}

/** Download and install the latest release. The server restarts at the end. */
export function installUpdate() {
  return post("/api/update/install", "Could not start the update.");
}

/** Run apt update and apt upgrade on the device. */
export function startSystemUpdate() {
  return post("/api/update/system", "Could not start the system update.");
}

/** "Later" on the popup: do not ask about this version again in this browser. */
export function dismissUpdate(version) {
  if (version) safeSetItem(DISMISSED_KEY, version);
}

export function isUpdateDismissed(version) {
  return Boolean(version) && safeGetItem(DISMISSED_KEY) === version;
}

/** The version this page was just reloaded into, once, after an update. */
export function takeInstalledVersion() {
  const version = safeGetItem(INSTALLED_KEY);
  if (version) safeRemoveItem(INSTALLED_KEY);
  return version || "";
}

/**
 * The server's update status, or null before the first answer. Mounting this
 * anywhere starts the polling; it stops when the last user unmounts.
 */
export function useUpdateStatus() {
  const [value, setValue] = useState(status);
  useEffect(() => {
    listeners.add(setValue);
    watchers += 1;
    setValue(status);
    if (watchers === 1) load();
    return () => {
      listeners.delete(setValue);
      watchers -= 1;
      if (watchers <= 0) {
        clearTimeout(timer);
        timer = null;
      }
    };
  }, []);
  return value;
}

/** "5 minutes ago" for a timestamp from the server. */
export function timeAgo(value) {
  const then = new Date(value).getTime();
  if (!Number.isFinite(then)) return "";
  const seconds = Math.max(0, Math.round((Date.now() - then) / 1000));
  if (seconds < 60) return "just now";
  const units = [
    [86400, "day"],
    [3600, "hour"],
    [60, "minute"],
  ];
  for (const [size, name] of units) {
    if (seconds >= size) {
      const count = Math.floor(seconds / size);
      return `${count} ${name}${count === 1 ? "" : "s"} ago`;
    }
  }
  return "just now";
}

/**
 * Release notes as lines to draw. GitHub writes them as Markdown; this keeps
 * the headings and bullets and drops the link noise around them.
 */
export function releaseNoteLines(notes) {
  return String(notes || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("<!--") && !/^\*\*Full Changelog\*\*/i.test(line))
    .map((line) =>
      /^#+\s/.test(line)
        ? { heading: true, text: line.replace(/^#+\s*/, "") }
        : {
            heading: false,
            bullet: /^[*-]\s+/.test(line),
            text: line.replace(/^[*-]\s+/, "").replace(/\s+by @\S+ in https?:\/\/\S+$/, ""),
          }
    );
}
