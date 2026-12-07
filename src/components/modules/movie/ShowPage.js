import React from "react";
import { Box, Button, Chip, IconButton, Tooltip, Typography } from "@mui/material";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import MoreVertIcon from "@mui/icons-material/MoreVert";
import PlayArrowRoundedIcon from "@mui/icons-material/PlayArrowRounded";
import { imdbUrl } from "../../../utils/videoLibrary";
import { plural } from "../../../utils/format";
import { primaryPillSx, scrollbarSx } from "../../common/controls";
import { Art, EpisodeRow, Rating, primesOnPress } from "./LibraryCards";
import { dotted, nextUp, shortCode } from "./libraryModel";

const NARROW = "@container (max-width: 459.95px)";

/** For a row of chips of which one is on. */
export const chipLook = (on) => ({
  color: on ? "primary" : "default",
  variant: on ? "filled" : "outlined",
  sx: { fontWeight: 600, flex: "0 0 auto", ...(on ? { color: "#000" } : { borderColor: "rgba(255,255,255,0.2)" }) },
});

/**
 * One show: what it is, and its episodes a season at a time.
 * @param {Object} props
 * @param {Object} props.show - From groupLibrary.
 * @param {number} props.season - The season to list.
 * @param {(file: Object) => void} [props.onEdit] - For an admin, as is the next.
 * @param {(event: Object, target: Object) => void} [props.onMenu] - Opens the
 *   menu for the show, or for one season of it.
 */
export default function ShowPage({ show, season, onSeason, onBack, onPlay, onEdit, onMenu }) {
  const { title, year } = show;
  const chosen = show.seasons.find((entry) => entry.season === season) || show.seasons[0];
  const up = nextUp(show);
  const link = imdbUrl(show.imdbId);
  return (
    <>
      <Button
        startIcon={<ArrowBackIcon />}
        onClick={onBack}
        size="small"
        sx={{ fontWeight: 600, color: "text.secondary", mb: 1, "&:hover": { color: "primary.main" } }}
      >
        Library
      </Button>
      <Box sx={{ position: "relative", overflow: "hidden", borderRadius: 2, mb: 2 }}>
        <Box
          style={{ backgroundImage: show.art ? `url("${show.art}")` : "none" }}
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
            "& .lib-art": { flex: "0 0 auto", width: 132 },
            "& .show-title": { fontSize: "1.75rem", fontWeight: 700, lineHeight: 1.15 },
            [NARROW]: { gap: 1.5, p: 1.5, "& .lib-art": { width: 88 }, "& .show-title": { fontSize: "1.25rem" } },
          }}
        >
          <Art poster src={show.art} />
          <Box sx={{ minWidth: 0, flex: "1 1 auto" }}>
            <Typography className="show-title">{title}</Typography>
            <Box
              sx={{
                display: "flex",
                flexWrap: "wrap",
                alignItems: "center",
                columnGap: 1,
                rowGap: 0.25,
                mt: 0.75,
                fontSize: "0.8125rem",
                color: "text.secondary",
                "& a": { color: "primary.main", fontWeight: 600, textDecoration: "none", "&:hover": { textDecoration: "underline" } },
              }}
            >
              <span>{dotted(year, plural(show.seasons.length, "season"), plural(show.episodes.length, "episode"))}</span>
              <Rating value={show.rating} />
              {link ? (
                <a href={link} target="_blank" rel="noopener noreferrer">
                  IMDb
                </a>
              ) : null}
            </Box>
            {show.genre ? (
              <Box sx={{ display: "flex", flexWrap: "wrap", gap: 0.5, mt: 1 }}>
                {show.genre.split(",").map((genre) => (
                  <Chip
                    key={genre}
                    label={genre.trim()}
                    size="small"
                    variant="outlined"
                    sx={{ height: 22, fontSize: "0.6875rem", borderColor: "rgba(255,255,255,0.25)", color: "text.secondary" }}
                  />
                ))}
              </Box>
            ) : null}
            <Box sx={{ display: "flex", alignItems: "center", gap: 1, mt: 1.75 }}>
              <Button
                variant="contained"
                startIcon={<PlayArrowRoundedIcon />}
                {...primesOnPress(up)}
                onClick={() => onPlay(up)}
                sx={{ ...primaryPillSx, px: 2 }}
              >
                {show.current ? "Resume" : "Play"} {shortCode(up)}
              </Button>
              {onMenu ? (
                <Tooltip title="Show actions">
                  <IconButton
                    aria-label={`${title} actions`}
                    onClick={(event) => onMenu(event, { scope: "show", title, year, season: 0 })}
                    sx={{ border: "1px solid rgba(255,255,255,0.2)" }}
                  >
                    <MoreVertIcon fontSize="small" />
                  </IconButton>
                </Tooltip>
              ) : null}
            </Box>
          </Box>
        </Box>
      </Box>

      <Box sx={{ display: "flex", alignItems: "center", gap: 1, mb: 1 }}>
        <Box sx={{ display: "flex", gap: 0.75, overflowX: "auto", flex: "1 1 auto", pb: 0.5, ...scrollbarSx }}>
          {show.seasons.map((entry) => (
            <Chip
              key={entry.season}
              label={`Season ${entry.season}`}
              onClick={() => onSeason(entry.season)}
              {...chipLook(entry === chosen)}
            />
          ))}
        </Box>
        {onMenu ? (
          <Tooltip title={`Season ${chosen.season} actions`}>
            <IconButton
              size="small"
              aria-label={`${title} season ${chosen.season} actions`}
              onClick={(event) => onMenu(event, { scope: "season", title, year, season: chosen.season })}
            >
              <MoreVertIcon fontSize="small" />
            </IconButton>
          </Tooltip>
        ) : null}
      </Box>

      <Box sx={{ display: "flex", flexDirection: "column", gap: 0.5 }}>
        {chosen.episodes.map((file) => (
          <EpisodeRow key={file.path} file={file} onPlay={onPlay} onEdit={onEdit} />
        ))}
      </Box>
    </>
  );
}
