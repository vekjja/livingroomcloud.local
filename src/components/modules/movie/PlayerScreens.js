// What the video player shows over the picture, or in place of it.

import React, { useEffect, useState } from "react";
import { Box, Button, Checkbox, CircularProgress, FormControlLabel, Typography } from "@mui/material";
import AutorenewRoundedIcon from "@mui/icons-material/AutorenewRounded";
import ErrorOutlineRoundedIcon from "@mui/icons-material/ErrorOutlineRounded";
import Forward10RoundedIcon from "@mui/icons-material/Forward10Rounded";
import PlayArrowRoundedIcon from "@mui/icons-material/PlayArrowRounded";
import Replay10RoundedIcon from "@mui/icons-material/Replay10Rounded";
import ReplayRoundedIcon from "@mui/icons-material/ReplayRounded";
import TvRoundedIcon from "@mui/icons-material/TvRounded";
import VideoLibraryRoundedIcon from "@mui/icons-material/VideoLibraryRounded";
import { labelSx, pillSx, primaryPillSx } from "../../common/controls";
import { changesSentence, keepsOriginal } from "../../../utils/videoLibrary";
import { librarySx } from "./LibraryCards";
import { SuggestionRow } from "./SuggestionRows";
import { stillArt, titleParts } from "./libraryModel";

const SHORT = "@container (max-height: 200px)";

const badgeSx = {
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

const mainSx = { color: "#fff", fontSize: "0.9375rem", fontWeight: 700 };
const hintSx = { color: "rgba(255,255,255,0.65)", fontSize: "0.8125rem", maxWidth: 460 };

// A click on one of these is not a click on the video under it.
const keep = (event) => event.stopPropagation();
export const ownClicks = { onClick: keep, onDoubleClick: keep };

/** Center puts its content in the middle of the picture. A click goes through it to the picture. */
function Center({ sx, ...props }) {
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

/** There is no video. The whole picture opens the library, so the button is only drawn. */
export function NothingPlaying() {
  return (
    <Center>
      <VideoLibraryRoundedIcon sx={{ fontSize: 44, color: "rgba(255,255,255,0.45)" }} />
      <Typography sx={{ ...mainSx, fontSize: "1rem" }}>Nothing playing</Typography>
      <Typography sx={hintSx}>Pick something from your library</Typography>
      <Box sx={{ mt: 0.5, px: 2, py: 0.75, borderRadius: 5, bgcolor: "primary.main", color: "#000", fontSize: "0.875rem", fontWeight: 700 }}>
        Open library
      </Box>
    </Center>
  );
}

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

/** The name of the video, along the top. */
export function TitleStrip({ file, visible }) {
  const { title, subtitle } = titleParts(file);
  return (
    <Box
      sx={{
        position: "absolute",
        top: 0,
        left: 0,
        right: 0,
        px: 1.5,
        pt: 1.25,
        pb: 4,
        background: "linear-gradient(rgba(0,0,0,0.72), transparent)",
        opacity: visible ? 1 : 0,
        transition: "opacity 200ms ease",
        pointerEvents: "none",
        [SHORT]: { display: "none" },
      }}
    >
      <Typography noWrap sx={{ color: "#fff", fontSize: "1rem", fontWeight: 700, lineHeight: 1.3 }}>
        {title}
      </Typography>
      {subtitle ? (
        <Typography noWrap sx={{ color: "rgba(255,255,255,0.8)", fontSize: "0.8125rem" }}>
          {subtitle}
        </Typography>
      ) : null}
    </Box>
  );
}

// What is said about a video this browser cannot play yet: the question, or
// how the conversion is going.
function convertWords({ asked, error, status, progress }, changes, isAdmin) {
  if (error) return { title: "Hmm, this one wouldn't convert", hint: error };
  if (!asked && !isAdmin) {
    return {
      title: "This one needs converting before it plays here",
      hint: "Your TV can play it right now. An admin or a downloader can convert it for browsers.",
    };
  }
  if (!asked) {
    return {
      title: "Convert this one for the browser?",
      hint: changes
        ? `Your TV can play it right now. For browsers it needs a quick touch-up: ${changes}.`
        : "Your TV can play it right now. Browsers need it converted first.",
    };
  }
  const percent = Math.round(Math.max(0, Math.min(1, progress || 0)) * 100);
  const hint = "It'll start playing right here when it's done.";
  if (status === "converting") return { percent, title: `Converting ${percent}%`, hint };
  if (status === "paused") return { percent, title: "Taking a short break", hint: "Another video jumped ahead in line." };
  return { percent: 0, title: "Waiting in line to convert", hint };
}

/**
 * ConvertPanel lies over a video that has to be converted before this browser
 * can play it.
 * @param {Object} props
 * @param {{asked: boolean, error: string, status: string, progress: number}} props.job
 * @param {string[]} props.changes - What converting it would do.
 * @param {(keepOriginal: boolean) => void} [props.onConvert] - For an admin.
 * @param {() => void} [props.onTv] - Plays it on the TV, when there is one.
 */
export function ConvertPanel({ job, changes, onConvert, onTv, sending }) {
  // Whether the conversion keeps the original beside the MP4, for the TV.
  const [original, setOriginal] = useState(keepsOriginal);
  const { title, hint, percent } = convertWords(job, changesSentence(changes), Boolean(onConvert));
  const offers = !job.asked && onConvert;
  return (
    <Center {...ownClicks} sx={{ pointerEvents: "auto", cursor: "default", bgcolor: "rgba(0,0,0,0.55)", zIndex: 1 }}>
      {percent == null ? (
        <AutorenewRoundedIcon sx={{ fontSize: 40, color: job.error ? "error.main" : "primary.main" }} />
      ) : (
        <CircularProgress size={40} thickness={4} variant={percent ? "determinate" : "indeterminate"} value={percent} />
      )}
      <Typography sx={mainSx}>{title}</Typography>
      <Typography sx={hintSx}>{hint}</Typography>
      {offers ? (
        <FormControlLabel
          sx={{ m: 0, color: "rgba(255,255,255,0.85)" }}
          control={
            <Checkbox
              size="small"
              checked={original}
              onChange={(event) => setOriginal(event.target.checked)}
              sx={{ color: "rgba(255,255,255,0.6)", py: 0.25 }}
            />
          }
          label={<Typography sx={{ fontSize: "0.8125rem" }}>Keep the original too, for the TV</Typography>}
        />
      ) : null}
      <Box sx={{ display: "flex", flexWrap: "wrap", justifyContent: "center", gap: 1, mt: 0.5 }}>
        {offers ? (
          <Button size="small" variant="contained" onClick={() => onConvert(original)} sx={primaryPillSx}>
            {job.error ? "Try again" : "Convert"}
          </Button>
        ) : null}
        {onTv ? (
          <Button
            size="small"
            variant="outlined"
            startIcon={<TvRoundedIcon />}
            onClick={onTv}
            disabled={sending}
            sx={{ ...pillSx, color: "#fff", borderColor: "rgba(255,255,255,0.4)" }}
          >
            Play on the TV
          </Button>
        ) : null}
      </Box>
    </Center>
  );
}

/** When a video has come to its end and nothing follows it, this says what is like it. */
export function WatchNext({ here, away, onOpen, onPlay }) {
  if (!here.length && !away.length) return null;
  return (
    <Box
      {...ownClicks}
      sx={{
        ...librarySx,
        position: "absolute",
        inset: 0,
        boxSizing: "border-box",
        display: "flex",
        flexDirection: "column",
        justifyContent: "flex-end",
        px: 2,
        // The controls are under it.
        pb: "84px",
        cursor: "default",
        bgcolor: "rgba(0, 0, 0, 0.72)",
        "@container (max-height: 420px)": { display: "none" },
      }}
    >
      <SuggestionRow title="Watch next" here={here} away={away} onOpen={onOpen} onPlay={onPlay} />
    </Box>
  );
}

// How long the card waits before it starts the next episode.
const UP_NEXT_SECONDS = 10;

/**
 * When an episode ends, this counts down to the next one and then plays it.
 * `low` is for a picture with no controls on it.
 */
export function UpNext({ file, low, onPlay, onCancel }) {
  const [left, setLeft] = useState(UP_NEXT_SECONDS);
  const art = stillArt(file);
  useEffect(() => {
    const timer = setInterval(() => setLeft((seconds) => Math.max(0, seconds - 1)), 1000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (left === 0) onPlay(file);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [left]);

  return (
    <Box
      {...ownClicks}
      sx={{
        position: "absolute",
        right: 12,
        bottom: low ? 12 : 100,
        width: "min(340px, calc(100% - 24px))",
        boxSizing: "border-box",
        display: "flex",
        gap: 1.25,
        p: 1.25,
        borderRadius: 2,
        bgcolor: "rgba(20,20,20,0.94)",
        backdropFilter: "blur(10px)",
        border: "1px solid rgba(255,255,255,0.12)",
        boxShadow: "0 10px 30px rgba(0,0,0,0.5)",
        cursor: "default",
        "& img": { width: 112, aspectRatio: "16 / 9", objectFit: "cover", borderRadius: 1, flex: "0 0 auto", bgcolor: "#000" },
        "@container (max-width: 380px)": { "& img": { display: "none" } },
      }}
    >
      {art ? <img alt="" src={art} /> : null}
      <Box sx={{ minWidth: 0, flex: "1 1 auto" }}>
        <Typography sx={{ ...labelSx, color: "primary.main" }}>Up next in {left}</Typography>
        <Typography noWrap sx={{ color: "#fff", fontSize: "0.875rem", fontWeight: 600 }}>
          {titleParts(file).subtitle}
        </Typography>
        <Box sx={{ display: "flex", gap: 0.75, mt: 0.75 }}>
          <Button size="small" variant="contained" onClick={() => onPlay(file)} sx={{ ...primaryPillSx, px: 1.25, py: 0.25 }}>
            Play now
          </Button>
          <Button size="small" onClick={onCancel} sx={{ ...pillSx, px: 1.25, py: 0.25, color: "rgba(255,255,255,0.8)" }}>
            Cancel
          </Button>
        </Box>
      </Box>
    </Box>
  );
}
