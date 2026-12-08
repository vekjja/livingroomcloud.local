import { useEffect } from "react";
import { useEvent } from "../../utils/useEvent";

// How far a finger goes before it is a swipe, and how far it has to pull.
const STARTS = 10;
const ENOUGH = 110;
// Or shorter, and this many pixels in a millisecond.
const FLICK = 0.5;
const FLICK_ENOUGH = 40;

const OWN = "button, a, input, [role='slider'], .MuiSlider-root";

/**
 * useSwipeAway lets a player on a phone be pulled down and away, by its title
 * bar or by whatever is marked data-swipe. It follows the finger, and goes back
 * when that did not go far enough.
 * @param {{current: Element}} cardRef
 * @param {boolean} enabled
 * @param {() => void} onAway
 */
export function useSwipeAway(cardRef, enabled, onAway) {
  const away = useEvent(onAway);
  useEffect(() => {
    const card = cardRef.current;
    if (!enabled || !card) return undefined;
    let start = null;
    let pulled = 0;
    let timer = 0;

    const look = (transition, transform) => {
      card.style.transition = transition;
      card.style.transform = transform;
    };
    const down = (event) => {
      const { target, touches, timeStamp } = event;
      const mine = touches.length === 1 && !document.fullscreenElement && target.closest(".window-titlebar, [data-swipe]") && !target.closest(OWN);
      start = mine && !timer ? { x: touches[0].clientX, y: touches[0].clientY, at: timeStamp } : null;
      pulled = 0;
    };
    const move = (event) => {
      if (!start) return;
      const dx = Math.abs(event.touches[0].clientX - start.x);
      const dy = event.touches[0].clientY - start.y;
      if (!pulled && (dx > STARTS || dy < -STARTS)) {
        start = null;
        return;
      }
      if (!pulled && dy < STARTS) return;
      pulled = Math.max(1, dy - STARTS);
      look("none", `translateY(${pulled}px)`);
    };
    const up = (event) => {
      if (!start || !pulled) return;
      const flicked = pulled > FLICK_ENOUGH && pulled / (event.timeStamp - start.at) > FLICK;
      const goes = event.type === "touchend" && (pulled > ENOUGH || flicked);
      start = null;
      look(`transform ${goes ? "160ms ease-in" : "200ms ease-out"}`, goes ? "translateY(100%)" : "translateY(0)");
      timer = setTimeout(
        () => {
          timer = 0;
          if (goes) away();
          look("", "");
        },
        goes ? 160 : 200
      );
    };

    const passive = { passive: true };
    card.addEventListener("touchstart", down, passive);
    card.addEventListener("touchmove", move, passive);
    card.addEventListener("touchend", up);
    card.addEventListener("touchcancel", up);
    return () => {
      clearTimeout(timer);
      look("", "");
      card.removeEventListener("touchstart", down);
      card.removeEventListener("touchmove", move);
      card.removeEventListener("touchend", up);
      card.removeEventListener("touchcancel", up);
    };
  }, [cardRef, enabled, away]);
}
