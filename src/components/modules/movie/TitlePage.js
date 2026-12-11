// What the page of a show and the page of a movie have in common.

import React from "react";
import { Box, Button, Chip, IconButton, Tooltip, Typography } from "@mui/material";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import CheckRoundedIcon from "@mui/icons-material/CheckRounded";
import IosShareRoundedIcon from "@mui/icons-material/IosShareRounded";
import MoreVertIcon from "@mui/icons-material/MoreVert";
import OpenInNewRoundedIcon from "@mui/icons-material/OpenInNewRounded";
import PlayArrowRoundedIcon from "@mui/icons-material/PlayArrowRounded";
import { imdbUrl } from "../../../utils/videoLibrary";
import { pillSx, primaryPillSx } from "../../common/controls";
import { Art, Rating, primesOnPress } from "./LibraryCards";

const NARROW = "@container (max-width: 459.95px)";

/** For a row of chips of which one is on. */
export const chipLook = (on) => ({
  color: on ? "primary" : "default",
  variant: on ? "filled" : "outlined",
  sx: { fontWeight: 600, flex: "0 0 auto", ...(on ? { color: "#000" } : { borderColor: "rgba(255,255,255,0.2)" }) },
});

/** BackButton returns to where the page was opened from: the shelves, what a search found, or a show. */
export function BackButton({ label, onClick }) {
  return (
    <Button
      startIcon={<ArrowBackIcon />}
      onClick={onClick}
      size="small"
      sx={{ maxWidth: "100%", fontWeight: 600, color: "text.secondary", mb: 1, px: 1.25, "&:hover": { color: "primary.main" } }}
    >
      <Box component="span" sx={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
        {label}
      </Box>
    </Button>
  );
}

/** What it is about, under the hero. */
export const plotSx = { maxWidth: "68ch", mb: 3, px: 0.5, fontSize: "0.9375rem", lineHeight: 1.6 };

/**
 * TitleHero is the top of the page: the poster before a blurred copy of
 * itself, what it is, and the buttons.
 * @param {Object} props
 * @param {Object} props.about - { title, art, rating, genre, imdbId }
 * @param {string} props.facts - The line under the title.
 * @param {boolean} [props.wide] - The picture is a still and not a poster. On
 *   a phone it is above the words, as wide as they are.
 * @param {React.ReactNode} [props.over] - Above the title.
 * @param {boolean} [props.watched] - It was watched to its end.
 * @param {Object} props.file - What the play button plays.
 * @param {string} props.playLabel
 * @param {(file: Object) => void} props.onPlay
 * @param {() => void} [props.onShare] - For an admin, as is the next.
 * @param {(event: Object) => void} [props.onMenu]
 * @param {React.ReactNode} [props.children] - Under the buttons.
 */
export function TitleHero({ about, facts, wide, over, watched, file, playLabel, onPlay, onShare, onMenu, children }) {
  const { title, art, rating, genre } = about;
  const link = imdbUrl(about.imdbId);
  return (
    <Box sx={{ position: "relative", overflow: "hidden", borderRadius: "12px", mb: 2 }}>
      <Box
        style={{ backgroundImage: art ? `url("${art}")` : "none" }}
        sx={{
          position: "absolute",
          inset: -40,
          backgroundSize: "cover",
          backgroundPosition: "center 30%",
          filter: "blur(28px) saturate(1.4)",
          opacity: 0.7,
        }}
      />
      <Box
        sx={{
          position: "absolute",
          inset: 0,
          background: "linear-gradient(90deg, rgba(18,18,18,0.9) 0%, rgba(18,18,18,0.55) 55%, rgba(18,18,18,0.3) 100%)",
        }}
      />
      <Box
        sx={{
          position: "relative",
          display: "flex",
          alignItems: "flex-end",
          gap: 2.5,
          p: 2.5,
          "& .lib-art": { flex: "0 0 auto", width: wide ? "min(264px, 42%)" : 132 },
          "& .title-name": { fontSize: "1.75rem", fontWeight: 700, lineHeight: 1.15, overflowWrap: "anywhere" },
          [NARROW]: {
            gap: 1.5,
            p: 1.5,
            ...(wide ? { flexDirection: "column", alignItems: "stretch" } : null),
            "& .lib-art": { width: wide ? "100%" : 80 },
            "& .title-name": { fontSize: "1.25rem" },
            // So that the three of them fit beside a poster.
            "& .title-buttons": { gap: 0.75 },
            "& .title-play": { px: 1.5, "& .MuiButton-startIcon": { mr: 0.25 } },
            "& .title-imdb": { minWidth: 0, px: 1, "& .MuiButton-endIcon": { display: "none" } },
          },
        }}
      >
        <Art poster={!wide} src={art} />
        <Box sx={{ minWidth: 0, flex: "1 1 auto" }}>
          {over}
          <Typography component="h2" className="title-name">
            {title}
          </Typography>
          <Box
            sx={{
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              columnGap: 1.25,
              rowGap: 0.25,
              mt: 0.75,
              fontSize: "0.8125rem",
              color: "rgba(255, 255, 255, 0.75)",
            }}
          >
            {facts ? <span>{facts}</span> : null}
            <Rating value={rating} />
            {watched ? (
              <Box component="span" sx={{ display: "inline-flex", alignItems: "center", gap: 0.25, color: "primary.main" }}>
                <CheckRoundedIcon sx={{ fontSize: 16 }} />
                Watched
              </Box>
            ) : null}
          </Box>
          {genre ? (
            <Box sx={{ display: "flex", flexWrap: "wrap", gap: 0.5, mt: 1 }}>
              {genre.split(",").map((name) => (
                <Chip
                  key={name}
                  label={name.trim()}
                  size="small"
                  variant="outlined"
                  sx={{ height: 22, fontSize: "0.6875rem", borderColor: "rgba(255,255,255,0.25)", color: "rgba(255, 255, 255, 0.75)" }}
                />
              ))}
            </Box>
          ) : null}
          <Box className="title-buttons" sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 1, mt: 1.75 }}>
            <Button
              variant="contained"
              className="title-play"
              startIcon={<PlayArrowRoundedIcon />}
              {...primesOnPress(file)}
              onClick={() => onPlay(file)}
              sx={{ ...primaryPillSx, px: 2 }}
            >
              {playLabel}
            </Button>
            {link ? (
              <Button
                variant="outlined"
                href={link}
                target="_blank"
                rel="noopener noreferrer"
                endIcon={<OpenInNewRoundedIcon />}
                aria-label={`${title} on IMDb`}
                className="title-imdb"
                sx={{
                  ...pillSx,
                  px: 1.75,
                  color: "#fff",
                  fontWeight: 600,
                  borderColor: "rgba(255, 255, 255, 0.25)",
                  "& .MuiButton-endIcon > svg": { fontSize: 15 },
                }}
              >
                IMDb
              </Button>
            ) : null}
            {onShare ? (
              <Tooltip title="Share">
                <IconButton aria-label={`Share ${title}`} onClick={onShare} sx={{ p: 0.75, border: "1px solid rgba(255,255,255,0.25)" }}>
                  <IosShareRoundedIcon fontSize="small" />
                </IconButton>
              </Tooltip>
            ) : null}
            {onMenu ? (
              <Tooltip title="More">
                <IconButton aria-label={`${title} actions`} onClick={onMenu} sx={{ p: 0.75, border: "1px solid rgba(255,255,255,0.25)" }}>
                  <MoreVertIcon fontSize="small" />
                </IconButton>
              </Tooltip>
            ) : null}
          </Box>
          {children}
        </Box>
      </Box>
    </Box>
  );
}
