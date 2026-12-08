import { useEffect } from "react";
import { useEvent } from "./useEvent";

/**
 * createRequest passes something from one app to another, such as what to
 * search for. An app that is not open yet gets it when it opens.
 */
export function createRequest() {
  let waiting = null;
  const listeners = new Set();
  return {
    send(value) {
      if (listeners.size) listeners.forEach((listener) => listener(value));
      else waiting = { value };
    },
    /** receive calls `listener` with what waits and with all that follows. It returns a function that stops that. */
    receive(listener) {
      listeners.add(listener);
      if (waiting) {
        const { value } = waiting;
        waiting = null;
        listener(value);
      }
      return () => listeners.delete(listener);
    },
  };
}

/** useRequest has a component answer the requests of a createRequest. */
export function useRequest(request, onRequest) {
  const answer = useEvent(onRequest);
  useEffect(() => request.receive(answer), [request, answer]);
}
