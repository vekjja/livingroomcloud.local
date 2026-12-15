// The words of the song that plays, in the panel beside the player. Where the
// time of each line is known, the line that is sung is lit and kept in the
// middle, and a press on a line plays from there.

import React, { useEffect, useRef, useState } from "react";
import { Box, Typography } from "@mui/material";
import LyricsRoundedIcon from "@mui/icons-material/LyricsRounded";
import { MUTED } from "../../../theme/colors";
import { fetchLyrics } from "../../../utils/musicLibrary";
import SpinningLogo from "../../common/SpinningLogo";
import { scrollbarSx } from "../../common/controls";
import { PanelHead } from "../../player/PlayerCard";

// After the list was scrolled by hand it is left alone for this long, and
// then follows the song again.
const LEFT_ALONE_MS = 4000;

const FROM = { file: "From a file beside the song", song: "From the song itself", web: "From LRCLIB" };

const messageSx = { m: "auto", px: 3, textAlign: "center", display: "flex", flexDirection: "column", alignItems: "center", gap: 1, color: MUTED };

// useLyrics is the words of a song: { state: "loading" | "ready" | "failed", lyrics }.
function useLyrics(path) {
  const [found, setFound] = useState({ path: "", state: "loading", lyrics: null });
  useEffect(() => {
    let current = true;
    fetchLyrics(path).then(
      (lyrics) => current && setFound({ path, state: "ready", lyrics }),
      () => current && setFound({ path, state: "failed", lyrics: null })
    );
    return () => {
      current = false;
    };
  }, [path]);
  return found.path === path ? found : { state: "loading", lyrics: null };
}

// The lines with their times: the one that is sung is lit.
function TimedLines({ lines, player }) {
  const now = player.time.use() * 1000;
  // The last line that has begun.
  let at = -1;
  for (let i = 0; i < lines.length && lines[i].at <= now + 250; i += 1) at = i;
  const listRef = useRef(null);
  const touched = useRef(0);
  useEffect(() => {
    const line = listRef.current?.children[at];
    if (!line || Date.now() - touched.current < LEFT_ALONE_MS) return;
    const list = listRef.current.parentElement;
    list.scrollTo({ top: line.offsetTop - list.clientHeight / 2 + line.offsetHeight / 2, behavior: "smooth" });
  }, [at]);
  const leaveAlone = () => {
    touched.current = Date.now();
  };
  return (
    <Box onWheel={leaveAlone} onTouchMove={leaveAlone} sx={{ ...scrollbarSx, position: "relative", flex: "1 1 auto", minHeight: 0, overflowY: "auto", px: 2, py: "35%" }}>
      <div ref={listRef}>
        {lines.map((line, i) => (
          <Box
            // eslint-disable-next-line react/no-array-index-key -- a line may be sung twice at one time
            key={`${line.at} ${i}`}
            component="button"
            type="button"
            onClick={() => player.seek(line.at / 1000)}
            sx={{
              display: "block",
              width: "100%",
              p: "6px 4px",
              border: 0,
              borderRadius: 1,
              background: "none",
              font: "inherit",
              textAlign: "left",
              cursor: "pointer",
              fontSize: "1.0625rem",
              fontWeight: 700,
              lineHeight: 1.35,
              color: i === at ? "text.primary" : "rgba(255, 255, 255, 0.38)",
              transform: i === at ? "scale(1.03)" : "none",
              transformOrigin: "left center",
              transition: "color 200ms ease, transform 200ms ease",
              minHeight: "1.35em",
              WebkitTapHighlightColor: "transparent",
              "&:hover": { color: i === at ? "text.primary" : "rgba(255, 255, 255, 0.7)" },
              "&:focus-visible": { outline: "2px solid", outlineColor: "primary.main" },
              "@media (prefers-reduced-motion: reduce)": { transition: "none", transform: "none" },
            }}
          >
            {line.text || "♪"}
          </Box>
        ))}
      </div>
    </Box>
  );
}

/**
 * Lyrics is the panel with the words of a song.
 * @param {Object} props
 * @param {Object} props.song - The song that plays.
 * @param {Object} props.player - From useMusic.
 * @param {() => void} props.onClose
 */
export default function Lyrics({ song, player, onClose }) {
  const { state, lyrics } = useLyrics(song.path);
  let body;
  if (state === "loading") {
    body = (
      <Box sx={messageSx}>
        <SpinningLogo size={44} />
        <Typography sx={{ fontSize: "0.875rem" }}>Looking for the words…</Typography>
      </Box>
    );
  } else if (state === "failed") {
    body = (
      <Box sx={messageSx}>
        <LyricsRoundedIcon sx={{ fontSize: 40, opacity: 0.5 }} />
        <Typography sx={{ fontSize: "0.9375rem", fontWeight: 700, color: "text.primary" }}>Couldn't look just now</Typography>
        <Typography sx={{ fontSize: "0.8125rem" }}>Close this and open it again in a bit.</Typography>
      </Box>
    );
  } else if (lyrics.lines?.length) {
    body = <TimedLines lines={lyrics.lines} player={player} />;
  } else if (lyrics.text) {
    body = (
      <Box sx={{ ...scrollbarSx, flex: "1 1 auto", minHeight: 0, overflowY: "auto", px: 2, pb: 2 }}>
        <Typography sx={{ whiteSpace: "pre-wrap", fontSize: "1rem", fontWeight: 600, lineHeight: 1.6 }}>{lyrics.text}</Typography>
      </Box>
    );
  } else {
    body = (
      <Box sx={messageSx}>
        <LyricsRoundedIcon sx={{ fontSize: 40, opacity: 0.5 }} />
        <Typography sx={{ fontSize: "0.9375rem", fontWeight: 700, color: "text.primary" }}>{lyrics.instrumental ? "No words in this one" : "No lyrics found"}</Typography>
        <Typography sx={{ fontSize: "0.8125rem" }}>
          {lyrics.instrumental ? "It's an instrumental. Just listen." : `Nobody has written down the words to ${song.title} yet. A .lrc or .txt file beside the song works too.`}
        </Typography>
      </Box>
    );
  }
  const from = state === "ready" && (lyrics.text || lyrics.lines?.length) ? FROM[lyrics.from] : "";
  return (
    <>
      <PanelHead title="Lyrics" onClose={onClose} />
      {body}
      {from ? <Typography sx={{ flex: "0 0 auto", px: 2, py: 0.75, fontSize: "0.6875rem", color: MUTED }}>{from}</Typography> : null}
    </>
  );
}
