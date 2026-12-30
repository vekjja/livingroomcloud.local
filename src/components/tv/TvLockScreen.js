/**
 * The TV's remote on a phone's lock screen, and on a computer in the window it
 * was popped out to.
 *
 * While the TV plays and nothing plays in this browser, the phone's own
 * media controls show what is on the TV, and their buttons steer it: on the
 * lock screen, in the notification shade, and on a headset. It draws
 * nothing on the page.
 *
 * A phone shows those controls only for a page that is playing something,
 * so the page plays a sound with nothing in it for as long as the TV plays.
 * That is also why a computer only has this while the remote is popped out: the
 * same sound takes the media keys away from whatever else is playing. The
 * buttons on that window come from the same place as those keys.
 */

import { useEffect, useRef } from "react";
import { tvSession } from "../modules/movie/mediaSession";
import { whereOn } from "../../utils/cast";
import { onTvPress, remoteOut, tvControl, useTvStatus } from "../../utils/tv";
import { playQuietSound, unlockQuietSound } from "./quietSound";
import { useTvMedia } from "./tvMedia";

const SKIP_SECONDS = 10;

function handheld() {
  if (typeof window === "undefined" || typeof navigator === "undefined") return false;
  if (!("mediaSession" in navigator)) return false;
  return Boolean(window.matchMedia?.("(pointer: coarse)").matches);
}

/**
 * @param {object} props
 * @param {boolean} props.localPlaying music or a video is playing in this
 *   browser, and the phone's controls belong to that
 */
export default function TvLockScreen({ localPlaying }) {
  const status = useTvStatus();
  const shown = useTvMedia(status);
  const phone = useRef(handheld()).current;

  const onTv = Boolean(status?.available && status.kind);
  const poppedOut = remoteOut.use();
  const active = (phone || poppedOut) && onTv && !localPlaying;
  const paused = Boolean(status?.paused);
  const where = whereOn(status);
  const duration = Number(status?.duration) || 0;
  const position = Number(status?.position) || 0;
  const speed = Number(status?.speed) || 1;
  const several = (status?.count || 0) > 1;

  // Where the TV was when it was last heard from, and when that was. The
  // page asks less often while the phone is locked, so a skip works out
  // where the TV has got to since.
  const heard = useRef({ position: 0, duration: 0, paused: true, speed: 1, at: 0 });
  heard.current = { position, duration, paused, speed, at: Date.now() };
  const now = () => {
    const last = heard.current;
    const moved = last.paused ? 0 : ((Date.now() - last.at) / 1000) * last.speed;
    const at = last.position + moved;
    return last.duration > 0 ? Math.min(last.duration, at) : at;
  };

  // The sound may only start from a tap. A tap on anything that steers the
  // TV is that tap.
  useEffect(() => (phone ? onTvPress(unlockQuietSound) : undefined), [phone]);

  useEffect(() => {
    if (!active) return undefined;
    tvSession.hold();
    return () => {
      tvSession.release();
      playQuietSound(false);
    };
  }, [active]);

  useEffect(() => {
    if (active) playQuietSound(!paused);
  }, [active, paused]);

  const title = shown?.title || "";
  const detail = shown?.detail || "";
  const art = shown?.art || "";
  useEffect(() => {
    if (active) tvSession.describe({ title, subtitle: detail, album: where, artwork: art });
  }, [active, title, detail, art, where]);

  useEffect(() => {
    if (active) tvSession.state(paused ? "paused" : "playing");
  }, [active, paused]);

  useEffect(() => {
    if (active) tvSession.position(duration, position, speed);
  }, [active, duration, position, speed]);

  useEffect(() => {
    if (!active) return;
    const press = (action, value) => tvControl(action, value).catch(() => {});
    const seek = (seconds) => {
      const total = heard.current.duration;
      press("seek", Math.max(0, total > 0 ? Math.min(total, seconds) : seconds));
    };
    tvSession.bind({
      // The sound follows at once, so the lock screen's button changes
      // without waiting for the TV to answer.
      play: () => {
        playQuietSound(true);
        press("resume");
      },
      pause: () => {
        playQuietSound(false);
        press("pause");
      },
      stop: () => press("stop"),
      seekbackward: (details) => seek(now() - (details?.seekOffset || SKIP_SECONDS)),
      seekforward: (details) => seek(now() + (details?.seekOffset || SKIP_SECONDS)),
      seekto: (details) => {
        if (Number.isFinite(details?.seekTime)) seek(details.seekTime);
      },
      previoustrack: several ? () => press("previous") : null,
      nexttrack: several ? () => press("next") : null,
    });
  }, [active, several]);

  return null;
}
