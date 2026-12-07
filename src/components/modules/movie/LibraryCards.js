// The pieces of the library that there are many of. They are plain elements
// with one set of styles on the list that holds them, and each is drawn again
// only when its own video or show changes.

import React, { memo, useState } from "react";
import { IconButton, Skeleton, Tooltip } from "@mui/material";
import CheckRoundedIcon from "@mui/icons-material/CheckRounded";
import CloseIcon from "@mui/icons-material/Close";
import MoreVertIcon from "@mui/icons-material/MoreVert";
import MovieOutlinedIcon from "@mui/icons-material/MovieOutlined";
import PlayArrowRoundedIcon from "@mui/icons-material/PlayArrowRounded";
import StarRoundedIcon from "@mui/icons-material/StarRounded";
import { plural } from "../../../utils/format";
import { primeVideoPlay } from "./videoPlayRequest";
import { dotted, episodeName, libraryTitle, remainingLabel, runtimeLabel, shortCode, stillArt, watchedShare } from "./libraryModel";

// Touch screens have no hover, so overlay buttons stay visible there.
const HOVER = "@media (hover: hover) and (pointer: fine)";
const NARROW = "@container (max-width: 459.95px)";
const WIDE = "@container (min-width: 1100px)";

const cover = { position: "absolute", inset: 0 };
const middle = { display: "flex", alignItems: "center", justifyContent: "center" };
const twoLines = { display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" };
const oneLine = { display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" };
const posters = (width) => ({ "& .lib-grid": { gridTemplateColumns: `repeat(auto-fill, minmax(${width}px, 1fr))` } });

/** For the element that scrolls. What is in it fits itself to its width. */
export const librarySx = {
  containerType: "inline-size",
  "& .lib-grid": { display: "grid", columnGap: 2, rowGap: 2.5, gridTemplateColumns: "repeat(auto-fill, minmax(144px, 1fr))" },
  "& .lib-card": { position: "relative", minWidth: 0 },
  "& .lib-press": {
    display: "block",
    width: "100%",
    p: 0,
    border: 0,
    borderRadius: 1.5,
    background: "none",
    color: "inherit",
    font: "inherit",
    textAlign: "left",
    cursor: "pointer",
    WebkitTapHighlightColor: "transparent",
    "&:active .lib-art": { opacity: 0.8 },
    "&:focus-visible": { outline: "2px solid", outlineColor: "primary.main", outlineOffset: 2 },
  },

  "& .lib-art": {
    position: "relative",
    display: "block",
    overflow: "hidden",
    width: "100%",
    aspectRatio: "16 / 9",
    borderRadius: 1.5,
    bgcolor: "rgba(255, 255, 255, 0.06)",
    color: "text.disabled",
    boxShadow: "0 6px 18px rgba(0, 0, 0, 0.45)",
    "&.poster": { aspectRatio: "2 / 3" },
    "& > img": { ...cover, width: "100%", height: "100%", objectFit: "cover", transition: "transform 240ms ease" },
    "& > .lib-none": { ...cover, m: "auto", fontSize: 32 },
  },
  "& .lib-play": {
    ...cover,
    ...middle,
    opacity: 0,
    transition: "opacity 160ms ease",
    bgcolor: "rgba(0, 0, 0, 0.35)",
    "& > svg": {
      boxSizing: "border-box",
      width: 42,
      height: 42,
      p: "6px",
      borderRadius: "50%",
      bgcolor: "primary.main",
      color: "#000",
      boxShadow: "0 4px 16px rgba(0, 0, 0, 0.5)",
    },
  },
  "& .lib-watched": {
    ...middle,
    position: "absolute",
    top: 6,
    left: 6,
    width: 22,
    height: 22,
    borderRadius: "50%",
    bgcolor: "rgba(0, 0, 0, 0.72)",
    color: "primary.main",
    "& > svg": { fontSize: 16 },
  },
  "& .lib-bar": {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    height: 4,
    bgcolor: "rgba(255, 255, 255, 0.25)",
    "& > span": { display: "block", height: "100%", bgcolor: "primary.main" },
  },
  "& .lib-at": {
    position: "absolute",
    left: 6,
    bottom: 6,
    px: 0.75,
    py: 0.25,
    borderRadius: 1,
    fontSize: "0.6875rem",
    fontWeight: 700,
    bgcolor: "primary.main",
    color: "#000",
  },
  "& .lib-title": { ...twoLines, mt: 1, px: 0.25, fontSize: "0.875rem", fontWeight: 600, lineHeight: 1.3 },
  "& .lib-detail": { display: "flex", gap: 0.75, mt: 0.25, px: 0.25, fontSize: "0.75rem", lineHeight: 1.5, color: "text.secondary", whiteSpace: "nowrap" },
  "& .lib-rating": { display: "inline-flex", alignItems: "center", gap: 0.25, "& > svg": { fontSize: "1.05em", color: "#f5c518" } },

  "& .lib-menu": {
    ...middle,
    position: "absolute",
    top: 6,
    right: 6,
    width: 30,
    height: 30,
    p: 0,
    border: 0,
    borderRadius: "50%",
    bgcolor: "rgba(0, 0, 0, 0.6)",
    color: "#fff",
    cursor: "pointer",
    "&:hover": { bgcolor: "rgba(0, 0, 0, 0.85)" },
    "&:focus-visible": { opacity: 1, outline: "2px solid", outlineColor: "primary.main" },
    "& > svg": { fontSize: 20 },
  },

  "& .lib-row": { display: "flex", gap: 1.5, overflowX: "auto", scrollSnapType: "x mandatory", pb: 1, mx: -0.5, px: 0.5 },
  "& .lib-row > .lib-card": { flex: "0 0 auto", width: "clamp(200px, 30cqw, 320px)", scrollSnapAlign: "start" },
  // Its words stay as bright as they are.
  "& .lib-row .lib-play": { bgcolor: "transparent" },
  "& .lib-caption": {
    ...cover,
    display: "flex",
    flexDirection: "column",
    justifyContent: "flex-end",
    p: 1.25,
    fontSize: "0.75rem",
    lineHeight: 1.5,
    color: "rgba(255,255,255,0.75)",
    background: "linear-gradient(to top, rgba(0,0,0,0.85) 0%, rgba(0,0,0,0) 60%)",
    "& > span": oneLine,
    "& > :first-of-type": { fontSize: "0.875rem", fontWeight: 700, color: "#fff" },
  },

  "& .lib-episode": {
    "& > .lib-press": {
      display: "flex",
      alignItems: "flex-start",
      gap: 2,
      p: 1,
      pr: 6,
      boxSizing: "border-box",
      transition: "background-color 160ms ease",
      "&:hover": { bgcolor: "rgba(255, 255, 255, 0.05)" },
      "&:focus-visible": { outlineOffset: -2 },
    },
    "& .lib-art": { flex: "0 0 auto", width: 176, borderRadius: 1, boxShadow: "none" },
    "& .lib-play > svg": { width: 34, height: 34, p: "5px" },
    "& .lib-menu": { top: 8, right: 4, bgcolor: "transparent", "&:hover": { bgcolor: "rgba(255, 255, 255, 0.08)" } },
    "& .lib-text": { minWidth: 0, flex: "1 1 auto", pt: 0.25 },
    "& .lib-name": { display: "block", fontSize: "0.9375rem", fontWeight: 600, lineHeight: 1.3 },
    "& .lib-left": { display: "block", mt: 0.25, fontSize: "0.75rem", lineHeight: 1.5, color: "text.secondary" },
    "& .lib-plot": { ...twoLines, mt: 0.5, fontSize: "0.8125rem", lineHeight: 1.45, color: "text.secondary" },
  },

  [WIDE]: posters(168),
  [NARROW]: {
    ...posters(104),
    "& .lib-row > .lib-card": { width: "clamp(200px, 72cqw, 320px)" },
    "& .lib-episode > .lib-press": { gap: 1.25 },
    "& .lib-episode .lib-art": { width: 128 },
    "& .lib-episode .lib-plot": { display: "none" },
  },
  // The art lifts and the overlay buttons show while the pointer is on a card.
  [HOVER]: {
    "& .lib-card:hover .lib-art > img": { transform: "scale(1.05)" },
    "& .lib-card:hover .lib-play, & .lib-press:focus-visible .lib-play": { opacity: 1 },
    "& .lib-grid .lib-menu": { opacity: 0, transition: "opacity 160ms ease" },
    "& .lib-grid .lib-card:hover .lib-menu, & .lib-grid .lib-card:focus-within .lib-menu": { opacity: 1 },
  },
};

// The video starts moving when the mouse goes down, before the click.
export const primesOnPress = (file) => ({
  onPointerDown: (event) => {
    if (event.pointerType === "mouse" && event.button === 0) primeVideoPlay(file);
  },
});

export function Art({ src, poster, children }) {
  const [failed, setFailed] = useState("");
  return (
    <span className={poster ? "lib-art poster" : "lib-art"}>
      {src && src !== failed ? (
        <img src={src} alt="" loading="lazy" draggable={false} onError={() => setFailed(src)} />
      ) : (
        <MovieOutlinedIcon className="lib-none" />
      )}
      {children}
    </span>
  );
}

// What lies over the picture of a video: the play button, how far it was
// watched, and a tick on one that was watched to its end. One that was
// started again shows how far it is instead.
function Overlay({ file }) {
  const share = watchedShare(file);
  return (
    <>
      <span className="lib-play">
        <PlayArrowRoundedIcon />
      </span>
      {share ? (
        <span className="lib-bar">
          <span style={{ width: `${share * 100}%` }} />
        </span>
      ) : file.watched ? (
        <span className="lib-watched" role="img" aria-label="Watched" title="Watched">
          <CheckRoundedIcon />
        </span>
      ) : null}
    </>
  );
}

export function Rating({ value }) {
  if (!value) return null;
  return (
    <span className="lib-rating">
      <StarRoundedIcon />
      {value}
    </span>
  );
}

function MenuButton({ label, onClick }) {
  return (
    <button type="button" className="lib-menu" aria-label={label} onClick={onClick}>
      <MoreVertIcon />
    </button>
  );
}

/** A show or a movie in the grid. Both handlers are given `item`. */
export const PosterCard = memo(function PosterCard({ item, onOpen, onMenu }) {
  const { file, title, year } = item;
  return (
    <div className="lib-card">
      <button
        type="button"
        className="lib-press"
        aria-label={file ? `Play ${title}` : `Open ${title}`}
        {...(file ? primesOnPress(file) : null)}
        onClick={() => onOpen(item)}
      >
        <Art poster src={item.art}>
          {file ? <Overlay file={file} /> : item.current ? <span className="lib-at">{shortCode(item.current)}</span> : null}
        </Art>
        <span className="lib-title">{title}</span>
        <span className="lib-detail">
          {dotted(year, file ? runtimeLabel(file) : plural(item.seasons.length, "season"))}
          <Rating value={item.rating} />
        </span>
      </button>
      {onMenu ? <MenuButton label={`${title} actions`} onClick={(event) => onMenu(event, item)} /> : null}
    </div>
  );
});

/** A film or a show that was started, with the episode it was left at. */
export const ContinueCard = memo(function ContinueCard({ show, file, onPlay, onRemove }) {
  const title = show ? show.title : libraryTitle(file);
  return (
    <div className="lib-card">
      <button type="button" className="lib-press" aria-label={`Continue ${title}`} {...primesOnPress(file)} onClick={() => onPlay(file)}>
        <Art src={stillArt(file)}>
          <span className="lib-caption">
            <span>{title}</span>
            <span>{show ? dotted(shortCode(file), file.episodeTitle) : remainingLabel(file)}</span>
          </span>
          <Overlay file={file} />
        </Art>
      </button>
      {/* Beside the card and not in it: a button cannot hold a button. */}
      <Tooltip title="Remove from Continue watching">
        <IconButton
          size="small"
          aria-label={`Remove ${title} from Continue watching`}
          onClick={() => onRemove({ show, file })}
          sx={{
            position: "absolute",
            top: 6,
            right: 6,
            width: 26,
            height: 26,
            color: "#fff",
            bgcolor: "rgba(0, 0, 0, 0.6)",
            "&:hover": { bgcolor: "rgba(0, 0, 0, 0.85)" },
          }}
        >
          <CloseIcon sx={{ fontSize: 16 }} />
        </IconButton>
      </Tooltip>
    </div>
  );
});

/** An episode on its show's page, or in the results of a search, where it says which show it is of. */
export const EpisodeRow = memo(function EpisodeRow({ file, withShow, onPlay, onEdit }) {
  const name = withShow ? dotted(libraryTitle(file), shortCode(file), file.episodeTitle) : episodeName(file);
  const left = remainingLabel(file) || runtimeLabel(file);
  return (
    <div className="lib-card lib-episode">
      <button type="button" className="lib-press" aria-label={`Play ${name}`} {...primesOnPress(file)} onClick={() => onPlay(file)}>
        <Art src={stillArt(file)}>
          <Overlay file={file} />
        </Art>
        <span className="lib-text">
          <span className="lib-name">{name}</span>
          {left ? <span className="lib-left">{left}</span> : null}
          {file.plot ? <span className="lib-plot">{file.plot}</span> : null}
        </span>
      </button>
      {onEdit ? <MenuButton label={`${name} actions`} onClick={() => onEdit(file)} /> : null}
    </div>
  );
});

/** The grid before the library has been read. */
export function GridSkeleton() {
  return (
    <div className="lib-grid">
      {Array.from({ length: 8 }, (_, index) => (
        <div key={index}>
          <Skeleton variant="rounded" sx={{ width: "100%", height: "auto", aspectRatio: "2 / 3", borderRadius: 1.5 }} />
          <Skeleton width="70%" sx={{ mt: 1 }} />
          <Skeleton width="40%" />
        </div>
      ))}
    </div>
  );
}
