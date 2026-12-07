import { useCallback, useRef } from "react";

/**
 * useEvent wraps a handler that is made again at every render, so that what
 * it is given to sees one function that never changes and always does what
 * the latest one does. It is for events, and not to be called while drawing.
 */
export function useEvent(handler) {
  const latest = useRef(handler);
  latest.current = handler;
  return useCallback((...args) => latest.current(...args), []);
}
