// What any player of films shows over the picture.

import React from "react";
import { Box, CircularProgress, Typography } from "@mui/material";
import ErrorOutlineRoundedIcon from "@mui/icons-material/ErrorOutlineRounded";
import Forward10RoundedIcon from "@mui/icons-material/Forward10Rounded";
import PlayArrowRoundedIcon from "@mui/icons-material/PlayArrowRounded";
import Replay10RoundedIcon from "@mui/icons-material/Replay10Rounded";
import ReplayRoundedIcon from "@mui/icons-material/ReplayRounded";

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

export function Waiting() {
  return (
    <Center>
      <Box sx={badgeSx}>
        <CircularProgress size={34} thickness={4} />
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
