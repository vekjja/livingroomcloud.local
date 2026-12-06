import { createContext, useCallback, useContext, useEffect, useState } from "react";

// One toolbar view is open at a time. The same button closes it, and
// another button replaces it. On a phone a view is a sheet docked under the
// toolbar; on a wider screen it is a dialog, and the toolbar stays above it
// and usable.
//
// A click anywhere outside the view closes it: on the dimmed page around a
// dialog, and on an empty part of the header, the toolbar, or the TV remote,
// which stay above it. Those carry data-app-chrome. Their buttons, sliders,
// and menus keep doing what they do.
export const CHROME = "data-app-chrome";

// What in the header, the toolbar, or the remote is a control, not space.
const CONTROLS = [
  "button",
  "a[href]",
  "input",
  "select",
  "textarea",
  "label",
  "[role='button']",
  "[role='slider']",
  "[role='menuitem']",
  "[role='tab']",
  "[contenteditable='true']",
  ".MuiSlider-root",
].join(",");

/** emptyChromeClick says whether a click landed on a bare part of the header, toolbar, or remote. */
export function emptyChromeClick(target) {
  if (!target || typeof target.closest !== "function") return false;
  return Boolean(target.closest(`[${CHROME}]`)) && !target.closest(CONTROLS);
}
export const ToolbarViewContext = createContext({
  active: null,
  isMobile: false,
  toggle: () => {},
  open: () => {},
  close: () => {},
});

export function useToolbarPanel(id) {
  const ctx = useContext(ToolbarViewContext);
  const toggle = useCallback(() => ctx.toggle(id), [ctx.toggle, id]);
  const show = useCallback(() => ctx.open(id), [ctx.open, id]);
  const close = useCallback(() => ctx.close(id), [ctx.close, id]);
  return {
    open: ctx.active === id,
    docked: ctx.isMobile,
    toggle,
    show,
    close,
  };
}

// Which toolbar view is open, for the rest of the page: a card under an open
// view is out of sight, and the music player in its own view is in sight
// only while that view is open.
let openView = null;
const viewListeners = new Set();

/** announceToolbarView is told by the toolbar which view is open, or null. */
export function announceToolbarView(id) {
  const next = id || null;
  if (next === openView) return;
  openView = next;
  viewListeners.forEach((listener) => listener(openView));
}

/** useOpenToolbarView is the id of the open toolbar view, or null. */
export function useOpenToolbarView() {
  const [view, setView] = useState(openView);
  useEffect(() => {
    viewListeners.add(setView);
    setView(openView);
    return () => {
      viewListeners.delete(setView);
    };
  }, []);
  return view;
}
