import { createContext, useCallback, useContext } from "react";

// One toolbar view is open at a time. The same button closes it, and
// another button replaces it. On a phone a view is a sheet docked under the
// toolbar; on a wider screen it is a dialog, and the toolbar stays above it
// and usable.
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
