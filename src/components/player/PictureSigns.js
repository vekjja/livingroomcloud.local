// What any player of films shows over the picture.

import React, { useEffect, useState } from "react";
import { Box, Typography } from "@mui/material";
import ErrorOutlineRoundedIcon from "@mui/icons-material/ErrorOutlineRounded";
import Forward10RoundedIcon from "@mui/icons-material/Forward10Rounded";
import PlayArrowRoundedIcon from "@mui/icons-material/PlayArrowRounded";
import Replay10RoundedIcon from "@mui/icons-material/Replay10Rounded";
import ReplayRoundedIcon from "@mui/icons-material/ReplayRounded";
import SpinningLogo from "../common/SpinningLogo";

export const SHORT = "@container (max-height: 200px)";

export const badgeSx = {
  width: 72,
  height: 72,
  borderRadius: "50%",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  color: "#fff",
  bgcolor: "rgba(0,0,0,0.55)",
  backdropFilter: "blur(6px)",
  [SHORT]: { width: 48, height: 48, "& svg": { fontSize: 28 } },
};

export const mainSx = { color: "#fff", fontSize: "0.9375rem", fontWeight: 700 };
export const hintSx = { color: "rgba(255,255,255,0.65)", fontSize: "0.8125rem", maxWidth: 460 };

// A click on one of these is not a click on the video under it.
const keep = (event) => event.stopPropagation();
export const ownClicks = { onClick: keep, onDoubleClick: keep };

/** Center puts its content in the middle of the picture. A click goes through it to the picture. */
export function Center({ sx, ...props }) {
  return (
    <Box
      sx={{
        position: "absolute",
        inset: 0,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: 1,
        px: 2,
        textAlign: "center",
        pointerEvents: "none",
        ...sx,
      }}
      {...props}
    />
  );
}

/** Why it does not play. */
export function PlayerError({ children }) {
  return (
    <Center>
      <ErrorOutlineRoundedIcon sx={{ fontSize: 40, color: "error.main" }} />
      <Typography sx={mainSx}>{children}</Typography>
      <Typography sx={hintSx}>Press play to try again</Typography>
    </Center>
  );
}

// How long the logo takes to leave once what it waited for is there.
const LEAVE_MS = 380;

// How near a video is to playing, from 0 to 1: what the browser says it has of
// it, and how much is loaded ahead of where it is.
function nearOf(video) {
  if (!video) return null;
  let ahead = 0;
  for (let i = 0; i < video.buffered.length; i += 1) {
    if (video.buffered.start(i) <= video.currentTime + 0.25 && video.buffered.end(i) > video.currentTime) ahead = video.buffered.end(i) - video.currentTime;
  }
  return Math.min(1, video.readyState * 0.2 + (Math.min(ahead, 2) / 2) * 0.4);
}

/**
 * Waiting is the logo, turning over the picture while a video loads. It turns
 * faster the nearer the video is to playing, and leaves with a burst when it
 * does (see SpinningLogo).
 * @param {Object} props
 * @param {boolean} [props.show] - There is something to wait for.
 * @param {{current: HTMLVideoElement}} [props.videoRef] - The video, to see how near it is. Without it, it goes by how long it has taken.
 */
export function Waiting({ show = true, videoRef }) {
  // "in" while it waits, "out" while it leaves, and "gone".
  const [phase, setPhase] = useState(show ? "in" : "gone");
  const [near, setNear] = useState(null);
  useEffect(() => {
    if (show) {
      setPhase("in");
      return undefined;
    }
    setPhase((now) => (now === "in" ? "out" : now));
    const timer = setTimeout(() => setPhase("gone"), LEAVE_MS);
    return () => clearTimeout(timer);
  }, [show]);
  useEffect(() => {
    if (!show || !videoRef) return undefined;
    // In tenths, so that it is drawn again only when it has moved.
    const look = () => setNear(Math.round(nearOf(videoRef.current) * 10) / 10);
    look();
    const timer = setInterval(look, 200);
    return () => clearInterval(timer);
  }, [show, videoRef]);
  if (phase === "gone") return null;
  const leaving = phase === "out";
  return (
    <Center>
      <Box
        sx={{
          ...badgeSx,
          transition: `opacity ${LEAVE_MS}ms ease, transform ${LEAVE_MS}ms ease`,
          ...(leaving ? { opacity: 0, transform: "scale(1.25)" } : null),
          "@media (prefers-reduced-motion: reduce)": { transition: "none" },
        }}
      >
        <SpinningLogo size={46} near={videoRef ? near : null} leaving={leaving} />
      </Box>
    </Center>
  );
}

/** The big button of a video that is not moving: play, or play it again. */
export function BigPlay({ again }) {
  return (
    <Center>
      <Box sx={{ ...badgeSx, bgcolor: "primary.main", color: "#000", boxShadow: "0 8px 28px rgba(0,0,0,0.5)", "& svg": { fontSize: 44 } }}>
        {again ? <ReplayRoundedIcon /> : <PlayArrowRoundedIcon />}
      </Box>
    </Center>
  );
}

/** A skip shows for a moment on the side it went to. Each needs a `key` of its own. */
export function SkipFlash({ back }) {
  return (
    <Box
      sx={{
        ...badgeSx,
        position: "absolute",
        top: "50%",
        [back ? "left" : "right"]: "14%",
        pointerEvents: "none",
        animation: "playerFlash 650ms ease forwards",
        "@keyframes playerFlash": {
          "0%": { opacity: 0, transform: "translateY(-50%) scale(0.8)" },
          "20%": { opacity: 1, transform: "translateY(-50%) scale(1)" },
          "100%": { opacity: 0, transform: "translateY(-50%) scale(1.08)" },
        },
        "& svg": { fontSize: 36 },
      }}
    >
      {back ? <Replay10RoundedIcon /> : <Forward10RoundedIcon />}
    </Box>
  );
}
