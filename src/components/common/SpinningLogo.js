// The logo as a coin that turns while something loads. How fast it turns
// says how the loading goes: slowly while nothing has come yet, faster the
// nearer it is, a burst as it is done, and slowly again when it has taken
// long, as a bad connection does. Each turn also swells and eases a little,
// so it looks like work and not like a clock.

import React, { useEffect, useId, useRef } from "react";
import { Box } from "@mui/material";
import { darken, lighten, useTheme } from "@mui/material/styles";
import { LOGO } from "./logoPaths";

// Turns a second. Something that turns more than three times a second is a
// danger to some people unless it is small, so this stays under that.
const SLOWEST = 0.55;
const WAITING = 0.8;
const STEADY = 1.5;
const NEAREST = 2.6;
const LEAVING = 3;

// How long loading goes at its usual pace before it counts as slow, and how
// long it then takes to slow down.
const PATIENCE_S = 8;
const TIRING_S = 10;
// One swell and ease takes this long, and is this much of the pace.
const BREATH_S = 1.7;
const BREATH = 0.22;

// The coin has this many layers, and is this thick for its width.
const LAYERS = 7;
const THICK = 0.1;

const between = (value, low, high) => Math.max(low, Math.min(high, value));

/**
 * paceAt is how many turns a second the coin wants to make.
 * @param {number|null} near - From 0 to 1, how near it is to done, or null when that is not known.
 * @param {number} seconds - How long it has turned.
 * @param {boolean} leaving - It is done.
 */
export function paceAt(near, seconds, leaving) {
  if (leaving) return LEAVING;
  // It winds up from a slow start, so that it is seen to begin.
  const start = between(seconds / 1.2, 0, 1);
  const tired = between((seconds - PATIENCE_S) / TIRING_S, 0, 1);
  if (near == null) return WAITING + (STEADY - WAITING) * start - (STEADY - SLOWEST) * tired;
  const known = WAITING + (NEAREST - WAITING) * between(near, 0, 1);
  // What has not moved for long is slow, however near it is.
  return (WAITING + (known - WAITING) * start) * (1 - 0.5 * tired);
}

/**
 * SpinningLogo is the logo, turning.
 * @param {Object} props
 * @param {number} [props.size] - Its width in pixels.
 * @param {number|null} [props.near] - From 0 to 1, how near the loading is to done. Left out, it goes by how long it has taken.
 * @param {boolean} [props.leaving] - It is done: one burst, as it is put away.
 */
export default function SpinningLogo({ size = 40, near = null, leaving = false }) {
  const id = useId().replace(/\W/g, "");
  const { main } = useTheme().palette.primary;
  const coinRef = useRef(null);
  // What the frames read, so that a new value does not start the turning over.
  const now = useRef({ near, leaving });
  now.current = { near, leaving };

  useEffect(() => {
    // Somebody who has asked for less motion has a logo that does not turn.
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return undefined;
    const turning = coinRef.current?.getAnimations?.()[0];
    if (!turning) return undefined;
    const began = performance.now();
    let pace = SLOWEST;
    let frame = 0;
    const step = (time) => {
      const seconds = (time - began) / 1000;
      const want = paceAt(now.current.near, seconds, now.current.leaving);
      // It comes up to a new pace over a moment, and to the last burst at once.
      pace += (want - pace) * (now.current.leaving ? 0.25 : 0.06);
      const breath = now.current.leaving ? 1 : 1 + BREATH * Math.sin((seconds / BREATH_S) * 2 * Math.PI);
      turning.playbackRate = Math.max(0.05, pace * breath);
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, []);

  const deep = size * THICK;
  const edge = darken(main, 0.55);
  return (
    <Box role="status" aria-label="Loading" sx={{ width: size, height: size, flex: "0 0 auto", perspective: `${size * 5}px` }}>
      <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden="true">
        <defs>
          <linearGradient id={`${id}s`} x1="180" y1="100" x2="300" y2="400" gradientUnits="userSpaceOnUse">
            <stop stopColor={lighten(main, 0.65)} />
            <stop offset=".45" stopColor={main} />
            <stop offset="1" stopColor={darken(main, 0.35)} />
          </linearGradient>
          <path id={`${id}c`} d={LOGO} fillRule="evenodd" />
        </defs>
      </svg>
      <Box
        ref={coinRef}
        aria-hidden="true"
        sx={{
          position: "relative",
          width: "100%",
          height: "100%",
          transformStyle: "preserve-3d",
          willChange: "transform",
          "@keyframes logo-turn": { from: { transform: "rotateX(-6deg) rotateY(-20deg)" }, to: { transform: "rotateX(-6deg) rotateY(340deg)" } },
          // One turn a second, which the frames above make faster and slower.
          animation: "logo-turn 1s linear infinite",
          "& > svg": { position: "absolute", inset: 0, width: "100%", height: "100%" },
          "@media (prefers-reduced-motion: reduce)": {
            "@keyframes logo-wait": { "0%, 100%": { opacity: 1 }, "50%": { opacity: 0.45 } },
            animation: "logo-wait 1.8s ease-in-out infinite",
            transform: "none",
          },
        }}
      >
        {Array.from({ length: LAYERS }, (_, layer) => {
          const face = layer === 0 || layer === LAYERS - 1;
          const z = (layer / (LAYERS - 1) - 0.5) * deep;
          return (
            <svg key={layer} viewBox="22 13 468 468" style={{ transform: `translateZ(${z.toFixed(2)}px)` }}>
              <use href={`#${id}c`} fill={face ? `url(#${id}s)` : edge} />
            </svg>
          );
        })}
      </Box>
    </Box>
  );
}
