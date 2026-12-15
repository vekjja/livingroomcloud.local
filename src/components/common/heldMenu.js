// A card's menu opens by a long press, as on a phone, and by a right click,
// as on a computer. Either presses the card's own menu button, so the menu is
// the same one and opens from the same place. A touch screen then needs no
// button on every poster.

import { useEffect } from "react";

const CARDS = ".lib-card, .lib-episode, .mu-card, .song";
const MENUS = ".lib-menu, .mu-menu, .song-more";
const HOLD_MS = 450;
// A finger that moves this far is scrolling.
const SLACK = 10;

const menuOf = (target) => target.closest?.(CARDS)?.querySelector(MENUS) || null;

/**
 * useHeldMenu listens in `ref` for long presses and right clicks on cards.
 * @param {{current: Element}} ref - What the cards are in.
 */
export function useHeldMenu(ref) {
  useEffect(() => {
    const node = ref.current;
    if (!node) return undefined;
    let timer = 0;
    let start = null;
    // The press that opened a menu is not also a press on the card.
    let held = false;
    let heldAt = 0;
    const drop = () => {
      clearTimeout(timer);
      timer = 0;
      start = null;
    };
    const open = (button) => {
      held = true;
      heldAt = Date.now();
      navigator.vibrate?.(10);
      button.click();
    };
    const down = (event) => {
      drop();
      held = false;
      if (event.pointerType === "mouse" || !event.isPrimary) return;
      const button = menuOf(event.target);
      // A press on a button of the card, such as play, is for that button.
      if (!button || event.target.closest("button:not(.lib-press):not(.mu-press):not(.song-press)")) return;
      start = { x: event.clientX, y: event.clientY };
      timer = setTimeout(() => {
        drop();
        open(button);
      }, HOLD_MS);
    };
    const move = (event) => {
      if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > SLACK) drop();
    };
    const click = (event) => {
      if (!held || event.target.closest(MENUS)) return;
      held = false;
      event.preventDefault();
      event.stopPropagation();
    };
    const context = (event) => {
      const button = menuOf(event.target);
      if (!button) return;
      event.preventDefault();
      drop();
      // A phone that has just opened it by the long press says so again here.
      if (Date.now() - heldAt > 1000) open(button);
      // A right click is let go at once, and is not a press on the card.
      if (event.pointerType === "mouse" || event.button === 2) held = false;
    };
    node.addEventListener("pointerdown", down);
    node.addEventListener("pointermove", move);
    node.addEventListener("pointerup", drop);
    node.addEventListener("pointercancel", drop);
    node.addEventListener("scroll", drop, { passive: true, capture: true });
    node.addEventListener("click", click, true);
    node.addEventListener("contextmenu", context);
    return () => {
      drop();
      node.removeEventListener("pointerdown", down);
      node.removeEventListener("pointermove", move);
      node.removeEventListener("pointerup", drop);
      node.removeEventListener("pointercancel", drop);
      node.removeEventListener("scroll", drop, { capture: true });
      node.removeEventListener("click", click, true);
      node.removeEventListener("contextmenu", context);
    };
  }, [ref]);
}
