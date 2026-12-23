import React, { useLayoutEffect, useRef } from "react";
import { Box, IconButton, Tooltip, Typography } from "@mui/material";
import MoreVertIcon from "@mui/icons-material/MoreVert";
import { plural } from "../../../utils/format";
import { scrollbarSx } from "../../common/controls";
import { shelfTitleSx } from "../library/Shelf";
import { EpisodeRow, SeasonCard } from "./LibraryCards";
import { MoreLikeThis } from "./SuggestionRows";
import { BackButton, TitleHero, plotSx } from "./TitlePage";
import { dotted, nextUp, seasonCount, seasonName, shortCode } from "./libraryModel";

/**
 * One show: what it is, and its episodes a season at a time.
 * @param {Object} props
 * @param {Object} props.show - From groupLibrary.
 * @param {number} props.season - The season to list.
 * @param {string} props.backLabel
 * @param {(file: Object) => void} props.onOpen - Opens an episode's page.
 * @param {Object} props.library - From groupLibrary.
 * @param {(item: Object) => void} props.onOpenTitle - Opens another movie or show.
 * @param {(file: Object) => void} [props.onEdit] - For an admin, as is the next.
 * @param {(event: Object, target: Object) => void} [props.onMenu] - Opens the
 *   menu for the show, or for one season of it.
 */
export default function ShowPage({ show, season, onSeason, backLabel, onBack, onOpen, onPlay, library, onOpenTitle, onEdit, onMenu }) {
  const { title, year } = show;
  const chosen = show.seasons.find((entry) => entry.season === season) || show.seasons[0];
  const up = nextUp(show);
  const only = show.seasons.length === 1;
  // The season that is listed is in sight, in a row of more than fit.
  const seasonsRef = useRef(null);
  useLayoutEffect(() => {
    const row = seasonsRef.current;
    const picked = row?.querySelector(".chosen");
    if (picked && row.scrollWidth > row.clientWidth) row.scrollLeft = picked.offsetLeft - (row.clientWidth - picked.offsetWidth) / 2;
  }, []);
  return (
    <>
      <BackButton label={backLabel} title={title} onClick={onBack} />
      <TitleHero
        about={show}
        facts={dotted(year, plural(seasonCount(show), "season"), plural(show.episodes.length, "episode"))}
        file={up}
        playLabel={`${show.current ? "Resume" : "Play"} ${shortCode(up)}`}
        onPlay={onPlay}
        onMenu={onMenu ? (event) => onMenu(event, { scope: "show", title, year, season: 0 }) : undefined}
      />

      {show.plot ? <Typography sx={plotSx}>{show.plot}</Typography> : null}

      <Box sx={{ display: "flex", alignItems: only ? "center" : "flex-start", gap: 1, mb: 1.5, "@container (max-width: 459.95px)": { alignItems: "center" } }}>
        {/* One season is nothing to pick from, so it is just named. */}
        {only ? (
          <Typography component="h3" sx={{ ...shelfTitleSx, flex: "1 1 auto", px: 0.5 }}>
            {dotted(seasonName(chosen.season), plural(chosen.episodes.length, "episode"))}
          </Typography>
        ) : (
          <Box ref={seasonsRef} className="lib-seasons" sx={{ flex: "1 1 auto", ...scrollbarSx }}>
            {show.seasons.map((entry) => (
              <SeasonCard key={entry.season} entry={entry} chosen={entry === chosen} onPick={onSeason} />
            ))}
          </Box>
        )}
        {onMenu ? (
          <Tooltip title={`${seasonName(chosen.season)} actions`}>
            <IconButton
              size="small"
              aria-label={`${title} ${seasonName(chosen.season).toLowerCase()} actions`}
              onClick={(event) => onMenu(event, { scope: "season", title, year, season: chosen.season })}
            >
              <MoreVertIcon fontSize="small" />
            </IconButton>
          </Tooltip>
        ) : null}
      </Box>

      <Box sx={{ display: "flex", flexDirection: "column", gap: 0.5 }}>
        {chosen.episodes.map((file) => (
          <EpisodeRow key={file.path} file={file} onOpen={onOpen} onPlay={onPlay} onEdit={onEdit} />
        ))}
      </Box>
      <Box sx={{ mt: 3 }}>
        <MoreLikeThis about={{ kind: "show", title, year }} library={library} onOpen={onOpenTitle} onPlay={onPlay} />
      </Box>
    </>
  );
}
