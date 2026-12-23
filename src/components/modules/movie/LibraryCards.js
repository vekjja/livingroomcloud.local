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
import { DOWNLOAD } from "../../common/DownloadGlyph";
import { plural } from "../../../utils/format";
import { zoomed } from "../library/PosterSize";
import { trackHue } from "../music/musicUi";
import { primeVideoPlay } from "./videoPlayRequest";
import { SPECIALS, inLine } from "../../../utils/videoLibrary";
import {
  dotted,
  episodeName,
  libraryTitle,
  lineLabel,
  remainingLabel,
  runtimeLabel,
  seasonCount,
  seasonName,
  shortCode,
  stillThumb,
  watchedShare,
} from "./libraryModel";

// Touch screens have no hover, so overlay buttons stay visible there.
const HOVER = "@media (hover: hover) and (pointer: fine)";
// A touch screen: a poster's menu opens by a long press (see heldMenu.js), so
// its button is out of sight, and still where the menu opens from.
const TOUCH = "@media (hover: none), (pointer: coarse)";
const NARROW = "@container (max-width: 459.95px)";
const WIDE = "@container (min-width: 1100px)";

const cover = { position: "absolute", inset: 0 };
const middle = { display: "flex", alignItems: "center", justifyContent: "center" };
const lines = (most) => ({ display: "-webkit-box", WebkitLineClamp: most, WebkitBoxOrient: "vertical", overflow: "hidden" });
const oneLine = { display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" };
// A row that scrolls sideways reaches the edges of what it is in, and what
// is in the row starts and ends where the rest of the page does. The library
// says how far the edges are. Elsewhere they are near.
const toTheEdges = {
  ml: "calc(var(--lib-l, 4px) * -1)",
  mr: "calc(var(--lib-r, 4px) * -1)",
  pl: "var(--lib-l, 4px)",
  pr: "var(--lib-r, 4px)",
  scrollPaddingLeft: "var(--lib-l, 4px)",
};
// The posters are as big as the library's slider says.
const posters = (width) => ({ "& .lib-grid": { gridTemplateColumns: `repeat(auto-fill, minmax(${zoomed(`${width}px`)}, 1fr))` } });

/** For the element that scrolls. What is in it fits itself to its width. */
export const librarySx = {
  containerType: "inline-size",
  "& .lib-grid": { display: "grid", columnGap: 2, rowGap: 2.5, gridTemplateColumns: `repeat(auto-fill, minmax(${zoomed("144px")}, 1fr))` },
  "& .lib-card": { position: "relative", minWidth: 0 },
  // What comes after the part of a long shelf that is drawn. It reaches a
  // few screens back up over the shelf, unseen, so that the next part is
  // drawn before the end of this one is on the screen.
  "& .lib-more": { height: 1600, mt: "-1600px", visibility: "hidden", pointerEvents: "none" },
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
    // A press is felt: the picture gives a little, and comes back.
    "&:active .lib-art": { transform: "scale(0.965)", opacity: 0.85 },
    "&:focus-visible": { outline: "2px solid", outlineColor: "primary.main", outlineOffset: 2 },
  },

  "& .lib-art": {
    position: "relative",
    display: "block",
    overflow: "hidden",
    width: "100%",
    aspectRatio: "16 / 9",
    transition: "transform 140ms cubic-bezier(0.2, 0.8, 0.2, 1), opacity 140ms ease",
    borderRadius: 1.5,
    bgcolor: "rgba(255, 255, 255, 0.06)",
    color: "text.disabled",
    boxShadow: "0 6px 18px rgba(0, 0, 0, 0.45)",
    "&.poster": { aspectRatio: "2 / 3" },
    "& > img": { ...cover, width: "100%", height: "100%", objectFit: "cover", transition: "transform 240ms ease" },
    "& > .lib-none": { ...cover, m: "auto", fontSize: 32 },
    // In place of a poster: the name, on a color that is always the same
    // for it.
    "& > .lib-named": {
      ...cover,
      display: "flex",
      flexDirection: "column",
      justifyContent: "space-between",
      p: "10px",
      color: "rgba(255, 255, 255, 0.92)",
      "& > svg": { fontSize: 22, opacity: 0.55 },
      "& > span": { ...lines(4), fontSize: "0.8125rem", fontWeight: 700, lineHeight: 1.25, overflowWrap: "anywhere" },
    },
  },
  // Where the play button of a card is: over the picture, which the rest of
  // the card lies beside. Only the button itself takes a press. On a touch
  // screen a poster has it in the corner, where it leaves the picture free.
  "& .lib-spot": {
    ...middle,
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    aspectRatio: "16 / 9",
    borderRadius: 1.5,
    pointerEvents: "none",
    transition: "background-color 160ms ease",
    "&.poster": { aspectRatio: "2 / 3", alignItems: "flex-end", justifyContent: "flex-end", boxSizing: "border-box", p: "8px" },
  },
  "& .lib-go": {
    ...middle,
    position: "relative",
    width: 44,
    height: 44,
    p: 0,
    border: 0,
    borderRadius: "50%",
    bgcolor: "primary.main",
    color: "#000",
    boxShadow: "0 4px 16px rgba(0, 0, 0, 0.5)",
    cursor: "pointer",
    pointerEvents: "auto",
    WebkitTapHighlightColor: "transparent",
    transition: "opacity 160ms ease, transform 160ms ease",
    "& > svg": { fontSize: 30 },
    "&:active": { transform: "scale(0.94)" },
    "&:focus-visible": { opacity: 1, outline: "2px solid #fff", outlineOffset: 2 },
    // A little around it counts as well.
    "&::after": { content: '""', position: "absolute", inset: -6, borderRadius: "50%" },
  },
  // There is one on every movie and every episode, so those keep quiet.
  "& .quiet > .lib-go": { width: 36, height: 36, bgcolor: "rgba(0, 0, 0, 0.6)", color: "primary.main", boxShadow: "none", "& > svg": { fontSize: 24 } },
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
    "&.quiet": { bgcolor: "rgba(0, 0, 0, 0.72)", color: "#fff" },
  },
  // The seasons of a show, a row of their posters. The one whose episodes
  // are listed has a ring around it.
  "& .lib-seasons": { display: "flex", gap: 1.5, overflowX: "auto", pt: 0.5, pb: 1, px: 0.5, mx: -0.5 },
  "& .lib-season": { flex: "0 0 auto", width: 104, [NARROW]: { width: 88 } },
  "& .lib-season.chosen .lib-art": { outline: "2px solid", outlineColor: "primary.main", outlineOffset: 2 },
  "& .lib-season.chosen .lib-title": { color: "primary.main" },
  "& .lib-season-number": { ...cover, ...middle, fontSize: "2rem", fontWeight: 700, color: "text.secondary" },
  "& .lib-title": { ...lines(2), mt: 1, px: 0.25, fontSize: "0.875rem", fontWeight: 600, lineHeight: 1.3 },
  // One line: what does not fit in a narrow card wraps out of sight, whole.
  "& .lib-detail": {
    display: "flex",
    flexWrap: "wrap",
    height: "1.5em",
    overflow: "hidden",
    mt: 0.25,
    px: 0.25,
    fontSize: "0.75rem",
    lineHeight: 1.5,
    color: "text.secondary",
    whiteSpace: "nowrap",
    "& > * + *::before": { content: '"·"', mx: "0.4em", color: "text.disabled" },
  },
  "& .lib-rating": { display: "inline-flex", alignItems: "center", "& > svg": { mr: 0.25, fontSize: "1.05em", color: "#f5c518" } },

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

  "& .lib-row": { display: "flex", gap: 1.5, overflowX: "auto", scrollSnapType: "x mandatory", pb: 1, ...toTheEdges },
  "& .lib-row > .lib-card": { flex: "0 0 auto", width: "clamp(200px, 30cqw, 320px)", scrollSnapAlign: "start" },
  // More of them may still be found. A row that snaps would follow the card it
  // started with, and hide the better ones that come before it.
  "& .lib-row.lib-posters": { gap: 2, pt: 0.5, scrollSnapType: "none" },
  "& .lib-row.lib-posters > .lib-card": { width: zoomed("clamp(104px, 16cqw, 148px)") },
  // Why it is suggested.
  "& .lib-note": { ...lines(2), mt: 0.25, px: 0.25, fontSize: "0.75rem", lineHeight: 1.4, color: "text.secondary" },
  // It is not on the device. Its picture is a little darker, and says what a
  // press does.
  "& .lib-away": {
    "& .lib-art > img": { filter: "brightness(0.82)" },
    "& .lib-get": {
      ...middle,
      position: "absolute",
      left: 8,
      bottom: 8,
      width: 30,
      height: 30,
      borderRadius: "50%",
      bgcolor: "rgba(0, 0, 0, 0.72)",
      color: "primary.main",
      "& > svg": { width: 20, height: 20 },
    },
  },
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
    // The plot is under the name, beside the picture.
    "& > .lib-press": {
      display: "grid",
      gridTemplate: '"art text" auto "art plot" 1fr / auto minmax(0, 1fr)',
      alignItems: "start",
      columnGap: 2,
      p: 1,
      pr: 6,
      boxSizing: "border-box",
      transition: "background-color 160ms ease",
      "&:hover": { bgcolor: "rgba(255, 255, 255, 0.05)" },
      "&:focus-visible": { outlineOffset: -2 },
    },
    "& .lib-art": { gridArea: "art", width: 176, borderRadius: 1, boxShadow: "none" },
    // The picture is inside the row's padding.
    "& .lib-spot": { top: 8, left: 8, right: "auto", width: 176, borderRadius: 1 },
    "& .lib-menu": { top: 8, right: 4, bgcolor: "transparent", "&:hover": { bgcolor: "rgba(255, 255, 255, 0.08)" } },
    "& .lib-text": { gridArea: "text", pt: 0.25 },
    "& .lib-name": { display: "block", fontSize: "0.9375rem", fontWeight: 600, lineHeight: 1.3 },
    "& .lib-left": { display: "block", mt: 0.25, fontSize: "0.75rem", lineHeight: 1.5, color: "text.secondary" },
    "& .lib-plot": { ...lines(3), gridArea: "plot", mt: 0.5, fontSize: "0.8125rem", lineHeight: 1.45, color: "text.secondary" },
  },

  [WIDE]: posters(168),
  [NARROW]: {
    ...posters(104),
    "& .lib-row > .lib-card": { width: "clamp(200px, 72cqw, 320px)" },
    "& .lib-row.lib-posters": { gap: 1.5 },
    "& .lib-row.lib-posters > .lib-card": { width: zoomed("clamp(104px, 31cqw, 140px)") },
    // There it is under both, as wide as the row. Only the menu's button is
    // in the way above it.
    "& .lib-episode > .lib-press": { gridTemplate: '"art text" auto "plot plot" auto / auto minmax(0, 1fr)', columnGap: 1.25 },
    "& .lib-episode .lib-art, & .lib-episode .lib-spot": { width: 128 },
    "& .lib-episode .lib-plot": { ...lines(2), mt: 1, mr: -5 },
    "& .lib-title": { fontSize: "0.8125rem" },
    // The seasons are a row of names there, which leaves the screen to the
    // episodes.
    "& .lib-seasons": { gap: 1, py: 0.5 },
    "& .lib-season": { width: "auto" },
    "& .lib-season .lib-art, & .lib-season .lib-note": { display: "none" },
    "& .lib-season .lib-press": { display: "flex", alignItems: "center", height: 36, px: 1.75, borderRadius: "18px", bgcolor: "rgba(255, 255, 255, 0.08)", transition: "background-color 160ms ease" },
    "& .lib-season .lib-title": { display: "block", m: 0, p: 0, fontSize: "0.875rem", whiteSpace: "nowrap" },
    "& .lib-season.chosen .lib-press": { bgcolor: "primary.main" },
    "& .lib-season.chosen .lib-title": { color: "#000" },
  },
  [TOUCH]: {
    "& .lib-card": { WebkitTouchCallout: "none", userSelect: "none" },
    "& .lib-grid .lib-menu, & .lib-posters .lib-menu": { opacity: 0, pointerEvents: "none" },
    // A press on a poster opens its page, which has the button that plays
    // it. A button on every poster is in the way of the picture, and of a
    // thumb that scrolls.
    "& .lib-grid .lib-spot.poster, & .lib-posters .lib-spot.poster": { display: "none" },
    // All of an episode's picture plays it.
    "& .lib-episode .lib-go": {
      position: "absolute",
      inset: 0,
      width: "100%",
      height: "100%",
      borderRadius: 1,
      bgcolor: "transparent",
      "&::after": { display: "none" },
      "&:active": { transform: "none", bgcolor: "rgba(0, 0, 0, 0.3)" },
      "& > svg": { boxSizing: "content-box", p: "5px", borderRadius: "50%", fontSize: 22, bgcolor: "rgba(0, 0, 0, 0.6)" },
    },
  },
  // The art lifts and the overlay buttons show while the pointer is on a card.
  [HOVER]: {
    "& .lib-card:hover .lib-art > img": { transform: "scale(1.05)" },
    // With a mouse they show once they are needed, a poster's in the middle.
    "& .lib-spot.poster": { alignItems: "center", justifyContent: "center" },
    "& .quiet > .lib-go": { bgcolor: "primary.main", color: "#000", boxShadow: "0 4px 16px rgba(0, 0, 0, 0.5)", opacity: 0 },
    "& .poster > .lib-go": { width: 48, height: 48, "& > svg": { fontSize: 32 } },
    "& .lib-card:hover .lib-spot.quiet": { bgcolor: "rgba(0, 0, 0, 0.3)" },
    "& .lib-card:hover .lib-go, & .lib-card:focus-within .lib-go": { opacity: 1 },
    "& .lib-go:hover": { transform: "scale(1.1)" },
    "& .lib-grid .lib-menu, & .lib-posters .lib-menu": { opacity: 0, transition: "opacity 160ms ease" },
    "& .lib-grid .lib-card:hover .lib-menu, & .lib-grid .lib-card:focus-within .lib-menu, & .lib-posters .lib-card:hover .lib-menu, & .lib-posters .lib-card:focus-within .lib-menu":
      { opacity: 1 },
    "& .lib-away:hover .lib-get": { bgcolor: "primary.main", color: "#000" },
  },
};

// The video starts moving when the mouse goes down, before the click.
export const primesOnPress = (file) => ({
  onPointerDown: (event) => {
    if (event.pointerType === "mouse" && event.button === 0) primeVideoPlay(file);
  },
});

const namedColors = (name) => ({ background: `linear-gradient(160deg, hsl(${trackHue({ title: name })} 42% 32%), hsl(${(trackHue({ title: name }) + 40) % 360} 48% 14%))` });

/**
 * Art is the picture of a video: a poster, or a still. `name` is what a
 * poster that is missing says in its place.
 */
export function Art({ src, poster, name, children }) {
  const [failed, setFailed] = useState("");
  return (
    <span className={poster ? "lib-art poster" : "lib-art"}>
      {src && src !== failed ? (
        <img src={src} alt="" loading="lazy" decoding="async" draggable={false} referrerPolicy="no-referrer" onError={() => setFailed(src)} />
      ) : name ? (
        <span className="lib-named" style={namedColors(name)} aria-hidden="true">
          <MovieOutlinedIcon />
          {/* A still has its name beside it or over it already. */}
          {poster ? <span>{name}</span> : null}
        </span>
      ) : (
        <MovieOutlinedIcon className="lib-none" />
      )}
      {children}
    </span>
  );
}

// What lies over the picture of a video: how far it was watched, and a tick
// on one that was watched to its end. One that was started again shows how
// far it is instead.
function Overlay({ file }) {
  const share = watchedShare(file);
  return (
    <>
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

// The button that plays the video of a card. The rest of the card says more
// about it. It is beside the card's own button and not in it, as a button
// cannot hold a button.
function PlayButton({ file, label, onPlay, look = "" }) {
  return (
    <span className={`lib-spot ${look}`}>
      <button type="button" className="lib-go" aria-label={label} {...primesOnPress(file)} onClick={() => onPlay(file)}>
        <PlayArrowRoundedIcon />
      </button>
    </span>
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

/**
 * A show or a movie in the grid. Pressing it opens its page, and a movie has
 * a button that plays it. onOpen and onMenu are given `item`. `note` is a line
 * in place of the year and the rest.
 */
export const PosterCard = memo(function PosterCard({ item, note, onOpen, onPlay, onMenu }) {
  const { file, title, year } = item;
  return (
    <div className="lib-card">
      <button type="button" className="lib-press" aria-label={`About ${title}`} onClick={() => onOpen(item)}>
        <Art poster src={item.art} name={title}>
          {file ? <Overlay file={file} /> : item.current ? <span className="lib-at">{shortCode(item.current)}</span> : null}
          {inLine(file) ? <span className="lib-at quiet">{file.status === "converting" ? "Converting" : "In line"}</span> : null}
        </Art>
        <span className="lib-title">{title}</span>
        {note ? (
          <span className="lib-note">{note}</span>
        ) : (
          <span className="lib-detail">
            {year ? <span>{year}</span> : null}
            <Rating value={item.rating} />
            <span>{file ? runtimeLabel(file) : plural(seasonCount(item), "season")}</span>
          </span>
        )}
      </button>
      {file ? <PlayButton look="poster quiet" file={file} label={`Play ${title}`} onPlay={onPlay} /> : null}
      {onMenu ? <MenuButton label={`${title} actions`} onClick={(event) => onMenu(event, item)} /> : null}
    </div>
  );
});

/**
 * One season of a show, with its poster, or its number when it has none.
 * Pressing it lists its episodes.
 */
export const SeasonCard = memo(function SeasonCard({ entry, chosen, onPick }) {
  const { season, episodes, art } = entry;
  const special = season === SPECIALS;
  return (
    <div className={`lib-card lib-season${chosen ? " chosen" : ""}`}>
      <button type="button" className="lib-press" aria-pressed={chosen} aria-label={seasonName(season)} onClick={() => onPick(season)}>
        {art ? (
          <Art poster src={art} />
        ) : (
          <span className="lib-art poster">
            <span className="lib-season-number">{special ? <StarRoundedIcon fontSize="inherit" /> : season}</span>
          </span>
        )}
        <span className="lib-title">{seasonName(season)}</span>
        <span className="lib-note">{plural(episodes.length, special ? "special" : "episode")}</span>
      </button>
    </div>
  );
});

/**
 * A film, a show or a season that is suggested and not on the device.
 * Pressing it looks for it.
 */
export const FoundCard = memo(function FoundCard({ item, onFind }) {
  const { title, year, season, about } = item;
  const name = season ? `${title}, season ${season}` : title;
  return (
    <div className="lib-card lib-away">
      <button type="button" className="lib-press" aria-label={`Look for ${name} to download`} title={about} onClick={() => onFind(item)}>
        <Art poster src={item.art} name={title}>
          <span className="lib-get">{DOWNLOAD}</span>
        </Art>
        <span className="lib-title">{title}</span>
        <span className="lib-note">{season ? `Season ${season} is out` : year || "Not here yet"}</span>
      </button>
    </div>
  );
});

/**
 * A film or a show that was started, with the episode it was left at. Its
 * play button carries on, and the rest of it opens the film's or the show's
 * page, as it does in the grid.
 */
export const ContinueCard = memo(function ContinueCard({ show, file, onOpen, onPlay, onRemove }) {
  const title = show ? show.title : libraryTitle(file);
  return (
    <div className="lib-card">
      <button type="button" className="lib-press" aria-label={`About ${title}`} onClick={() => onOpen(show || { file })}>
        <Art src={stillThumb(file)} name={title}>
          <span className="lib-caption">
            <span>{title}</span>
            <span>{show ? dotted(shortCode(file), file.episodeTitle) : remainingLabel(file)}</span>
          </span>
          <Overlay file={file} />
        </Art>
      </button>
      <PlayButton file={file} label={`Continue ${title}`} onPlay={onPlay} />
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
            // A thumb gets more to press than there is to see.
            "@media (pointer: coarse)": { "&::after": { content: '""', position: "absolute", inset: -9 } },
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

/**
 * An episode on its show's page, or in the results of a search, where it says
 * which show it is of. Pressing it opens its page, and the button on its
 * picture plays it.
 */
export const EpisodeRow = memo(function EpisodeRow({ file, withShow, onOpen, onPlay, onEdit }) {
  const name = withShow ? dotted(libraryTitle(file), shortCode(file), file.episodeTitle) : episodeName(file);
  const left = dotted(remainingLabel(file) || runtimeLabel(file), lineLabel(file));
  return (
    <div className="lib-card lib-episode">
      <button type="button" className="lib-press" aria-label={`About ${name}`} onClick={() => onOpen(file)}>
        <Art src={stillThumb(file)} name={libraryTitle(file)}>
          <Overlay file={file} />
        </Art>
        <span className="lib-text">
          <span className="lib-name">{name}</span>
          {left ? <span className="lib-left">{left}</span> : null}
        </span>
        {file.plot ? <span className="lib-plot">{file.plot}</span> : null}
      </button>
      <PlayButton look="quiet" file={file} label={`Play ${name}`} onPlay={onPlay} />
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
