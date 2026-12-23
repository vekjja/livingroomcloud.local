// What the page of a show and the page of a movie have in common.

import React, { useEffect, useRef, useState } from "react";
import { Box, Button, ButtonBase, Chip, IconButton, Tooltip, Typography } from "@mui/material";
import ArrowBackRoundedIcon from "@mui/icons-material/ArrowBackRounded";
import CheckRoundedIcon from "@mui/icons-material/CheckRounded";
import IosShareRoundedIcon from "@mui/icons-material/IosShareRounded";
import MoreVertIcon from "@mui/icons-material/MoreVert";
import OpenInNewRoundedIcon from "@mui/icons-material/OpenInNewRounded";
import PlayArrowRoundedIcon from "@mui/icons-material/PlayArrowRounded";
import { imdbUrl } from "../../../utils/videoLibrary";
import { MUTED } from "../../../theme/colors";
import { pillSx, primaryPillSx } from "../../common/controls";
import { Art, Rating, primesOnPress } from "./LibraryCards";

const NARROW = "@container (max-width: 459.95px)";

// What scrolls a page.
function scrollerOf(node) {
  for (let at = node?.parentElement; at; at = at.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(at).overflowY)) return at;
  }
  return null;
}

/**
 * BackButton returns to where the page was opened from: the shelves, what a
 * search found, or a show. It stays at the top while the page scrolls, and
 * once the page's own name has gone under it, it says that name.
 * @param {Object} props
 * @param {string} props.label - Where it leads back to.
 * @param {string} [props.title] - What the page is of.
 * @param {() => void} props.onClick
 */
export function BackButton({ label, title, onClick }) {
  const barRef = useRef(null);
  const [past, setPast] = useState(false);
  useEffect(() => {
    const bar = barRef.current;
    const name = bar?.parentElement?.querySelector("h2");
    if (!name || typeof IntersectionObserver === "undefined") return undefined;
    const watch = new IntersectionObserver(([entry]) => setPast(!entry.isIntersecting && entry.boundingClientRect.top < (entry.rootBounds?.bottom ?? 0)), {
      root: scrollerOf(bar),
      rootMargin: `-${bar.offsetHeight}px 0px 0px 0px`,
    });
    watch.observe(name);
    return () => watch.disconnect();
  }, []);
  const named = past && Boolean(title);
  return (
    <Box
      ref={barRef}
      sx={{
        position: "sticky",
        top: 0,
        zIndex: 2,
        display: "flex",
        alignItems: "center",
        minHeight: 48,
        mb: 0.5,
        // From edge to edge of what scrolls, in the window's own colors.
        ml: "calc(var(--lib-l, 4px) * -1)",
        mr: "calc(var(--lib-r, 4px) * -1)",
        pl: "var(--lib-l, 4px)",
        pr: "var(--lib-r, 4px)",
        backgroundColor: "background.paper",
        backgroundImage: "linear-gradient(rgba(255, 255, 255, 0.05), rgba(255, 255, 255, 0.05))",
      }}
    >
      <ButtonBase
        onClick={onClick}
        aria-label={`Back to ${label}`}
        sx={{
          gap: 1,
          maxWidth: "100%",
          height: 40,
          pr: 1.75,
          borderRadius: "20px",
          "& .back-arrow": {
            flex: "0 0 auto",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            width: 36,
            height: 36,
            borderRadius: "50%",
            bgcolor: "rgba(255, 255, 255, 0.08)",
            transition: "background-color 160ms ease, transform 120ms ease",
            "& > svg": { fontSize: 20 },
          },
          "@media (hover: hover)": { "&:hover .back-arrow": { bgcolor: "rgba(255, 255, 255, 0.16)" } },
          "&:active .back-arrow": { transform: "scale(0.92)" },
          "&:focus-visible": { outline: "2px solid", outlineColor: "primary.main" },
        }}
      >
        <span className="back-arrow">
          <ArrowBackRoundedIcon />
        </span>
        <Box
          component="span"
          key={named ? "name" : "label"}
          sx={{
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
            fontSize: named ? "0.9375rem" : "0.875rem",
            fontWeight: named ? 700 : 600,
            color: named ? "text.primary" : MUTED,
            "@keyframes back-name-in": { from: { opacity: 0, transform: "translateY(4px)" }, to: { opacity: 1, transform: "none" } },
            animation: "back-name-in 180ms ease",
            "@media (prefers-reduced-motion: reduce)": { animation: "none" },
          }}
        >
          {named ? title : label}
        </Box>
      </ButtonBase>
    </Box>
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
