import { startTransition, useEffect, useState } from "react";

// How many of a long list are drawn to begin with, and how many more each
// time the end of what is drawn comes near. A small part at a time: drawing
// one must fit between two frames of a scroll on a phone.
const FIRST = 60;
const MORE = 30;

// How far each list has grown, by its name, so that coming back to one finds
// it as long as it was left, and at the place it was left.
const grown = new Map();

/**
 * useGrowingList draws a long list a part at a time. A shelf of hundreds of
 * posters is a lot for a phone to lay out and to hold the pictures of, and
 * nobody sees more than a dozen at once.
 * @param {string} name - Which list it is. Another name starts another list.
 * @param {number} total - How many there are.
 * @returns {{count: number, end: Function}} How many to draw, and a ref for
 *   the element after them, which says when the end comes near. It is not
 *   needed once `count` is `total`.
 */
export function useGrowingList(name, total) {
  const [, redraw] = useState(0);
  // Kept as state: the element may be drawn later than this is first run.
  const [node, end] = useState(null);
  // Without a way to see the end coming, the whole list is drawn.
  const all = typeof IntersectionObserver === "undefined";
  const count = all ? total : Math.min(total, Math.max(FIRST, grown.get(name) || 0));

  useEffect(() => {
    if (!node || count >= total) return undefined;
    // Watching anew after each part: the end may still be near.
    const watch = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      if (grown.size > 64) grown.clear();
      grown.set(name, count + MORE);
      // Between the frames of the scroll, not in the way of one.
      startTransition(() => redraw((n) => n + 1));
    });
    watch.observe(node);
    return () => watch.disconnect();
  }, [node, name, count, total]);

  return { count, end };
}
