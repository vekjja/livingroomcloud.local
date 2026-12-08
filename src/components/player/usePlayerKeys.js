import { useEffect } from "react";
import { useEvent } from "../../utils/useEvent";
import { pressKey } from "./PlayerControls";

/**
 * usePlayerKeys has a player listen to the keys of its whole window, as a
 * window that was just opened or clicked has the keyboard itself.
 * @param {{current: Element}} ref - Something in the window.
 * @param {(event: Event) => Object} controls - What each key does, for pressKey.
 * @param {() => void} [onPressed] - A key did something.
 */
export function usePlayerKeys(ref, controls, onPressed) {
  const press = useEvent((event) => {
    if (pressKey(event, controls(event))) onPressed?.();
  });
  useEffect(() => {
    const node = ref.current?.closest("[data-module-key]") || ref.current;
    if (!node) return undefined;
    node.addEventListener("keydown", press);
    return () => node.removeEventListener("keydown", press);
  }, [ref, press]);
}
