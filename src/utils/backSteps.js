import { useEffect, useRef } from "react";
import { useEvent } from "./useEvent";

// The browser's own Back, which on a phone is a button or a swipe from the
// edge, goes back in the app where the app has somewhere to go back to. The
// app has no addresses of its own, so each step it is deep is an entry in the
// browser's history that says how deep, and Back then lands on the one before.

const depthOf = (state) => Number(state?.livingroomDepth) || 0;

/**
 * useBackSteps keeps the browser's history as deep as the app is.
 * @param {number} depth - How many steps back there are, such as pages open over one another.
 * @param {(steps: number) => void} onBack - Back was pressed: go back this many steps.
 */
export function useBackSteps(depth, onBack) {
  // How deep the history is. A page that was loaded again is where it was.
  const made = useRef(depthOf(window.history.state));
  const back = useEvent(onBack);

  useEffect(() => {
    const pop = (event) => {
      const at = depthOf(event.state);
      const steps = made.current - at;
      made.current = at;
      // Forward is no step back, and a step the app took itself is known.
      if (steps > 0) back(steps);
    };
    window.addEventListener("popstate", pop);
    return () => window.removeEventListener("popstate", pop);
  }, [back]);

  useEffect(() => {
    const before = made.current;
    if (depth === before) return;
    made.current = depth;
    if (depth < before) {
      window.history.go(depth - before);
      return;
    }
    for (let step = before + 1; step <= depth; step += 1) window.history.pushState({ livingroomDepth: step }, "");
  }, [depth]);
}
