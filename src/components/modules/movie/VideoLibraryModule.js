import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import Module from "../Module";
import { moduleScrollbarSx, resizedModule } from "../moduleConfig";
import InfoCard, { infoCardSurfaceSx } from "../../common/InfoCard";
import SectionTitle, { SECTIONS } from "../../common/SectionTitle";
import {
  Box,
  Typography,
  Button,
  ButtonBase,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  IconButton,
  InputBase,
  LinearProgress,
  Menu,
  MenuItem,
  Skeleton,
  Tooltip,
  TextField,
} from "@mui/material";
import { alpha } from "@mui/material/styles";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import CheckRoundedIcon from "@mui/icons-material/CheckRounded";
import CloseIcon from "@mui/icons-material/Close";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import MoreVertIcon from "@mui/icons-material/MoreVert";
import MovieOutlinedIcon from "@mui/icons-material/MovieOutlined";
import PlayArrowRoundedIcon from "@mui/icons-material/PlayArrowRounded";
import SearchIcon from "@mui/icons-material/Search";
import ShuffleRoundedIcon from "@mui/icons-material/ShuffleRounded";
import StarRoundedIcon from "@mui/icons-material/StarRounded";
import {
  changesSentence,
  convertVideo,
  deleteVideo,
  deleteVideoGroup,
  keepsOriginal,
  rememberKeepOriginal,
  refreshVideoGroup,
  refreshVideoMetadata,
  renameVideo,
  renameVideoGroup,
  fetchVideoTracks,
  fetchVideos,
  imdbUrl,
  switchVideoAudio,
  underRoot,
} from "../../../utils/videoLibrary";
import { primeVideoPlay, requestVideoPlay } from "./videoPlayRequest";
import { notify } from "../../../utils/notify";
import { useTvStatus, useVideoOutput } from "../../../utils/tv";
import { clearWatchPosition } from "../../../utils/watchProgress";
import { useIsAdmin } from "../../../utils/access";
import AutorenewRoundedIcon from "@mui/icons-material/AutorenewRounded";
import { isConversion } from "../../toolbar/activity";
import { requestModuleOpen } from "../moduleFocus";
import { useSessionState } from "../moduleSession";
import {
  continueWatching,
  episodeName,
  groupLibrary,
  isEpisode,
  libraryTitle,
  matchesQuery,
  movieArt,
  nextUp,
  posterSrc,
  remainingLabel,
  runtimeLabel,
  shortCode,
  showArt,
  stillArt,
  videoRoot,
  watchedShare,
} from "./libraryModel";

const REFRESH_MS = 2000;
const COMPACT_WIDTH = 460;

const editPaperSx = {
  ...infoCardSurfaceSx,
  border: "1px solid",
  borderColor: "primary.main",
  borderRadius: "5px",
  color: "text.primary",
  textAlign: "left",
  boxShadow: "none",
};

const editFieldSx = {
  "& .MuiInputBase-input": { textAlign: "left" },
  "& .MuiInputLabel-root": { color: "primary.main" },
  "& .MuiOutlinedInput-root": {
    color: "text.primary",
    "& fieldset": { borderColor: "primary.main" },
    "&:hover fieldset": { borderColor: "primary.main" },
    "&.Mui-focused fieldset": { borderColor: "primary.main" },
  },
};

// Touch screens have no hover, so overlay buttons stay visible there.
const HOVER = "@media (hover: hover) and (pointer: fine)";

const shelfLabelSx = {
  fontSize: "0.75rem",
  fontWeight: 700,
  letterSpacing: 0.8,
  textTransform: "uppercase",
  color: "text.secondary",
  textAlign: "left",
  mb: 1,
};

function Art({ path, stamp, cover = true, children, sx }) {
  const src = posterSrc(path, stamp);
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  return (
    <Box
      sx={{
        position: "relative",
        overflow: "hidden",
        bgcolor: "rgba(255, 255, 255, 0.06)",
        ...sx,
      }}
    >
      {src && !failed ? (
        <Box
          component="img"
          src={src}
          alt=""
          loading="lazy"
          draggable={false}
          onError={() => setFailed(true)}
          className="library-art"
          sx={{
            position: "absolute",
            inset: 0,
            width: "100%",
            height: "100%",
            objectFit: cover ? "cover" : "contain",
            display: "block",
            transition: "transform 240ms ease",
          }}
        />
      ) : (
        <Box
          sx={{
            position: "absolute",
            inset: 0,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            color: "text.disabled",
          }}
        >
          <MovieOutlinedIcon sx={{ fontSize: 32 }} />
        </Box>
      )}
      {children}
    </Box>
  );
}

function WatchBar({ file }) {
  const share = watchedShare(file);
  if (!share) return null;
  return (
    <LinearProgress
      variant="determinate"
      value={share * 100}
      sx={{
        position: "absolute",
        left: 0,
        right: 0,
        bottom: 0,
        height: 4,
        bgcolor: "rgba(255, 255, 255, 0.25)",
        "& .MuiLinearProgress-bar": { bgcolor: "primary.main" },
      }}
    />
  );
}

function PlayBadge({ size = 44 }) {
  return (
    <Box
      className="library-play"
      sx={{
        position: "absolute",
        inset: 0,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        opacity: 0,
        transition: "opacity 160ms ease",
        bgcolor: "rgba(0, 0, 0, 0.35)",
        pointerEvents: "none",
      }}
    >
      <Box
        sx={{
          width: size,
          height: size,
          borderRadius: "50%",
          bgcolor: "primary.main",
          color: "#000",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          boxShadow: "0 4px 16px rgba(0, 0, 0, 0.5)",
        }}
      >
        <PlayArrowRoundedIcon sx={{ fontSize: size * 0.7 }} />
      </Box>
    </Box>
  );
}

function OverlayMenuButton({ label, onClick }) {
  return (
    <IconButton
      className="library-menu"
      aria-label={label}
      size="small"
      onClick={(event) => {
        event.stopPropagation();
        onClick(event);
      }}
      onPointerDown={(event) => event.stopPropagation()}
      sx={{
        position: "absolute",
        top: 6,
        right: 6,
        bgcolor: "rgba(0, 0, 0, 0.6)",
        color: "#fff",
        backdropFilter: "blur(4px)",
        "&:hover": { bgcolor: "rgba(0, 0, 0, 0.8)" },
        [HOVER]: { opacity: 0, transition: "opacity 160ms ease" },
      }}
    >
      <MoreVertIcon fontSize="small" />
    </IconButton>
  );
}

// Lift the art and show the overlay buttons when the card is hovered or focused.
const cardHoverSx = {
  [HOVER]: {
    "&:hover .library-art": { transform: "scale(1.05)" },
    "&:hover .library-play, &:focus-visible .library-play": { opacity: 1 },
    "&:hover .library-menu, &:focus-within .library-menu": { opacity: 1 },
  },
  "&:focus-visible": { outline: "2px solid", outlineColor: "primary.main", outlineOffset: 2 },
};

function metaLine(parts) {
  return parts.filter(Boolean).join(" · ");
}

function Rating({ value }) {
  if (!value) return null;
  return (
    <Box component="span" sx={{ display: "inline-flex", alignItems: "center", gap: 0.25 }}>
      <StarRoundedIcon sx={{ fontSize: "1.05em", color: "#f5c518" }} />
      {value}
    </Box>
  );
}

function PosterCard({ item, onOpen, onPrime, onMenu }) {
  const show = item.kind === "show";
  const art = show ? showArt(item) : movieArt(item.file);
  const seasons = show ? item.seasons.length : 0;
  const detail = show
    ? metaLine([item.year ? String(item.year) : "", `${seasons} ${seasons === 1 ? "season" : "seasons"}`])
    : metaLine([item.year ? String(item.year) : "", runtimeLabel(item.file)]);
  return (
    <Box sx={{ position: "relative", minWidth: 0, ...cardHoverSx }}>
      <ButtonBase
        focusRipple
        aria-label={show ? `Open ${item.title}` : `Play ${item.title}`}
        onPointerDown={(event) => {
          if (!show && event.pointerType === "mouse" && event.button === 0) onPrime?.(item.file);
        }}
        onClick={() => onOpen(item)}
        sx={{
          display: "flex",
          flexDirection: "column",
          alignItems: "stretch",
          width: "100%",
          textAlign: "left",
          borderRadius: 1.5,
          ...cardHoverSx,
        }}
      >
        <Art
          path={art.path}
          stamp={art.stamp}
          sx={{
            width: "100%",
            aspectRatio: "2 / 3",
            borderRadius: 1.5,
            boxShadow: "0 6px 18px rgba(0, 0, 0, 0.45)",
          }}
        >
          {show ? null : <PlayBadge />}
          {show ? null : <WatchBar file={item.file} />}
          {show ? null : <WatchedMark file={item.file} />}
          {show && item.current ? (
            <Box
              sx={{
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
              }}
            >
              {shortCode(item.current)}
            </Box>
          ) : null}
        </Art>
        <Box sx={{ pt: 1, px: 0.25, minWidth: 0 }}>
          <Typography
            sx={{
              fontSize: "0.875rem",
              fontWeight: 600,
              lineHeight: 1.3,
              overflow: "hidden",
              display: "-webkit-box",
              WebkitLineClamp: 2,
              WebkitBoxOrient: "vertical",
            }}
          >
            {item.title}
          </Typography>
          <Typography
            component="div"
            noWrap
            sx={{ fontSize: "0.75rem", color: "text.secondary", display: "flex", gap: 0.75, mt: 0.25 }}
          >
            <span>{detail}</span>
            <Rating value={item.rating} />
          </Typography>
        </Box>
      </ButtonBase>
      {onMenu ? <OverlayMenuButton label={`${item.title} actions`} onClick={(event) => onMenu(event, item)} /> : null}
    </Box>
  );
}

// WatchedMark is a tick on the picture of a video that was watched to its
// end. One that was started again shows how far it is instead.
function WatchedMark({ file }) {
  if (!file?.watched || watchedShare(file) > 0) return null;
  return (
    <Tooltip title="Watched">
      <Box
        aria-label="Watched"
        sx={{
          position: "absolute",
          top: 6,
          left: 6,
          width: 22,
          height: 22,
          borderRadius: "50%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          bgcolor: "rgba(0, 0, 0, 0.72)",
          color: "primary.main",
        }}
      >
        <CheckRoundedIcon sx={{ fontSize: 16 }} />
      </Box>
    </Tooltip>
  );
}

function ContinueCard({ entry, root, width, onPlay, onPrime, onRemove }) {
  const { file, show } = entry;
  const art = stillArt(file);
  const title = show ? show.title : libraryTitle(file, root);
  const subtitle = show ? metaLine([shortCode(file), file.episodeTitle]) : remainingLabel(file);
  return (
    <Box sx={{ position: "relative", flex: "0 0 auto", width, scrollSnapAlign: "start" }}>
      <ButtonBase
        focusRipple
        aria-label={`Continue ${title}`}
        onPointerDown={(event) => {
          if (event.pointerType === "mouse" && event.button === 0) onPrime?.(file);
        }}
        onClick={() => onPlay(file)}
        sx={{
          width: "100%",
          display: "flex",
          flexDirection: "column",
          alignItems: "stretch",
          textAlign: "left",
          borderRadius: 1.5,
          ...cardHoverSx,
        }}
      >
        <Art
          path={art.path}
          stamp={art.stamp}
          sx={{ width: "100%", aspectRatio: "16 / 9", borderRadius: 1.5, boxShadow: "0 6px 18px rgba(0, 0, 0, 0.45)" }}
        >
          <Box
            sx={{
              position: "absolute",
              inset: 0,
              background: "linear-gradient(to top, rgba(0,0,0,0.85) 0%, rgba(0,0,0,0) 60%)",
            }}
          />
          <PlayBadge size={40} />
          <Box sx={{ position: "absolute", left: 10, right: 10, bottom: 10, minWidth: 0 }}>
            <Typography noWrap sx={{ fontSize: "0.875rem", fontWeight: 700, color: "#fff" }}>
              {title}
            </Typography>
            <Typography noWrap sx={{ fontSize: "0.75rem", color: "rgba(255,255,255,0.75)" }}>
              {subtitle}
            </Typography>
          </Box>
          <WatchBar file={file} />
        </Art>
      </ButtonBase>
      {/* Beside the card and not in it: a button cannot hold a button. */}
      <Tooltip title="Remove from Continue watching">
        <IconButton
          size="small"
          aria-label={`Remove ${title} from Continue watching`}
          onClick={() => onRemove?.(entry)}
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
    </Box>
  );
}

function EpisodeRow({ file, label, compact, onPlay, onPrime, onEdit }) {
  const name = label || episodeName(file);
  const art = stillArt(file);
  const plot = String(file?.plot || "").trim();
  const details = remainingLabel(file) || runtimeLabel(file);
  return (
    <Box sx={{ position: "relative", ...cardHoverSx }}>
      <ButtonBase
        aria-label={`Play ${name}`}
        onPointerDown={(event) => {
          if (event.pointerType === "mouse" && event.button === 0) onPrime?.(file);
        }}
        onClick={() => onPlay(file)}
        sx={{
          width: "100%",
          display: "flex",
          alignItems: "flex-start",
          justifyContent: "flex-start",
          textAlign: "left",
          gap: compact ? 1.25 : 2,
          p: 1,
          pr: 6,
          borderRadius: 1.5,
          transition: "background-color 160ms ease",
          "&:hover": { bgcolor: "rgba(255, 255, 255, 0.05)" },
          ...cardHoverSx,
        }}
      >
        <Art
          path={art.path}
          stamp={art.stamp}
          sx={{ flex: "0 0 auto", width: compact ? 128 : 176, aspectRatio: "16 / 9", borderRadius: 1 }}
        >
          <PlayBadge size={34} />
          <WatchBar file={file} />
          <WatchedMark file={file} />
        </Art>
        <Box sx={{ minWidth: 0, flex: "1 1 auto", pt: 0.25 }}>
          <Typography sx={{ fontSize: "0.9375rem", fontWeight: 600, lineHeight: 1.3 }}>
            {name}
          </Typography>
          {details ? (
            <Typography sx={{ fontSize: "0.75rem", color: "text.secondary", mt: 0.25 }}>{details}</Typography>
          ) : null}
          {plot && !compact ? (
            <Typography
              sx={{
                fontSize: "0.8125rem",
                color: "text.secondary",
                lineHeight: 1.45,
                mt: 0.5,
                display: "-webkit-box",
                WebkitLineClamp: 2,
                WebkitBoxOrient: "vertical",
                overflow: "hidden",
              }}
            >
              {plot}
            </Typography>
          ) : null}
        </Box>
      </ButtonBase>
      {onEdit ? (
        <IconButton
          aria-label={`${name} actions`}
          size="small"
          onClick={() => onEdit(file)}
          sx={{ position: "absolute", top: 8, right: 4 }}
        >
          <MoreVertIcon fontSize="small" />
        </IconButton>
      ) : null}
    </Box>
  );
}

function ShowDetail({ show, season, onSeason, compact, onBack, onPlay, onPrime, onEdit, onGroupMenu }) {
  const chosen = show.seasons.find((entry) => entry.season === season) || show.seasons[0];
  const art = showArt(show);
  const up = nextUp(show);
  const link = imdbUrl(show.imdbId);
  const episodeCount = show.episodes.length;
  const facts = metaLine([
    show.year ? String(show.year) : "",
    `${show.seasons.length} ${show.seasons.length === 1 ? "season" : "seasons"}`,
    `${episodeCount} ${episodeCount === 1 ? "episode" : "episodes"}`,
  ]);
  return (
    <Box>
      <Button
        startIcon={<ArrowBackIcon />}
        onClick={onBack}
        size="small"
        sx={{ textTransform: "none", fontWeight: 600, color: "text.secondary", mb: 1, ml: -0.5, "&:hover": { color: "primary.main" } }}
      >
        Library
      </Button>
      <Box
        sx={{
          position: "relative",
          overflow: "hidden",
          borderRadius: 2,
          mb: 2,
        }}
      >
        <Box
          sx={{
            position: "absolute",
            inset: -40,
            backgroundImage: art.path ? `url("${posterSrc(art.path, art.stamp)}")` : "none",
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
            gap: compact ? 1.5 : 2.5,
            p: compact ? 1.5 : 2.5,
            alignItems: "flex-end",
          }}
        >
          <Art
            path={art.path}
            stamp={art.stamp}
            sx={{
              flex: "0 0 auto",
              width: compact ? 88 : 132,
              aspectRatio: "2 / 3",
              borderRadius: 1.5,
              boxShadow: "0 8px 24px rgba(0, 0, 0, 0.6)",
            }}
          />
          <Box sx={{ minWidth: 0, flex: "1 1 auto" }}>
            <Typography sx={{ fontSize: compact ? "1.25rem" : "1.75rem", fontWeight: 700, lineHeight: 1.15 }}>
              {show.title}
            </Typography>
            <Typography
              component="div"
              sx={{
                fontSize: "0.8125rem",
                color: "text.secondary",
                mt: 0.75,
                display: "flex",
                flexWrap: "wrap",
                columnGap: 1,
                rowGap: 0.25,
                alignItems: "center",
              }}
            >
              <span>{facts}</span>
              <Rating value={show.rating} />
              {link ? (
                <Box
                  component="a"
                  href={link}
                  target="_blank"
                  rel="noopener noreferrer"
                  sx={{ color: "primary.main", fontWeight: 600, textDecoration: "none", "&:hover": { textDecoration: "underline" } }}
                >
                  IMDb
                </Box>
              ) : null}
            </Typography>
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
              {up ? (
                <Button
                  variant="contained"
                  startIcon={<PlayArrowRoundedIcon />}
                  onPointerDown={(event) => {
                    if (event.pointerType === "mouse" && event.button === 0) onPrime?.(up);
                  }}
                  onClick={() => onPlay(up)}
                  sx={{
                    textTransform: "none",
                    fontWeight: 700,
                    borderRadius: 5,
                    px: 2,
                    color: "#000",
                    boxShadow: "none",
                  }}
                >
                  {show.current ? `Resume ${shortCode(up)}` : `Play ${shortCode(up)}`}
                </Button>
              ) : null}
              {onGroupMenu ? (
                <Tooltip title="Show actions">
                  <IconButton
                    aria-label={`${show.title} actions`}
                    onClick={(event) => onGroupMenu(event, { scope: "show", title: show.title, year: show.year })}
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
        <Box
          sx={{
            display: "flex",
            gap: 0.75,
            overflowX: "auto",
            flex: "1 1 auto",
            pb: 0.5,
            ...moduleScrollbarSx,
          }}
        >
          {show.seasons.map((entry) => {
            const active = entry.season === chosen?.season;
            return (
              <Chip
                key={entry.season}
                label={`Season ${entry.season}`}
                onClick={() => onSeason(entry.season)}
                color={active ? "primary" : "default"}
                variant={active ? "filled" : "outlined"}
                sx={{
                  fontWeight: 600,
                  flex: "0 0 auto",
                  ...(active ? { color: "#000" } : { borderColor: "rgba(255,255,255,0.2)" }),
                }}
              />
            );
          })}
        </Box>
        {chosen && onGroupMenu ? (
          <Tooltip title={`Season ${chosen.season} actions`}>
            <IconButton
              size="small"
              aria-label={`${show.title} season ${chosen.season} actions`}
              onClick={(event) =>
                onGroupMenu(event, { scope: "season", title: show.title, season: chosen.season, year: show.year })
              }
            >
              <MoreVertIcon fontSize="small" />
            </IconButton>
          </Tooltip>
        ) : null}
      </Box>

      {chosen ? (
        <Box sx={{ display: "flex", flexDirection: "column", gap: 0.5 }}>
          {chosen.episodes.map((file) => (
            <EpisodeRow
              key={file.path || file.name}
              file={file}
              compact={compact}
              onPlay={onPlay}
              onPrime={onPrime}
              onEdit={onEdit}
            />
          ))}
        </Box>
      ) : null}
    </Box>
  );
}

function SearchField({ value, onChange }) {
  return (
    <Box
      sx={{
        display: "flex",
        alignItems: "center",
        gap: 1,
        px: 1.5,
        height: 38,
        borderRadius: 5,
        bgcolor: "rgba(255, 255, 255, 0.07)",
        border: "1px solid transparent",
        transition: "border-color 160ms ease, background-color 160ms ease",
        "&:focus-within": { borderColor: "primary.main", bgcolor: "rgba(255, 255, 255, 0.1)" },
        flex: "1 1 220px",
        minWidth: 0,
        maxWidth: 420,
      }}
    >
      <SearchIcon sx={{ fontSize: 20, color: "text.secondary" }} />
      <InputBase
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") onChange("");
        }}
        placeholder="Search shows, movies, episodes"
        inputProps={{ "aria-label": "Search videos" }}
        sx={{ flex: "1 1 auto", fontSize: "0.875rem", minWidth: 0 }}
      />
      {value ? (
        <IconButton size="small" aria-label="Clear search" onClick={() => onChange("")} sx={{ mr: -0.75 }}>
          <CloseIcon fontSize="small" />
        </IconButton>
      ) : null}
    </Box>
  );
}

const FILTERS = [
  ["all", "All"],
  ["shows", "Shows"],
  ["movies", "Movies"],
];

function GridSkeleton({ columns }) {
  return (
    <Box sx={{ display: "grid", gridTemplateColumns: columns, gap: 2 }}>
      {Array.from({ length: 8 }, (_, index) => (
        <Box key={index}>
          <Skeleton variant="rounded" sx={{ width: "100%", height: "auto", aspectRatio: "2 / 3", borderRadius: 1.5 }} />
          <Skeleton width="70%" sx={{ mt: 1 }} />
          <Skeleton width="40%" />
        </Box>
      ))}
    </Box>
  );
}

function EmptyState({ title, detail }) {
  return (
    <Box sx={{ py: 6, px: 2, textAlign: "center", color: "text.secondary" }}>
      <MovieOutlinedIcon sx={{ fontSize: 40, mb: 1, opacity: 0.6 }} />
      <Typography sx={{ fontWeight: 600, color: "text.primary" }}>{title}</Typography>
      {detail ? <Typography variant="body2" sx={{ mt: 0.5 }}>{detail}</Typography> : null}
    </Box>
  );
}

export default function VideoLibraryModule({
  config,
  onUpdate,
  onDelete,
  onPlay,
  deviceOnline = true,
}) {
  const moduleKey = config?.key;
  const [movies, setMovies] = useState([]);
  // Videos in the conversion queue: waiting, converting, or paused.
  const [convertingCount, setConvertingCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useSessionState("videoLibrary", "searchQuery", "");
  const [filter, setFilter] = useSessionState("videoLibrary", "filter", "all");
  const [openShow, setOpenShow] = useSessionState("videoLibrary", "openShow", "");
  const [openSeason, setOpenSeason] = useSessionState("videoLibrary", "openSeason", {});
  const [pendingDelete, setPendingDelete] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [editing, setEditing] = useState(null);
  const [actionMenu, setActionMenu] = useState(null);
  const [audioTracks, setAudioTracks] = useState([]);
  const editPath = useRef("");
  const [groupBusy, setGroupBusy] = useState(false);
  const [editName, setEditName] = useState("");
  const [editYear, setEditYear] = useState("");
  const [editBusy, setEditBusy] = useState("");
  const [editError, setEditError] = useState("");
  const [keepOriginal, setKeepOriginal] = useState(keepsOriginal);
  // A viewer watches. Renaming, deleting and converting are an admin's.
  const isAdmin = useIsAdmin();
  // Whether a video picked here goes to the TV, which plays every kind.
  const tv = useTvStatus();
  const output = useVideoOutput();
  const forTv = Boolean(tv?.available) && (output === "tv" || tv.kind === "video");
  const listedRef = useRef(null);
  const root = videoRoot(config);
  const scrollRef = useRef(null);
  const [width, setWidth] = useState(640);

  useLayoutEffect(() => {
    const node = scrollRef.current;
    if (!node) return undefined;
    const measure = () => {
      const next = node.clientWidth;
      if (next > 0) setWidth((prev) => (Math.abs(prev - next) < 4 ? prev : next));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const compact = width < COMPACT_WIDTH;
  const posterMin = compact ? 104 : width > 1100 ? 168 : 144;
  const gridColumns = `repeat(auto-fill, minmax(${posterMin}px, 1fr))`;
  const continueWidth = Math.round(Math.min(320, Math.max(200, width * (compact ? 0.72 : 0.3))));

  const query = (searchQuery || "").trim().toLowerCase();
  const library = useMemo(() => groupLibrary(movies, root), [movies, root]);
  const watching = useMemo(() => continueWatching(library), [library]);

  const shelf = useMemo(() => {
    const showMatches = library.series.filter(
      (show) => !query || show.title.toLowerCase().includes(query) || show.episodes.some((file) => matchesQuery(file, root, query))
    );
    const movieMatches = library.movies.filter((movie) => matchesQuery(movie.file, root, query));
    const items = [
      ...(filter === "movies" ? [] : showMatches),
      ...(filter === "shows" ? [] : movieMatches),
    ].sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: "base", numeric: true }));
    const episodes = query
      ? movies
          .filter((file) => isEpisode(file) && matchesQuery(file, root, query) && !libraryTitle(file, root).toLowerCase().includes(query))
          .slice(0, 24)
      : [];
    return { items, episodes };
  }, [library, movies, query, filter, root]);

  const shownShow = openShow ? library.series.find((show) => show.title === openShow) : null;
  const hasBoth = library.series.length > 0 && library.movies.length > 0;

  // A show that was renamed or deleted closes its page.
  useEffect(() => {
    if (openShow && !loading && movies.length && !shownShow) setOpenShow("");
  }, [openShow, shownShow, loading, movies.length, setOpenShow]);

  useEffect(() => {
    scrollRef.current?.scrollTo?.({ top: 0 });
  }, [openShow]);

  useEffect(() => {
    if (!deviceOnline) return undefined;
    let cancelled = false;
    let first = true;
    const load = async () => {
      if (first) setLoading(true);
      try {
        const { items } = await fetchVideos();
        if (cancelled) return;
        const mine = items.filter((item) => underRoot(item, root));
        const ready = mine.filter((item) => item.status === "ready");
        const listed = ready
          .map((item) =>
            [item.path, item.poster, item.posterStamp, item.showPoster, item.showPosterStamp, item.seasonPoster, item.seasonPosterStamp, item.year, item.season, item.episode, item.episodeTo, item.rating, item.imdbId, item.episodeTitle, item.title, item.plot, item.genre, item.runtime, item.duration, item.resume, item.watchedAt, item.convert, item.original, item.watched].join("\t")
          )
          .join("\n");
        if (listed !== listedRef.current) {
          listedRef.current = listed;
          setMovies(ready);
        }
        setConvertingCount(mine.filter((item) => isConversion(item) && item.status !== "failed").length);
      } catch (err) {
        if (!cancelled) console.warn("🎬 Error loading the video library:", err.message || err);
      } finally {
        if (first && !cancelled) setLoading(false);
        first = false;
      }
    };
    load();
    const timer = setInterval(load, REFRESH_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [deviceOnline, root]);

  const openVideo = (file) => {
    onPlay?.(file, root);
    requestVideoPlay(file);
  };

  // removeFromContinue takes a card out of "Continue watching": the place
  // the film was left at is forgotten, or, for a show, the place in every
  // episode that was started. Nothing is recorded as watched by this.
  const removeFromContinue = async (entry) => {
    const files = entry.show ? entry.show.episodes.filter((file) => Number(file.resume) > 0) : [entry.file];
    const paths = new Set(files.map((file) => file.path));
    if (!paths.size) return;
    await Promise.all([...paths].map((path) => clearWatchPosition(path)));
    // The card goes now. The next list from the device says the same.
    setMovies((current) => current.map((file) => (paths.has(file.path) ? { ...file, resume: 0, watchedAt: 0 } : file)));
  };

  // playSomething picks a video by chance. A title is drawn first and then,
  // for a show, one of its episodes, so a long show is no likelier than a
  // film. In a browser it keeps to videos the browser can play, when there
  // are any, so the pick starts at once.
  const playSomething = () => {
    const kind = filter || "all";
    let pool = movies.filter((file) => (kind === "shows" ? isEpisode(file) : kind === "movies" ? !isEpisode(file) : true));
    if (!forTv) {
      const playable = pool.filter((file) => !file.convert);
      if (playable.length) pool = playable;
    }
    if (!pool.length) return;
    const titles = new Map();
    pool.forEach((file) => {
      const title = libraryTitle(file, root);
      if (!titles.has(title)) titles.set(title, []);
      titles.get(title).push(file);
    });
    const groups = [...titles.values()];
    const group = groups[Math.floor(Math.random() * groups.length)];
    openVideo(group[Math.floor(Math.random() * group.length)]);
  };

  // convertEdited has the device make the video in the editor playable in a
  // browser. The Conversions card shows how it goes.
  const convertEdited = async () => {
    const file = editing;
    if (!file?.path || editBusy) return;
    setEditBusy("convert");
    setEditError("");
    try {
      rememberKeepOriginal(keepOriginal);
      await convertVideo(file.path, keepOriginal);
      notify(`${file.title || libraryTitle(file, root)} is being converted. It is back in the library when that is done.`, {
        title: "Converting",
      });
      editPath.current = "";
      setAudioTracks([]);
      setEditing(null);
    } catch (err) {
      setEditError(err?.message || "The video could not be converted");
    } finally {
      setEditBusy("");
    }
  };

  const openItem = (item) => {
    if (item.kind === "movie") {
      openVideo(item.file);
      return;
    }
    setSearchQuery("");
    setOpenShow(item.title);
  };

  const showSeason = (show) => {
    const saved = Number(openSeason?.[show.title]) || 0;
    if (saved && show.seasons.some((entry) => entry.season === saved)) return saved;
    return Number(show.current?.season) || show.seasons[0]?.season || 0;
  };

  const loadAudioTracks = (path) => {
    editPath.current = path;
    setAudioTracks([]);
    if (!path) return;
    fetchVideoTracks(path)
      .then((tracks) => {
        if (editPath.current !== path) return;
        const audios = Array.isArray(tracks?.audios) ? tracks.audios : [];
        setAudioTracks(audios.length > 1 ? audios : []);
      })
      .catch((err) => {
        console.warn("🎬 Could not read audio tracks:", err?.message || err);
      });
  };

  const chooseAudioTrack = async (track) => {
    const file = editing;
    if (!file?.path || file.scope || !track || track.index === 0) return;
    setEditBusy("audio");
    setEditError("");
    try {
      await switchVideoAudio(file.path, track.index);
      editPath.current = "";
      setAudioTracks([]);
      setEditing(null);
    } catch (err) {
      console.error("🎬 Could not switch audio:", file.path, err);
      setEditError(err?.message || "Could not switch the audio");
    } finally {
      setEditBusy("");
    }
  };

  const openEditor = (file) => {
    setEditName(file?.title || libraryTitle(file, root));
    setEditYear(file?.year ? String(file.year) : "");
    setEditError("");
    setEditBusy("");
    setEditing(file);
    loadAudioTracks(file?.path || "");
  };

  const closeEditor = () => {
    if (editBusy) return;
    editPath.current = "";
    setAudioTracks([]);
    setEditing(null);
  };

  const openGroupMenu = (event, target) => {
    event.stopPropagation();
    setActionMenu({ anchor: event.currentTarget, ...target });
  };

  const openCardMenu = (event, item) => {
    if (item.kind === "movie") {
      openEditor(item.file);
      return;
    }
    openGroupMenu(event, { scope: "show", title: item.title, year: item.year });
  };

  const closeGroupMenu = () => setActionMenu(null);

  const renameGroup = () => {
    const target = actionMenu;
    closeGroupMenu();
    if (!target) return;
    setEditName(target.title || "");
    setEditYear(target.year ? String(target.year) : "");
    setEditError("");
    setEditBusy("");
    setEditing({ scope: target.scope, title: target.title, season: target.season || 0 });
  };

  const refreshGroup = async () => {
    const target = actionMenu;
    closeGroupMenu();
    if (!target || groupBusy) return;
    setGroupBusy(true);
    setDeleteError("");
    try {
      await refreshVideoGroup(target.title, target.season || 0, target.year || 0);
      listedRef.current = null;
    } catch (err) {
      setDeleteError(err?.message || "Could not update the metadata");
    } finally {
      setGroupBusy(false);
    }
  };

  const askGroupDelete = () => {
    const target = actionMenu;
    closeGroupMenu();
    if (!target) return;
    setDeleteError("");
    setPendingDelete({
      scope: target.scope,
      title: target.title,
      season: target.season || 0,
      label: target.scope === "season" ? `${target.title}, season ${target.season}` : target.title,
    });
  };

  const saveIdentity = async (kind) => {
    if (editBusy) return;
    const grouped = editing?.scope === "show" || editing?.scope === "season";
    if (!grouped && !editing?.path) return;
    setEditBusy(kind);
    setEditError("");
    const year = Number(editYear) || 0;
    try {
      if (grouped) {
        await renameVideoGroup(editing.title, editing.season || 0, editName.trim(), year);
        if (editing.scope === "show" && openShow === editing.title) setOpenShow(editName.trim());
        listedRef.current = null;
        setEditing(null);
        return;
      }
      const next =
        kind === "metadata"
          ? await refreshVideoMetadata(editing.path, editName, year)
          : await renameVideo(editing.path, editName, year);
      setMovies((current) =>
        current.map((item) =>
          item.path === editing.path
            ? { ...item, path: next, title: editName.trim(), year: year || item.year }
            : item
        )
      );
      listedRef.current = null;
      setEditing(null);
    } catch (err) {
      setEditError(err?.message || "Could not update the video");
    } finally {
      setEditBusy("");
    }
  };

  const confirmDelete = async () => {
    const target = pendingDelete;
    const grouped = target?.scope === "show" || target?.scope === "season";
    if (!grouped && !target?.path) return;
    setDeleting(true);
    setDeleteError("");
    try {
      if (grouped) {
        await deleteVideoGroup(target.title, target.season || 0);
        setMovies((current) =>
          current.filter((item) => {
            if (libraryTitle(item, root) !== target.title) return true;
            if (target.scope === "season") return Number(item.season) !== Number(target.season);
            return Number(item.season) <= 0;
          })
        );
        if (target.scope === "show") setOpenShow("");
      } else {
        await deleteVideo(target.path);
        console.log("🗑️ video deleted:", target.path);
        setMovies((current) => current.filter((item) => item.path !== target.path));
      }
      listedRef.current = null;
      setPendingDelete(null);
    } catch (err) {
      console.error("🗑️ could not delete video:", err);
      setDeleteError(err?.message || "Could not delete the video");
    } finally {
      setDeleting(false);
    }
  };

  const Frame = Module;
  const frameProps = {
        onResize: (size) => onUpdate?.(moduleKey, resizedModule(size)),
        onToggleWide: () => onUpdate?.(moduleKey, { maximized: !config?.maximized }),
        moduleConfig: config,
        online: deviceOnline,
        onDelete: () => onDelete?.(moduleKey),
      };

  const browsing = !shownShow;
  const total = library.series.length + library.movies.length;

  let body;
  if (loading && movies.length === 0) {
    body = <GridSkeleton columns={gridColumns} />;
  } else if (movies.length === 0) {
    body =
      convertingCount > 0 ? (
        <EmptyState title="Getting your videos ready" detail={`${convertingCount} converting`} />
      ) : (
        <EmptyState title="No videos yet" detail={`Add videos to ${root} and they will show up here.`} />
      );
  } else if (shownShow) {
    body = (
      <ShowDetail
        show={shownShow}
        season={showSeason(shownShow)}
        onSeason={(season) => setOpenSeason((current) => ({ ...current, [shownShow.title]: season }))}
        compact={compact}
        onBack={() => setOpenShow("")}
        onPlay={openVideo}
        onPrime={primeVideoPlay}
        onEdit={isAdmin ? openEditor : undefined}
        onGroupMenu={isAdmin ? openGroupMenu : undefined}
      />
    );
  } else {
    body = (
      <>
        {!query && watching.length > 0 ? (
          <Box sx={{ mb: 3 }}>
            <Typography sx={shelfLabelSx}>Continue watching</Typography>
            <Box
              sx={{
                display: "flex",
                gap: 1.5,
                overflowX: "auto",
                scrollSnapType: "x mandatory",
                pb: 1,
                mx: -0.5,
                px: 0.5,
                ...moduleScrollbarSx,
              }}
            >
              {watching.map((entry) => (
                <ContinueCard
                  key={entry.key}
                  entry={entry}
                  root={root}
                  width={continueWidth}
                  onPlay={openVideo}
                  onPrime={primeVideoPlay}
                  onRemove={removeFromContinue}
                />
              ))}
            </Box>
          </Box>
        ) : null}
        {shelf.items.length > 0 ? (
          <>
            <Typography sx={shelfLabelSx}>
              {query ? "Results" : filter === "shows" ? "Shows" : filter === "movies" ? "Movies" : "Library"}
            </Typography>
            <Box sx={{ display: "grid", gridTemplateColumns: gridColumns, columnGap: 2, rowGap: 2.5 }}>
              {shelf.items.map((item) => (
                <PosterCard
                  key={item.key}
                  item={item}
                  onOpen={openItem}
                  onPrime={primeVideoPlay}
                  onMenu={isAdmin ? openCardMenu : undefined}
                />
              ))}
            </Box>
          </>
        ) : null}
        {shelf.episodes.length > 0 ? (
          <Box sx={{ mt: shelf.items.length ? 3 : 0 }}>
            <Typography sx={shelfLabelSx}>Episodes</Typography>
            <Box sx={{ display: "flex", flexDirection: "column", gap: 0.5 }}>
              {shelf.episodes.map((file) => (
                <EpisodeRow
                  key={file.path}
                  file={file}
                  label={metaLine([libraryTitle(file, root), shortCode(file), file.episodeTitle])}
                  compact={compact}
                  onPlay={openVideo}
                  onPrime={primeVideoPlay}
                  onEdit={isAdmin ? openEditor : undefined}
                />
              ))}
            </Box>
          </Box>
        ) : null}
        {shelf.items.length === 0 && shelf.episodes.length === 0 ? (
          <EmptyState title="Nothing matches" detail={query ? `No shows, movies, or episodes match “${searchQuery.trim()}”.` : ""} />
        ) : null}
      </>
    );
  }

  return (
    <>
      <Frame {...frameProps}>
        <InfoCard
          embedded
          fluid
          title={SECTIONS.library.title}
          icon={SECTIONS.library.icon}
          headerActions={
            total > 0 ? (
              <Typography component="span" sx={{ fontSize: "0.75rem", color: "text.secondary", whiteSpace: "nowrap" }}>
                {metaLine([
                  library.series.length ? `${library.series.length} ${library.series.length === 1 ? "show" : "shows"}` : "",
                  library.movies.length ? `${library.movies.length} ${library.movies.length === 1 ? "movie" : "movies"}` : "",
                ])}
              </Typography>
            ) : null
          }
        >
          {browsing && movies.length > 0 ? (
            <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 1, mb: 2, flex: "0 0 auto" }}>
              <SearchField value={searchQuery || ""} onChange={setSearchQuery} />
              <Tooltip title="Play something at random">
                <IconButton
                  aria-label="Play something at random"
                  onClick={playSomething}
                  sx={{
                    width: 38,
                    height: 38,
                    color: "primary.main",
                    bgcolor: "rgba(255, 255, 255, 0.07)",
                    "&:hover": { bgcolor: "rgba(255, 255, 255, 0.14)" },
                  }}
                >
                  <ShuffleRoundedIcon fontSize="small" />
                </IconButton>
              </Tooltip>
              {hasBoth ? (
                <Box sx={{ display: "flex", gap: 0.75 }}>
                  {FILTERS.map(([value, label]) => {
                    const active = (filter || "all") === value;
                    return (
                      <Chip
                        key={value}
                        label={label}
                        onClick={() => setFilter(value)}
                        color={active ? "primary" : "default"}
                        variant={active ? "filled" : "outlined"}
                        sx={{ fontWeight: 600, ...(active ? { color: "#000" } : { borderColor: "rgba(255,255,255,0.2)" }) }}
                      />
                    );
                  })}
                </Box>
              ) : null}
              {convertingCount > 0 ? (
                <Box sx={{ ml: "auto", display: "flex", gap: 0.75 }}>
                  <Tooltip title={isAdmin ? "Open Conversions" : ""}>
                    <Chip
                      size="small"
                      icon={<AutorenewRoundedIcon />}
                      label={`${convertingCount} converting`}
                      onClick={isAdmin ? () => requestModuleOpen({ type: "videoConversions" }) : undefined}
                      sx={{
                        bgcolor: (theme) => alpha(theme.palette.activity?.main || theme.palette.primary.main, 0.16),
                        color: "text.primary",
                        "& .MuiChip-icon": { fontSize: 16, color: "inherit" },
                      }}
                    />
                  </Tooltip>
                </Box>
              ) : null}
            </Box>
          ) : null}
          {groupBusy ? (
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
              Updating metadata…
            </Typography>
          ) : null}
          {deleteError && !pendingDelete ? (
            <Typography variant="body2" color="error.main" sx={{ mb: 1 }}>
              {deleteError}
            </Typography>
          ) : null}
          <Box
            ref={scrollRef}
            data-dnd-scroll="true"
            sx={{
              width: "100%",
              overflowY: "auto",
              overflowX: "hidden",
              touchAction: "pan-y",
              flex: "1 1 auto",
              minHeight: 0,
              pr: 0.5,
              textAlign: "left",
              ...moduleScrollbarSx,
            }}
          >
            {body}
          </Box>
        </InfoCard>
      </Frame>
      <Menu anchorEl={actionMenu?.anchor || null} open={Boolean(actionMenu)} onClose={closeGroupMenu}>
        <MenuItem onClick={renameGroup}>Rename</MenuItem>
        <MenuItem onClick={refreshGroup} disabled={groupBusy}>
          Get metadata
        </MenuItem>
        <MenuItem onClick={askGroupDelete} sx={{ color: "error.main" }}>
          Delete
        </MenuItem>
      </Menu>
      <Dialog open={Boolean(pendingDelete)} onClose={() => (deleting ? null : setPendingDelete(null))}>
        <DialogTitle>{pendingDelete?.scope ? "Delete videos" : "Delete video"}</DialogTitle>
        <DialogContent>
          <Typography variant="body2">
            {pendingDelete?.scope === "show"
              ? `Delete ${pendingDelete.label} and every season? This removes the videos and their library records.`
              : pendingDelete?.scope === "season"
              ? `Delete ${pendingDelete.label}? This removes the videos in this season and their library records.`
              : `Delete ${pendingDelete ? libraryTitle(pendingDelete, root) : "this video"}? This removes the video file and its library entry.`}
          </Typography>
          {deleteError ? (
            <Typography variant="body2" color="error" sx={{ mt: 1 }}>
              {deleteError}
            </Typography>
          ) : null}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setPendingDelete(null)} disabled={deleting}>
            Cancel
          </Button>
          <Button color="error" onClick={confirmDelete} disabled={deleting}>
            {deleting ? "Deleting" : "Delete"}
          </Button>
        </DialogActions>
      </Dialog>
      <Dialog open={Boolean(editing)} onClose={closeEditor} fullWidth maxWidth="xs" PaperProps={{ sx: editPaperSx }}>
        <DialogTitle sx={{ pb: 1, textAlign: "left" }}>
          <SectionTitle
            icon={editing?.scope ? SECTIONS.library.icon : SECTIONS.movie.icon}
            title={editing?.scope === "show" ? "Rename show" : editing?.scope === "season" ? "Rename season" : "Video"}
          />
        </DialogTitle>
        <DialogContent>
          <TextField
            autoFocus
            margin="dense"
            label="Name"
            fullWidth
            value={editName}
            onChange={(event) => setEditName(event.target.value)}
            disabled={Boolean(editBusy)}
            sx={editFieldSx}
          />
          <TextField
            margin="dense"
            label="Year"
            fullWidth
            value={editYear}
            onChange={(event) => setEditYear(event.target.value.replace(/[^\d]/g, "").slice(0, 4))}
            disabled={Boolean(editBusy)}
            sx={editFieldSx}
          />
          {!editing?.scope && editing?.convert ? (
            <Box sx={{ mt: 2, display: "flex", flexDirection: "column", gap: 0.5, alignItems: "flex-start" }}>
              <Typography variant="caption" color="text.secondary">
                Watching in a browser
              </Typography>
              <Typography variant="body2">
                {editing.changes?.length
                  ? `Your TV can play this one as is. Browsers need a quick touch-up first: ${changesSentence(editing.changes)}.`
                  : "Your TV can play this one as is. Browsers need it converted first."}
              </Typography>
              <FormControlLabel
                control={
                  <Checkbox
                    size="small"
                    checked={keepOriginal}
                    onChange={(event) => setKeepOriginal(event.target.checked)}
                    disabled={Boolean(editBusy)}
                  />
                }
                label={<Typography variant="body2">Keep the original too, for the TV</Typography>}
              />
              <Button variant="outlined" color="primary" onClick={convertEdited} disabled={Boolean(editBusy)} sx={{ textTransform: "none" }}>
                {editBusy === "convert" ? "Asking" : "Convert for browsers"}
              </Button>
            </Box>
          ) : null}
          {!editing?.scope && editing?.original ? (
            <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
              Two copies, one video: browsers get the MP4 and the TV gets the original.
            </Typography>
          ) : null}
          {!editing?.scope && !editing?.convert && audioTracks.length > 1 ? (
            <Box sx={{ mt: 2, display: "flex", flexDirection: "column", gap: 1 }}>
              <Typography variant="caption" color="text.secondary">
                Audio
              </Typography>
              {audioTracks.map((track) => {
                const current = track.index === 0;
                return (
                  <Button
                    key={track.index}
                    variant="outlined"
                    color="primary"
                    disabled={current || Boolean(editBusy)}
                    onClick={() => chooseAudioTrack(track)}
                    sx={{
                      justifyContent: "flex-start",
                      textTransform: "none",
                      color: current ? "primary.main" : "text.primary",
                    }}
                  >
                    {current ? `${track.label} · current` : track.label}
                  </Button>
                );
              })}
            </Box>
          ) : null}
          {editError ? (
            <Typography variant="body2" color="error" sx={{ mt: 1 }}>
              {editError}
            </Typography>
          ) : null}
        </DialogContent>
        <DialogActions sx={{ justifyContent: editing?.scope ? "flex-end" : "space-between", px: 3, pb: 2, textAlign: "left" }}>
          {editing?.scope ? null : (
            <Button color="error" startIcon={<DeleteOutlineIcon />} disabled={Boolean(editBusy)} sx={{ textTransform: "none" }}
              onClick={() => {
                setDeleteError("");
                setPendingDelete(editing);
                setEditing(null);
              }}
            >
              Delete
            </Button>
          )}
          <Box sx={{ display: "flex", gap: 1 }}>
            <Button color="primary" onClick={() => saveIdentity("name")} disabled={Boolean(editBusy) || !editName.trim()} sx={{ textTransform: "none" }}>
              {editBusy === "name" ? "Saving" : "Save name"}
            </Button>
            {editing?.scope ? null : (
              <Button color="primary" onClick={() => saveIdentity("metadata")} disabled={Boolean(editBusy) || !editName.trim()} sx={{ textTransform: "none" }}>
                {editBusy === "metadata" ? "Updating" : "Update metadata"}
              </Button>
            )}
          </Box>
        </DialogActions>
      </Dialog>
    </>
  );
}
