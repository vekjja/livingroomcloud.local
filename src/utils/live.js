// State that lives outside a component: values several parts of the
// dashboard share, and lists from the server that are kept up to date.

import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from "react";

/**
 * createStore holds one shared value. `use` is a hook that reads it and
 * renders again when `set` gives it a different one.
 */
export function createStore(initial) {
  let value = initial;
  const listeners = new Set();
  const get = () => value;
  const subscribe = (listener) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };
  const useValue = () => useSyncExternalStore(subscribe, get, get);
  return {
    get,
    subscribe,
    set(next) {
      if (Object.is(next, value)) return;
      value = next;
      listeners.forEach((listener) => listener());
    },
    use: useValue,
  };
}

/**
 * steady returns a function that answers with the object it gave last time
 * when the new one says the same. Whoever holds it then has nothing to
 * render. It is for small answers that are asked for often.
 */
export function steady() {
  let known;
  let text;
  return (next) => {
    const now = JSON.stringify(next);
    if (now !== text) {
      text = now;
      known = next;
    }
    return known;
  };
}

const hidden = () => typeof document !== "undefined" && document.hidden;

/**
 * createLive keeps one answer from the server current for everybody who
 * watches it. However many watch, there is one request, made as often as the
 * most eager of them asks. The next one is timed from the end of the last, so
 * a slow device is never asked twice at once, and a tab in the background
 * asks for nothing until it is looked at again.
 * @param {() => Promise<any>} read - Asks the server.
 */
export function createLive(read) {
  const watchers = new Set();
  let timer = 0;
  let last = null; // { data, at }
  let asking = null;
  let following = null;

  const schedule = () => {
    clearTimeout(timer);
    if (asking || !watchers.size || hidden()) return;
    const every = Math.min(...[...watchers].map((watcher) => watcher.every));
    const due = last ? last.at + every - performance.now() : 0;
    // Infinity is somebody who only wanted it once.
    if (due < Infinity) timer = setTimeout(() => ask().catch(() => {}), Math.max(0, due));
  };

  const ask = () => {
    if (asking) return asking;
    clearTimeout(timer);
    const settle = (data, failure) => {
      asking = null;
      last = { data: failure ? last?.data : data, at: performance.now(), failure };
      [...watchers].forEach((watcher) => (failure ? watcher.onError?.(failure) : watcher.onData?.(data)));
      schedule();
    };
    asking = read().then(
      (data) => {
        settle(data);
        return data;
      },
      (err) => {
        settle(undefined, err);
        throw err;
      }
    );
    return asking;
  };

  const onVisible = () => {
    if (hidden()) clearTimeout(timer);
    else schedule();
  };

  return {
    /** watch is told of every answer until the function it returns is called. */
    watch(watcher) {
      if (!watchers.size) document.addEventListener("visibilitychange", onVisible);
      watchers.add(watcher);
      // What is already known is shown at once, and renewed if it is old.
      if (last?.data !== undefined && !last.failure) watcher.onData?.(last.data);
      schedule();
      return () => {
        watchers.delete(watcher);
        if (watchers.size) return;
        clearTimeout(timer);
        document.removeEventListener("visibilitychange", onVisible);
        // Nobody keeps this current, so the next to look starts afresh. One
        // that only changes how often it asks is back before this runs.
        setTimeout(() => {
          if (!watchers.size) last = null;
        }, 0);
      };
    },
    /** get answers with the list being kept current, or asks when nobody keeps it. */
    get: () => (watchers.size && last && !last.failure ? Promise.resolve(last.data) : ask()),
    /**
     * refresh asks now, after something was changed. A request already on its
     * way may have been answered before the change, so it does not count.
     */
    refresh() {
      if (!asking) return ask();
      if (!following) {
        following = asking
          .catch(() => {})
          .then(() => {
            following = null;
            return ask();
          });
      }
      return following;
    },
  };
}

/**
 * useLive watches a createLive while `enabled`.
 * @param {{every: number, enabled?: boolean, onData: Function, onError?: Function}} options
 *   every is in milliseconds. Infinity asks once. onData can be given the
 *   same answer more than once.
 */
export function useLive(live, { every, enabled = true, onData, onError }) {
  const handlers = useRef(null);
  handlers.current = { onData, onError };
  useEffect(() => {
    if (!enabled) return undefined;
    return live.watch({
      every,
      onData: (data) => handlers.current.onData?.(data),
      onError: (err) => handlers.current.onError?.(err),
    });
  }, [live, every, enabled]);
}

/**
 * usePoll is useLive for an answer only one component wants. A change of
 * `key` is a different question, and starts again. Returns a function that
 * asks now.
 */
export function usePoll(read, { key = "", ...options }) {
  const latest = useRef(read);
  latest.current = read;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const live = useMemo(() => createLive(() => latest.current()), [key]);
  useLive(live, options);
  return useCallback(() => live.refresh(), [live]);
}
