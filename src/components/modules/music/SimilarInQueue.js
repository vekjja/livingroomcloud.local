import React from "react";
import { Box } from "@mui/material";
import { DOWNLOAD } from "../../common/DownloadGlyph";
import { labelSx } from "../../common/controls";
import { plural } from "../../../utils/format";
import { findToDownload } from "../../../utils/suggestions";
import { ItemArt } from "./MusicCards";
import { useLikeArtist } from "./MusicPages";

const MOST = 6;

/**
 * SimilarInQueue is who is like the artist that plays, at the end of the
 * queue. One who is on the device opens, and another is looked for.
 * @param {Object} props
 * @param {Object} [props.song] - What plays.
 * @param {Object} props.library
 * @param {(item: Object) => void} props.onOpen
 */
export default function SimilarInQueue({ song, library, onOpen }) {
  const { here, away } = useLikeArtist(song?.by || "", library);
  const albums = away.filter((item) => item.kind === "album");
  const rows = [
    ...here.slice(0, MOST).map((item) => ({ key: item.key, art: <ItemArt item={item} small />, title: item.name, detail: plural(item.songs.length, "song"), press: () => onOpen(item) })),
    ...[...away.filter((item) => item.kind === "artist"), ...albums].map((item) => ({
      key: item.key,
      art: (
        <span className={item.kind === "artist" ? "mu-art round" : "mu-art"}>
          {item.art ? <img src={item.art} alt="" loading="lazy" referrerPolicy="no-referrer" /> : null}
        </span>
      ),
      title: item.title,
      detail: item.artist || "Not here yet",
      get: true,
      press: () => findToDownload(item),
    })),
  ].slice(0, MOST);
  if (!rows.length) return null;
  return (
    <>
      <Box sx={{ ...labelSx, display: "flex", alignItems: "center", minHeight: 28, mt: 1, mb: 0.5, px: 1 }}>Similar to {song.by}</Box>
      {rows.map((row) => (
        <div key={row.key} className="song">
          <button type="button" className="song-press" aria-label={row.get ? `Look for ${row.title} to download` : `Open ${row.title}`} onClick={row.press}>
            <span className="song-art">{row.art}</span>
            <span className="song-text">
              <span className="song-title">{row.title}</span>
              <span className="song-artist">{row.detail}</span>
            </span>
            {row.get ? (
              <Box component="span" sx={{ display: "flex", fontSize: 20, color: "primary.main" }}>
                {DOWNLOAD}
              </Box>
            ) : null}
          </button>
        </div>
      ))}
    </>
  );
}
