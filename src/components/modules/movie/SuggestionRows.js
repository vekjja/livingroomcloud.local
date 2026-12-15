// The shelves of suggestions: on the page of a film or a show, and in the
// player.

import React, { memo, useEffect, useMemo, useState } from "react";
import { Box, Typography } from "@mui/material";
import { labelSx, scrollbarSx } from "../../common/controls";
import { fetchSimilar, findToDownload, useCanFetch } from "../../../utils/suggestions";
import { FoundCard, PosterCard } from "./LibraryCards";
import { placeSimilar } from "./suggested";

const MOST_SIMILAR = 12;

/**
 * SuggestionRow is one row of posters: first the ones on the device, which
 * open and play like any other, then the ones that are not, which open the
 * torrent search.
 * @param {Object} props
 * @param {string} props.title
 * @param {{item: Object, because: string}[]} [props.here]
 * @param {Object[]} [props.away]
 * @param {(item: Object) => void} props.onOpen
 * @param {(file: Object) => void} props.onPlay
 */
export const SuggestionRow = memo(function SuggestionRow({ title, here = [], away = [], onOpen, onPlay }) {
  if (!here.length && !away.length) return null;
  return (
    <Box sx={{ mb: 3 }}>
      <Typography sx={{ ...labelSx, fontSize: "0.75rem", mb: 1 }}>{title}</Typography>
      <Box className="lib-row lib-posters" sx={scrollbarSx}>
        {here.map(({ item, because }) => (
          <PosterCard key={item.key} item={item} note={because ? `Because you watched ${because}` : ""} onOpen={onOpen} onPlay={onPlay} />
        ))}
        {away.map((item) => (
          <FoundCard key={item.key} item={item} onFind={findToDownload} />
        ))}
      </Box>
    </Box>
  );
});

/**
 * SuggestionGrid is the same as a grid, for the narrow panel beside the
 * player, and says so when there is nothing yet.
 */
export function SuggestionGrid({ here = [], away = [], onOpen, onPlay }) {
  if (!here.length && !away.length) {
    return <Typography sx={{ px: 0.5, fontSize: "0.875rem", color: "text.secondary" }}>Nothing like it in your library yet. Once there is, it shows up here.</Typography>;
  }
  return (
    <div className="lib-grid">
      {here.map(({ item, because }) => (
        <PosterCard key={item.key} item={item} note={because ? `Because you watched ${because}` : ""} onOpen={onOpen} onPlay={onPlay} />
      ))}
      {away.map((item) => (
        <FoundCard key={item.key} item={item} onFind={findToDownload} />
      ))}
    </div>
  );
}

/**
 * useSimilar answers with what is like a film or a show, sorted as
 * SuggestionRow wants it. `about` is { kind, title, year, imdb }, or null for
 * nothing.
 */
export function useSimilar(about, library) {
  const [found, setFound] = useState({ key: "", items: [] });
  const key = about ? JSON.stringify(about) : "";
  useEffect(() => {
    if (!key) return undefined;
    let current = true;
    fetchSimilar(JSON.parse(key)).then(
      (items) => current && setFound({ key, items }),
      (err) => console.warn("✨ Could not look for something similar:", err.message)
    );
    return () => {
      current = false;
    };
  }, [key]);
  const canFetch = useCanFetch(Boolean(about));
  const items = found.key === key ? found.items : null;
  return useMemo(() => {
    const { here, away } = placeSimilar(library, items || [], MOST_SIMILAR);
    return { here, away: canFetch ? away.slice(0, Math.max(4, MOST_SIMILAR - here.length)) : [] };
  }, [library, items, canFetch]);
}

/** MoreLikeThis is that row for one film or show. */
export function MoreLikeThis({ about, library, onOpen, onPlay }) {
  const { here, away } = useSimilar(about, library);
  return <SuggestionRow title="More like this" here={here} away={away} onOpen={onOpen} onPlay={onPlay} />;
}
