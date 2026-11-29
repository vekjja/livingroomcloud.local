import { createContext, useCallback, useContext, useState } from "react";

// One toolbar view is open at a time on a phone. The same button closes it,
// and another button replaces it. Wider windows keep each view's own dialog.
export const ToolbarViewContext = createContext({
  active: null,
  isMobile: false,
  toggle: () => {},
  open: () => {},
  close: () => {},
});

export function useToolbarPanel(id) {
  const ctx = useContext(ToolbarViewContext);
  const [localOpen, setLocalOpen] = useState(false);
  const mobile = ctx.isMobile;
  const toggle = useCallback(() => {
    if (mobile) ctx.toggle(id);
    else setLocalOpen(true);
  }, [mobile, ctx.toggle, id]);
  const show = useCallback(() => {
    if (mobile) ctx.open(id);
    else setLocalOpen(true);
  }, [mobile, ctx.open, id]);
  const close = useCallback(() => {
    if (mobile) ctx.close(id);
    else setLocalOpen(false);
  }, [mobile, ctx.close, id]);
  return {
    open: mobile ? ctx.active === id : localOpen,
    docked: mobile,
    toggle,
    show,
    close,
  };
}
