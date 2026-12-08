// What happens when the dashboard cannot be shown, so that nobody is left
// looking at an empty page.

import React from "react";

const RELOADED_KEY = "livingroom.reloadedAt";
const AGAIN_MS = 60000;

// An update replaces the dashboard's files. A page that was open before it
// asks for parts that are gone, and only has to be loaded again. If that was
// just done, it is not what is wrong.
//
// Each browser says in its own words that a part is gone: Chrome and Firefox,
// then Safari, which has two ways. The last is for a style sheet.
const GONE = /dynamically imported module|Importing a module script failed|valid JavaScript MIME type|Unable to preload CSS/;

function reloadForUpdate(err) {
  if (!GONE.test(String(err?.message || err))) return false;
  try {
    if (Date.now() - Number(sessionStorage.getItem(RELOADED_KEY)) < AGAIN_MS) return false;
    sessionStorage.setItem(RELOADED_KEY, String(Date.now()));
  } catch {
    // It cannot be remembered, so it might be done over and over.
    return false;
  }
  window.location.reload();
  return true;
}

// This stands beside the page's root and not in it, which is React's.
function showFailure(err) {
  if (document.getElementById("fatal-overlay") || reloadForUpdate(err)) return;
  const add = (parent, tag, style, text) => {
    const node = document.createElement(tag);
    node.style.cssText = style;
    node.textContent = text;
    return parent.appendChild(node);
  };
  const mono = "font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
  const overlay = add(document.body, "div", `position: fixed; inset: 0; z-index: 99999; overflow: auto; padding: 16px; background: #111; color: #fff; ${mono}`, "");
  overlay.id = "fatal-overlay";
  add(overlay, "div", "font-size: 18px; font-weight: 700; margin-bottom: 8px", "Living Room Cloud failed to load");
  add(overlay, "div", "opacity: 0.85; margin-bottom: 12px", "If this persists, try a hard refresh or clear the browser cache.");
  add(
    overlay,
    "pre",
    `white-space: pre-wrap; word-break: break-word; padding: 12px; border-radius: 8px; background: rgba(255, 255, 255, 0.06); ${mono}`,
    String(err?.stack || err?.message || err || "")
  );
}

// Once the dashboard shows, an error in some corner of it is for the console
// and not a reason to take it away. One that stops it from being drawn goes
// to the boundary below.
const beforeStart = (err) => {
  if (!document.getElementById("root")?.hasChildNodes()) showFailure(err);
};
window.addEventListener("error", (event) => beforeStart(event.error || event.message));
window.addEventListener("unhandledrejection", (event) => beforeStart(event.reason));

export class ErrorBoundary extends React.Component {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error) {
    console.error("💥 App error boundary caught:", error);
    showFailure(error);
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}
