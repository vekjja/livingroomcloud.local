import { useCallback, useLayoutEffect, useMemo, useRef } from "react";

/**
 * usePageTops remembers how far down the pages of a library are. One that is
 * opened starts at its top, and going back, or back to the app, finds the page
 * where it was left. A page that is hidden meanwhile forgets that by itself.
 * @param {boolean} hidden - The app is put away.
 * @param {number} depth - How many pages are open over the first.
 * @param {string} page - Which page it is.
 * @returns {{ref: Object, onScroll: Function, start: (depth: number) => void, reset: () => void}}
 *   `ref` and `onScroll` are for what scrolls.
 */
export function usePageTops(hidden, depth, page) {
  const ref = useRef(null);
  const tops = useRef([]);
  const at = useRef(depth);
  at.current = depth;
  const onScroll = useCallback(({ currentTarget }) => {
    if (currentTarget.clientHeight) tops.current[at.current] = currentTarget.scrollTop;
  }, []);
  useLayoutEffect(() => {
    if (ref.current && !hidden) ref.current.scrollTop = tops.current[depth] || 0;
  }, [hidden, depth, page]);
  return useMemo(
    () => ({
      ref,
      onScroll,
      start: (next) => {
        tops.current[next] = 0;
      },
      reset: () => {
        tops.current = [];
        ref.current?.scrollTo({ top: 0, behavior: "smooth" });
      },
    }),
    [onScroll]
  );
}
