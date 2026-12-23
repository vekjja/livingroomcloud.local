// The pieces of the music window that there are many of: covers, the cards
// of albums, artists and playlists, and the rows of songs. They are plain
// elements with one set of styles on the list that holds them, and each is
// drawn again only when what it shows changes.

import React, { memo, useState } from "react";
import { Skeleton } from "@mui/material";
import { alpha } from "@mui/material/styles";
import { labelSx } from "../../common/controls";
import { DOWNLOAD } from "../../common/DownloadGlyph";
import { SortableQueue, SortableQueueItem } from "../../common/QueueRow";
import { plural } from "../../../utils/format";
import { coverUrl } from "../../../utils/musicLibrary";
import { useEvent } from "../../../utils/useEvent";
import { zoomed } from "../library/PosterSize";
import { useGrowingList } from "../library/useGrowingList";
import { dotted } from "../movie/libraryModel";
import { discsOf, playTime, songLength } from "./musicModel";
import { Equalizer, initials, trackHue } from "./musicUi";

// Touch screens have no hover, so what shows on hover stays visible there.
const HOVER = "@media (hover: hover) and (pointer: fine)";
const NARROW = "@container (max-width: 459.95px)";
const ROOMY = "@container (min-width: 640px)";
const WIDE = "@container (min-width: 1100px)";

const cover = { position: "absolute", inset: 0 };
const middle = { display: "flex", alignItems: "center", justifyContent: "center" };
const oneLine = { display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" };
const lines = (most) => ({ display: "-webkit-box", WebkitLineClamp: most, WebkitBoxOrient: "vertical", overflow: "hidden" });
const plainButton = { p: 0, border: 0, background: "none", color: "inherit", font: "inherit", cursor: "pointer", WebkitTapHighlightColor: "transparent" };
// The covers are as big as the library's slider says.
const grid = (width) => ({ "& .mu-grid": { gridTemplateColumns: `repeat(auto-fill, minmax(${zoomed(`${width}px`)}, 1fr))` } });

// The icons of a row are drawn by hand: a list has thousands of rows, and
// these cost next to nothing.
const icon = (d) => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d={d} />
  </svg>
);
const PLAY = icon("M8 6.82v10.36c0 .79.87 1.27 1.54.84l8.14-5.18c.62-.39.62-1.29 0-1.69L9.54 5.98C8.87 5.55 8 6.03 8 6.82z");
const HEART = icon(
  "M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"
);
const HEART_OUTLINE = icon(
  "M16.5 3c-1.74 0-3.41.81-4.5 2.09C10.91 3.81 9.24 3 7.5 3 4.42 3 2 5.42 2 8.5c0 3.78 3.4 6.86 8.55 11.54L12 21.35l1.45-1.32C18.6 15.36 22 12.28 22 8.5 22 5.42 19.58 3 16.5 3zm-4.4 15.55l-.1.1-.1-.1C7.14 14.24 4 11.39 4 8.5 4 6.5 5.5 5 7.5 5c1.54 0 3.04.99 3.57 2.36h1.87C13.46 5.99 14.96 5 16.5 5c2 0 3.5 1.5 3.5 3.5 0 2.89-3.14 5.74-7.9 10.05z"
);
const MORE = icon(
  "M6 10c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm12 0c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm-6 0c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2z"
);
const ADD = icon("M18 13h-5v5c0 .55-.45 1-1 1s-1-.45-1-1v-5H6c-.55 0-1-.45-1-1s.45-1 1-1h5V6c0-.55.45-1 1-1s1 .45 1 1v5h5c.55 0 1 .45 1 1s-.45 1-1 1z");

/** For the element that scrolls. What is in it fits itself to its width. */
export const musicSx = {
  containerType: "inline-size",
  "& svg": { width: "1em", height: "1em", fill: "currentColor", flex: "0 0 auto" },

  // A cover is square, and an artist's is round.
  "& .mu-art": {
    position: "relative",
    display: "block",
    overflow: "hidden",
    width: "100%",
    aspectRatio: "1",
    borderRadius: 1.5,
    bgcolor: "rgba(255, 255, 255, 0.06)",
    containerType: "inline-size",
    "&.round": { borderRadius: "50%" },
    "& > img": { ...cover, width: "100%", height: "100%", objectFit: "cover" },
    // In place of a cover: the initials on a color that is always the same
    // for that name.
    "& > .mu-none": { ...cover, ...middle, fontSize: "38cqw", fontWeight: 800, letterSpacing: "0.02em", color: "rgba(255, 255, 255, 0.92)", userSelect: "none" },
    "& > .mu-heart": { background: (theme) => `linear-gradient(135deg, ${theme.palette.activity.paused}, ${theme.palette.primary.main})`, color: "#fff" },
    "& > .mu-four": { ...cover, display: "grid", gridTemplate: "1fr 1fr / 1fr 1fr", "& > img": { width: "100%", height: "100%", objectFit: "cover" } },
  },

  // What comes after the part of a long grid or list that is drawn. It
  // reaches a few screens back up over it, unseen, so that the next part is
  // drawn before the end of this one is on the screen.
  "& .mu-more": { height: 1600, mt: "-1600px", visibility: "hidden", pointerEvents: "none" },
  "& .mu-grid": { display: "grid", columnGap: 2, rowGap: 2.5, gridTemplateColumns: `repeat(auto-fill, minmax(${zoomed("132px")}, 1fr))` },
  // A shelf is one row that scrolls sideways. The space around it is for the
  // shadows of its covers.
  // It reaches the edges of what it is in, which the library says how far
  // away are.
  "& .mu-row": {
    display: "flex",
    gap: 2,
    overflowX: "auto",
    scrollSnapType: "x proximity",
    pt: 0.5,
    pb: 1,
    ml: "calc(var(--lib-l, 4px) * -1)",
    mr: "calc(var(--lib-r, 4px) * -1)",
    pl: "var(--lib-l, 4px)",
    pr: "var(--lib-r, 4px)",
    scrollPaddingLeft: "var(--lib-l, 4px)",
  },
  "& .mu-row > .mu-card": { flex: "0 0 auto", width: zoomed("clamp(112px, 17cqw, 148px)"), scrollSnapAlign: "start" },
  // More suggestions may still be found. A row that snaps would follow the
  // card it started with, and hide the better ones that come before it.
  "& .mu-row.loose": { scrollSnapType: "none" },
  "& .mu-card": { position: "relative", minWidth: 0 },
  "& .mu-press": {
    ...plainButton,
    display: "block",
    width: "100%",
    borderRadius: 1.5,
    textAlign: "left",
    // A press is felt: the cover gives a little, and comes back.
    "&:active .mu-art": { transform: "scale(0.965)", opacity: 0.85 },
    "&:focus-visible": { outline: "2px solid", outlineColor: "primary.main", outlineOffset: 2 },
  },
  "& .mu-card .mu-art": { boxShadow: "0 6px 18px rgba(0, 0, 0, 0.45)", transition: "transform 140ms cubic-bezier(0.2, 0.8, 0.2, 1), opacity 140ms ease" },
  "& .mu-title": { ...lines(2), mt: 1, px: 0.25, fontSize: "0.875rem", fontWeight: 600, lineHeight: 1.3 },
  "& .mu-detail": { ...oneLine, mt: 0.25, px: 0.25, fontSize: "0.75rem", lineHeight: 1.5, color: "text.secondary" },
  "& .mu-card.artist": { textAlign: "center", "& .mu-press": { textAlign: "center" } },

  // Where the play button of a card is: in the corner of its cover. Only
  // the button itself takes a press.
  "& .mu-spot": {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    aspectRatio: "1",
    display: "flex",
    alignItems: "flex-end",
    justifyContent: "flex-end",
    boxSizing: "border-box",
    p: "8px",
    pointerEvents: "none",
  },
  "& .mu-go": {
    ...plainButton,
    ...middle,
    position: "relative",
    width: 40,
    height: 40,
    borderRadius: "50%",
    bgcolor: "primary.main",
    color: "#000",
    fontSize: 28,
    boxShadow: "0 6px 16px rgba(0, 0, 0, 0.5)",
    pointerEvents: "auto",
    transition: "opacity 160ms ease, transform 160ms ease",
    "&:active": { transform: "scale(0.94)" },
    "&:focus-visible": { opacity: 1, transform: "none", outline: "2px solid #fff", outlineOffset: 2 },
    // A little around it counts as well.
    "&::after": { content: '""', position: "absolute", inset: -6, borderRadius: "50%" },
  },

  // The menu of a card, in the other corner.
  "& .mu-menu": {
    ...plainButton,
    ...middle,
    position: "absolute",
    top: 6,
    right: 6,
    width: 30,
    height: 30,
    borderRadius: "50%",
    bgcolor: "rgba(0, 0, 0, 0.6)",
    color: "#fff",
    fontSize: 20,
    "&:hover": { bgcolor: "rgba(0, 0, 0, 0.85)" },
    "&:focus-visible": { opacity: 1, outline: "2px solid", outlineColor: "primary.main" },
  },

  // Something that is suggested and not on the device. Its picture is a
  // little darker, and says what a press does.
  "& .mu-away": {
    "& .mu-art > img": { filter: "brightness(0.82)" },
    "& .mu-get": {
      ...middle,
      position: "absolute",
      left: 8,
      bottom: 8,
      width: 30,
      height: 30,
      borderRadius: "50%",
      bgcolor: "rgba(0, 0, 0, 0.72)",
      color: "primary.main",
      fontSize: 20,
    },
  },
  "& .mu-note": { ...lines(2), mt: 0.25, px: 0.25, fontSize: "0.75rem", lineHeight: 1.4, color: "text.secondary" },
  // The first card of the playlists makes a new one.
  "& .mu-new .mu-none": { bgcolor: "rgba(255, 255, 255, 0.06)", color: "primary.main", fontSize: "44cqw" },

  // The tiles on top: what was played last, to get back to in one press.
  // The rows of songs.
  "& .song": {
    display: "flex",
    alignItems: "center",
    gap: "4px",
    minHeight: 52,
    pr: "2px",
    borderRadius: "6px",
    transition: "background-color 160ms ease",
    contentVisibility: "auto",
    containIntrinsicSize: "auto 52px",
    "&:hover, &:focus-within": { bgcolor: "rgba(255, 255, 255, 0.06)" },
  },
  "& .song-press": {
    ...plainButton,
    flex: "1 1 auto",
    minWidth: 0,
    alignSelf: "stretch",
    display: "flex",
    alignItems: "center",
    gap: "12px",
    p: "6px 8px",
    borderRadius: "6px",
    textAlign: "left",
    "&:focus-visible": { outline: "2px solid", outlineColor: "primary.main", outlineOffset: -2 },
  },
  // An album on several discs has a heading for each.
  "& .mu-disc": {
    ...labelSx,
    display: "flex",
    alignItems: "baseline",
    gap: "10px",
    m: 0,
    p: "18px 8px 6px",
    fontSize: "0.75rem",
    "& span": { fontWeight: 500, letterSpacing: 0, textTransform: "none", color: "text.secondary" },
  },
  "& .song-no": { ...middle, flex: "0 0 auto", width: 24, fontSize: "0.875rem", color: "text.secondary", fontVariantNumeric: "tabular-nums" },
  "& .song-art": { position: "relative", flex: "0 0 auto", width: 40, height: 40 },
  "& .song-art .mu-art": { borderRadius: "4px" },
  "& .song-over": { ...cover, ...middle, borderRadius: "4px", bgcolor: "rgba(0, 0, 0, 0.6)", color: "primary.main", fontSize: 24 },
  "& .song-text": { flex: "1 1 0", minWidth: 0 },
  "& .song-title": { ...oneLine, fontSize: "0.9375rem", fontWeight: 600, lineHeight: 1.3 },
  "& .song-artist": { ...oneLine, fontSize: "0.8125rem", lineHeight: 1.35, color: "text.secondary" },
  "& .song-album": { ...oneLine, display: "none", flex: "0.8 1 0", minWidth: 0, fontSize: "0.8125rem", color: "text.secondary" },
  "& .song-time": { flex: "0 0 auto", minWidth: 36, textAlign: "right", fontSize: "0.8125rem", color: "text.secondary", fontVariantNumeric: "tabular-nums" },
  "& .song-like, & .song-more": {
    ...plainButton,
    ...middle,
    flex: "0 0 auto",
    width: 36,
    height: 36,
    borderRadius: "50%",
    fontSize: 20,
    color: "rgba(255, 255, 255, 0.6)",
    "&:hover": { color: "#fff", bgcolor: "rgba(255, 255, 255, 0.08)" },
    "&:focus-visible": { outline: "2px solid", outlineColor: "primary.main", outlineOffset: -2, opacity: 1 },
  },
  "& .song-like.on": { color: "primary.main" },
  "& .song.on": {
    bgcolor: (theme) => alpha(theme.palette.primary.main, 0.1),
    "& .song-title, & .song-no": { color: "primary.main" },
  },

  [ROOMY]: {
    "& .song-album": { display: "block" },
    ...grid(150),
  },
  [WIDE]: grid(172),
  [NARROW]: {
    ...grid(104),
    "& .mu-grid, & .mu-row": { columnGap: 1.5 },
    "& .mu-title": { fontSize: "0.8125rem" },
    "& .mu-row > .mu-card": { width: zoomed("clamp(112px, 36cqw, 150px)") },
    "& .song-press": { gap: "10px", px: "4px" },
    "& .song-time": { display: "none" },
    // A row with one line of words has the room.
    "& .song.lone .song-time": { display: "block" },
  },
  // A touch screen: a card's menu opens by a long press (see heldMenu.js).
  "@media (hover: none), (pointer: coarse)": {
    "& .mu-card": { WebkitTouchCallout: "none", userSelect: "none" },
    "& .mu-card .mu-menu": { opacity: 0, pointerEvents: "none" },
    // A press on a cover opens its page, which has the button that plays
    // it, and so has the menu. A button on every cover is in the way of the
    // picture, and of a thumb that scrolls.
    "& .mu-card .mu-spot": { display: "none" },
  },
  // With a mouse the buttons show once they are needed.
  [HOVER]: {
    "& .mu-card .mu-go": { opacity: 0, transform: "translateY(6px)" },
    "& .mu-card:hover .mu-go, & .mu-card:focus-within .mu-go": { opacity: 1, transform: "none" },
    "& .mu-go:hover": { transform: "scale(1.06) !important" },
    "& .mu-menu": { opacity: 0, transition: "opacity 160ms ease" },
    "& .mu-card:hover .mu-menu, & .mu-card:focus-within .mu-menu": { opacity: 1 },
    "& .mu-away:hover .mu-get": { bgcolor: "primary.main", color: "#000" },
    "& .song-like:not(.on), & .song-more": { opacity: 0 },
    "& .song:hover .song-like, & .song:hover .song-more, & .song:focus-within .song-like, & .song:focus-within .song-more": { opacity: 1 },
  },
};

const tileColors = (info) => ({ background: `linear-gradient(135deg, hsl(${trackHue(info)} 65% 46%), hsl(${(trackHue(info) + 50) % 360} 70% 26%))` });

/**
 * Cover is the picture of a song or an album. Without one it is the
 * initials of `info`, { title, artist }, on a color of their own.
 */
export function Cover({ cover: name, info, round, small }) {
  const [failed, setFailed] = useState("");
  return (
    <span className={round ? "mu-art round" : "mu-art"}>
      {name && name !== failed ? (
        <img src={coverUrl(name, small)} alt="" loading="lazy" draggable={false} onError={() => setFailed(name)} />
      ) : (
        <span className="mu-none" style={tileColors(info)}>
          {initials(info)}
        </span>
      )}
    </span>
  );
}

/** The picture of anything that has a page: an album, an artist, a playlist, the liked songs. */
export function ItemArt({ item, small }) {
  if (item.kind === "liked") {
    return (
      <span className="mu-art">
        <span className="mu-none mu-heart">{HEART}</span>
      </span>
    );
  }
  if (item.kind === "playlist") {
    const { covers } = item;
    if (covers.length < 4) return <Cover cover={covers[0]} info={{ title: item.title }} small={small} />;
    return (
      <span className="mu-art">
        <span className="mu-four">
          {covers.map((name) => (
            <img key={name} src={coverUrl(name, true)} alt="" loading="lazy" draggable={false} />
          ))}
        </span>
      </span>
    );
  }
  if (item.kind === "artist") return <Cover round cover={item.cover} info={{ artist: item.name }} small={small} />;
  return <Cover cover={item.cover} info={{ title: item.title }} small={small} />;
}

export const nameOf = (item) => item.title || item.name;

function detailOf(item) {
  if (item.kind === "album") return item.year ? `${item.year} · ${item.artist}` : item.artist;
  if (item.kind === "artist") return item.albums.length ? plural(item.albums.length, "album") : plural(item.songs.length, "song");
  return plural(item.songs.length, "song");
}

/**
 * An album, an artist or a playlist in a grid or a shelf. Pressing it opens
 * its page, its button plays it, and it has a menu. `note` is a line in place
 * of what it says of itself.
 */
export const ItemCard = memo(function ItemCard({ item, note, onOpen, onPlay, onMenu }) {
  const name = nameOf(item);
  return (
    <div className={item.kind === "artist" ? "mu-card artist" : "mu-card"}>
      <button type="button" className="mu-press" aria-label={`Open ${name}`} onClick={() => onOpen(item)}>
        <ItemArt item={item} />
        <span className="mu-title">{name}</span>
        {note ? <span className="mu-note">{note}</span> : <span className="mu-detail">{detailOf(item)}</span>}
      </button>
      {item.songs.length ? (
        <span className="mu-spot">
          <button type="button" className="mu-go" aria-label={`Play ${name}`} onClick={() => onPlay(item)}>
            {PLAY}
          </button>
        </span>
      ) : null}
      {onMenu && item.kind !== "liked" ? (
        <button type="button" className="mu-menu" aria-label={`${name} actions`} onClick={(event) => onMenu(event, item)}>
          {MORE}
        </button>
      ) : null}
    </div>
  );
});

/**
 * An album or an artist that is suggested and not on the device. Pressing it
 * looks for it.
 */
export const FoundCard = memo(function FoundCard({ item, note, onFind }) {
  const { kind, title, artist, art } = item;
  const [failed, setFailed] = useState(false);
  const name = artist ? `${title} by ${artist}` : title;
  return (
    <div className={kind === "artist" ? "mu-card mu-away artist" : "mu-card mu-away"}>
      <button type="button" className="mu-press" aria-label={`Look for ${name} to download`} onClick={() => onFind(item)}>
        <span className={kind === "artist" ? "mu-art round" : "mu-art"}>
          {art && !failed ? (
            <img src={art} alt="" loading="lazy" draggable={false} referrerPolicy="no-referrer" onError={() => setFailed(true)} />
          ) : (
            <span className="mu-none" style={tileColors({ title, artist })}>
              {initials({ title, artist })}
            </span>
          )}
          <span className="mu-get">{DOWNLOAD}</span>
        </span>
        <span className="mu-title">{title}</span>
        <span className="mu-note">{note || artist || "Not here yet"}</span>
      </button>
    </div>
  );
});

/** The card that makes a new playlist. */
export function NewPlaylistCard({ onPress }) {
  return (
    <div className="mu-card mu-new">
      <button type="button" className="mu-press" aria-label="New playlist" onClick={onPress}>
        <span className="mu-art">
          <span className="mu-none">{ADD}</span>
        </span>
        <span className="mu-title">New playlist</span>
        <span className="mu-detail">Pick your songs</span>
      </button>
    </div>
  );
}

const SongRow = memo(function SongRow({ song, index, number, lone, on, moving, liked, grip, onPlay, onLike, onMenu }) {
  return (
    <div className={`song${on ? " on" : ""}${lone ? " lone" : ""}`}>
      {grip}
      <button
        type="button"
        className="song-press"
        aria-current={on ? "true" : undefined}
        aria-label={`Play ${song.title} by ${song.artist}`}
        onClick={() => onPlay(index)}
      >
        {number ? (
          <span className="song-no">{on ? <Equalizer moving={moving} size={14} /> : number}</span>
        ) : (
          <span className="song-art">
            <Cover cover={song.cover} info={song} small />
            {on ? (
              <span className="song-over">
                <Equalizer moving={moving} size={16} />
              </span>
            ) : null}
          </span>
        )}
        <span className="song-text">
          <span className="song-title">{song.title}</span>
          {lone ? null : <span className="song-artist">{song.artist}</span>}
        </span>
        {number ? null : <span className="song-album">{song.album}</span>}
      </button>
      <button
        type="button"
        className={liked ? "song-like on" : "song-like"}
        aria-pressed={liked}
        aria-label={liked ? `Take ${song.title} out of Liked Songs` : `Like ${song.title}`}
        onClick={() => onLike(song)}
      >
        {liked ? HEART : HEART_OUTLINE}
      </button>
      <span className="song-time">{songLength(song.durationMs)}</span>
      <button type="button" className="song-more" aria-label={`More for ${song.title}`} onClick={(event) => onMenu(event, song, index)}>
        {MORE}
      </button>
    </div>
  );
});

/**
 * SongList is a list of songs. Pressing one plays the list from there.
 * @param {Object} props
 * @param {Object[]} props.songs
 * @param {Object} props.source - What the list is, for whoever plays it: { kind, key, label }.
 * @param {boolean} [props.numbered] - An album: a number in place of each cover, and a heading for each disc unless the first is all there is.
 * @param {string} [props.by] - Who the album is by. A song by them does not say so again, and says how long it is.
 * @param {string} props.current - The path of the song that is on.
 * @param {boolean} props.moving - It is playing, and not held.
 * @param {Set<string>} props.liked - The paths of the liked songs.
 * @param {(songs, index, source) => void} props.onPlay
 * @param {(song) => void} props.onLike
 * @param {(event, song, source) => void} props.onMenu
 * @param {(paths: string[]) => void} [props.onArrange] - The songs can be dragged into another order.
 */
export const SongList = memo(function SongList({ songs, source, numbered, by, current, moving, liked, onPlay, onLike, onMenu, onArrange }) {
  // A plain list, such as every song there is, is drawn a part at a time: a
  // library has thousands of songs, and each row is a dozen elements. An
  // album's list and one that can be put in order are short, and whole.
  const plain = !numbered && !onArrange;
  const drawn = useGrowingList(`songs ${source?.kind || ""} ${source?.key || ""} ${songs.length}`, plain ? songs.length : 0);
  const play = useEvent((index) => onPlay(songs, index, source));
  const menu = useEvent((event, song) => onMenu(event, song, source));
  const row = (song, index, grip, number) => (
    <SongRow
      key={song.path}
      song={song}
      index={index}
      number={number}
      // The album already says who it is by.
      lone={Boolean(by) && song.artist === by}
      grip={grip}
      on={song.path === current}
      moving={moving && song.path === current}
      liked={liked.has(song.path)}
      onPlay={play}
      onLike={onLike}
      onMenu={menu}
    />
  );
  if (numbered) {
    const discs = discsOf(songs);
    return discs.map(({ disc, from, songs: list }) => (
      <div key={disc}>
        {discs.length > 1 || disc > 1 ? (
          <h3 className="mu-disc">
            Disc {disc} <span>{dotted(plural(list.length, "song"), playTime(list))}</span>
          </h3>
        ) : null}
        {list.map((song, at) => row(song, from + at, null, at + 1))}
      </div>
    ));
  }
  if (!onArrange) {
    return (
      <div>
        {songs.slice(0, drawn.count).map((song, index) => row(song, index))}
        {drawn.count < songs.length ? <div className="mu-more" ref={drawn.end} aria-hidden="true" /> : null}
      </div>
    );
  }
  const paths = songs.map((song) => song.path);
  return (
    <SortableQueue ids={paths} onMove={(_, __, order) => onArrange(order)}>
      {songs.map((song, index) => (
        <SortableQueueItem key={song.path} id={song.path} label={song.title}>
          {(grip) => row(song, index, grip)}
        </SortableQueueItem>
      ))}
    </SortableQueue>
  );
});

/** The grid before the music has been read. */
export function GridSkeleton() {
  return (
    <div className="mu-grid">
      {Array.from({ length: 8 }, (_, index) => (
        <div key={index}>
          <Skeleton variant="rounded" sx={{ width: "100%", height: "auto", aspectRatio: "1", borderRadius: 1.5 }} />
          <Skeleton width="70%" sx={{ mt: 1 }} />
          <Skeleton width="40%" />
        </div>
      ))}
    </div>
  );
}
