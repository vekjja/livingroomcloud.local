import { useEffect, useRef, useState } from "react";
import { createStore } from "../../utils/live";
import { tvPress } from "../../utils/tv";

const SKIP_SECONDS = 10;
// How often a dragged volume slider is sent.
const VOLUME_EVERY_MS = 200;
// How long the bar and the slider show what was just asked for, until the
// TV reports it back.
const HOLD_MS = 1500;

// How often the clock below moves on.
const TICK_MS = 250;

/**
 * useTvClock is where the TV is, in seconds, as a store. The TV says where it
 * is once a second, and the lyrics want it finer than that, so between two
 * answers the clock runs on by itself. `status` is what useTvStatus returns,
 * or null to leave it at rest.
 */
export function useTvClock(status) {
  const [clock] = useState(() => createStore(0));
  const position = Number(status?.position) || 0;
  const speed = Number(status?.speed) || 1;
  const moving = Boolean(status?.kind) && !status.paused && !status.loading;
  useEffect(() => {
    clock.set(position);
    if (!moving) return undefined;
    const from = performance.now();
    const timer = setInterval(() => clock.set(position + ((performance.now() - from) / 1000) * speed), TICK_MS);
    return () => clearInterval(timer);
  }, [clock, position, speed, moving]);
  return clock;
}

/**
 * What the remote shows of the TV's clock and volume, and the moves that
 * change them. `status` is what useTvStatus returns, and may be null.
 */
export function useTvControls(status) {
  const [scrub, setScrub] = useState(null);
  const [level, setLevel] = useState(null);
  const scrubTimer = useRef(0);
  const levelTimer = useRef(0);
  const sendTimer = useRef(0);
  const pending = useRef(null);
  const mutedRef = useRef(false);
  mutedRef.current = Boolean(status?.muted);

  useEffect(
    () => () => {
      clearTimeout(scrubTimer.current);
      clearTimeout(levelTimer.current);
      clearTimeout(sendTimer.current);
    },
    []
  );

  const duration = Number(status?.duration) || 0;
  const position = scrub != null ? scrub : Math.min(Number(status?.position) || 0, duration || Infinity);
  const seekable = duration > 0 && !status?.loading;
  const volume = level != null ? level : Number(status?.volume) || 0;

  // The bar follows the thumb while it is dragged.
  const scrubTo = (seconds) => {
    clearTimeout(scrubTimer.current);
    setScrub(seconds);
  };

  // The bar shows where the thumb was let go until the TV reports from there.
  const seekTo = (seconds) => {
    const target = Math.max(0, Math.min(duration || seconds, seconds));
    setScrub(target);
    clearTimeout(scrubTimer.current);
    scrubTimer.current = setTimeout(() => setScrub(null), HOLD_MS);
    tvPress("seek", target);
  };

  const skip = (direction) => seekTo(position + direction * SKIP_SECONDS);

  // Dragging the slider sends the volume a few times a second, and always
  // the place where it stops.
  const sendVolume = () => {
    sendTimer.current = 0;
    const next = pending.current;
    if (next == null) return;
    pending.current = null;
    tvPress("volume", next);
    if (next > 0 && mutedRef.current) tvPress("mute", false);
    sendTimer.current = setTimeout(sendVolume, VOLUME_EVERY_MS);
  };
  const changeVolume = (value) => {
    const next = Math.max(0, Math.min(1, Number(value) || 0));
    setLevel(next);
    clearTimeout(levelTimer.current);
    levelTimer.current = setTimeout(() => setLevel(null), HOLD_MS);
    pending.current = next;
    if (!sendTimer.current) sendVolume();
  };

  const toggleMute = () => tvPress("mute", !mutedRef.current);

  return { duration, position, seekable, volume, scrubTo, seekTo, skip, changeVolume, toggleMute };
}
