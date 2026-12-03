import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import Module from "../Module";
import { moduleScrollbarSx, resizedModule } from "../moduleConfig";
import InfoCard, { infoCardSurfaceSx } from "../../common/InfoCard";
import SectionTitle, { SECTIONS } from "../../common/SectionTitle";
import {
  Box,
  Typography,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  Tooltip,
  TextField,
  InputAdornment,
  List,
  ListItem,
  ListItemText,
  ListItemButton,
  Menu,
  MenuItem,
  CircularProgress,
} from "@mui/material";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import MoreVertIcon from "@mui/icons-material/MoreVert";
import SearchIcon from "@mui/icons-material/Search";
import CloseIcon from "@mui/icons-material/Close";
import UnfoldLessIcon from "@mui/icons-material/UnfoldLess";
import { libraryLabel } from "../../../utils/libraryFiles";
import {
  deleteVideo,
  deleteVideoGroup,
  refreshVideoGroup,
  refreshVideoMetadata,
  renameVideo,
  renameVideoGroup,
  episodeCode,
  fetchVideoTracks,
  fetchVideos,
  imdbUrl,
  switchVideoAudio,
  shownRating,
  underRoot,
  videoPosterUrl,
} from "../../../utils/videoLibrary";
import { primeVideoPlay, requestVideoPlay } from "./videoPlayRequest";
import { useSessionState } from "../moduleSession";

const REFRESH_MS = 2000;
const COMPACT_WIDTH = 420;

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

function libraryRowSx(depth, compact) {
  const indent = depth > 1 ? 5 : depth > 0 ? 3 : 1;
  return {
    pl: compact ? Math.min(indent, 2) : indent,
    pr: compact ? 1.5 : 6,
    gap: compact ? 0.75 : 1.25,
    py: 0.75,
    flexDirection: compact ? "column" : "row",
    alignItems: compact ? "stretch" : "center",
  };
}

function libraryItemSx(compact) {
  if (!compact) return undefined;
  return {
    "& .MuiListItemSecondaryAction-root": {
      top: 8,
      transform: "none",
    },
  };
}

function posterSrc(path, stamp) {
  if (!path) return "";
  const url = videoPosterUrl(path);
  return stamp ? `${url}&v=${stamp}` : url;
}

function Thumb({ path, stamp, scale = 1, wide = false }) {
  const src = posterSrc(path, stamp);
  const width = Math.round((wide ? 148 : 76) * scale);
  const height = Math.round((wide ? 84 : 112) * scale);
  return (
    <Box
      sx={{
        width,
        height,
        borderRadius: 0.5,
        flex: "0 0 auto",
        bgcolor: "rgba(0, 0, 0, 0.35)",
        overflow: "hidden",
      }}
    >
      {src ? (
        <Box
          component="img"
          src={src}
          alt=""
          sx={{ width: "100%", height: "100%", objectFit: "contain", objectPosition: "center", display: "block" }}
        />
      ) : null}
    </Box>
  );
}

function episodeLabel(file) {
  const episode = Number(file?.episode) || 0;
  const end = Number(file?.episodeTo) || 0;
  let name = episode > 0 ? `Episode ${episode}` : "Episode";
  if (end > episode) name = `Episode ${episode}–${end}`;
  if (file?.episodeTitle) name = `${name} · ${file.episodeTitle}`;
  return name;
}

function showThumb(show) {
  for (const season of show.seasons) {
    for (const file of season.episodes) {
      if (file.showPoster) return { path: file.showPoster, stamp: file.showPosterStamp };
    }
  }
  for (const season of show.seasons) {
    for (const file of season.episodes) {
      if (file.seasonPoster) return { path: file.seasonPoster, stamp: file.seasonPosterStamp };
    }
  }
  return { path: "", stamp: 0 };
}

function seasonThumb(show, season) {
  for (const file of season.episodes) {
    if (file.seasonPoster) return { path: file.seasonPoster, stamp: file.seasonPosterStamp };
  }
  return showThumb(show);
}

function episodeArt(file) {
  if (file?.poster) return { path: file.poster, stamp: file.posterStamp };
  if (file?.seasonPoster) return { path: file.seasonPoster, stamp: file.seasonPosterStamp };
  return { path: file?.showPoster, stamp: file?.showPosterStamp };
}

function showYear(show) {
  for (const season of show.seasons) {
    for (const file of season.episodes) {
      if (Number(file.year) > 0) return Number(file.year);
    }
  }
  return 0;
}

function LibraryRow({ file, primary, depth, scale, compact, onOpen, onPrime, onEdit }) {
  const detail = file?.season > 0 ? "" : libraryDetail(file);
  const link = imdbUrl(file.imdbId);
  const plot = String(file?.plot || "").trim();
  const art = episodeArt(file);
  return (
    <ListItem
      disablePadding
      sx={libraryItemSx(compact)}
      secondaryAction={
        <IconButton
          edge="end"
          aria-label="Video actions"
          onClick={(event) => {
            event.stopPropagation();
            onEdit(file);
          }}
        >
          <MoreVertIcon fontSize="small" />
        </IconButton>
      }
    >
      <ListItemButton
        onPointerDown={(event) => {
          if (event.pointerType === "mouse" && event.button === 0) onPrime?.(file);
        }}
        onClick={() => onOpen(file)}
        sx={{ ...libraryRowSx(depth, compact), minHeight: compact ? 0 : 56 }}
      >
        <Thumb path={art.path} stamp={art.stamp} scale={scale} wide={Number(file?.season) > 0} />
        <ListItemText
          primary={primary}
          secondary={
            detail || link || plot ? (
              <Box component="span" sx={{ display: "block" }}>
                {detail || link ? (
                  <Box component="span" sx={{ display: "block" }}>
                    {detail ? <span>{detail}</span> : null}
                    {link ? (
                      <>
                        {detail ? " · " : null}
                        <Box
                          component="span"
                          onClick={(event) => {
                            event.stopPropagation();
                            window.open(link, "_blank", "noopener,noreferrer");
                          }}
                          sx={{ color: "primary.main", textDecoration: "underline" }}
                        >
                          IMDb
                        </Box>
                      </>
                    ) : null}
                  </Box>
                ) : null}
                {plot ? (
                  <Box
                    component="span"
                    sx={{
                      display: "-webkit-box",
                      WebkitLineClamp: 3,
                      WebkitBoxOrient: "vertical",
                      overflow: "hidden",
                      mt: detail || link ? 0.25 : 0,
                    }}
                  >
                    {plot}
                  </Box>
                ) : null}
              </Box>
            ) : null
          }
          sx={compact ? { width: "100%" } : undefined}
          primaryTypographyProps={{
            sx: { fontSize: "0.9375rem", lineHeight: 1.35, overflowWrap: "break-word" },
          }}
          secondaryTypographyProps={{
            component: "div",
            sx: { fontSize: "0.8125rem", lineHeight: 1.4 },
          }}
        />
      </ListItemButton>
    </ListItem>
  );
}

function stripExtension(name) {
  return String(name || "").replace(/\.[^./]+$/, "");
}

function videoRoot(config) {
  const raw = String(config?.videoDir || config?.movieDir || "/Videos");
  const trimmed = raw.replace(/\/+$/, "") || "/Videos";
  if (/^\/(movies|movie)$/i.test(trimmed)) return "/Videos";
  return trimmed;
}

function libraryTitle(file, root) {
  if (file?.title) return file.title;
  return stripExtension(libraryLabel(file, root));
}

function libraryDetail(file) {
  const code = episodeCode(file);
  if (code) return code;
  return [file?.year ? String(file.year) : "", shownRating(file)].filter(Boolean).join(" · ");
}

function groupLibrary(files, root) {
  const movies = [];
  const shows = new Map();
  files.forEach((file) => {
    const series = Number(file.season) > 0 && Number(file.episode) > 0;
    if (!series) {
      movies.push(file);
      return;
    }
    const title = libraryTitle(file, root);
    if (!shows.has(title)) shows.set(title, new Map());
    const seasons = shows.get(title);
    const season = Number(file.season);
    if (!seasons.has(season)) seasons.set(season, []);
    seasons.get(season).push(file);
  });
  movies.sort((a, b) => libraryTitle(a, root).localeCompare(libraryTitle(b, root)));
  const series = [...shows.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([title, seasons]) => ({
      title,
      seasons: [...seasons.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([season, episodes]) => ({
          season,
          episodes: [...episodes].sort((a, b) => Number(a.episode) - Number(b.episode)),
        })),
    }));
  return { movies, series };
}

export default function VideoLibraryModule({
  config,
  onUpdate,
  onDelete,
  onPlay,
  deviceOnline = true,
  panel = false,
}) {
  const moduleKey = config?.key;
  const [movies, setMovies] = useState([]);
  const [pendingCount, setPendingCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useSessionState("videoLibrary", "searchQuery", "");
  const [showSearch, setShowSearch] = useSessionState("videoLibrary", "showSearch", false);
  const [openShows, setOpenShows] = useSessionState("videoLibrary", "openShows", {});
  const [openSeasons, setOpenSeasons] = useSessionState("videoLibrary", "openSeasons", {});
  const [foldSearch, setFoldSearch] = useState(false);
  const searchInputRef = useRef(null);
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
  const listedRef = useRef(null);
  const seenPathsRef = useRef(null);
  const root = videoRoot(config);
  const listRef = useRef(null);
  const [thumbScale, setThumbScale] = useState(1);
  const [compact, setCompact] = useState(false);

  useLayoutEffect(() => {
    const node = listRef.current;
    if (!node) return undefined;
    const measure = () => {
      const width = node.clientWidth;
      if (width <= 0) return;
      const next = Math.round(Math.min(2.6, Math.max(0.65, width / 480)) * 100) / 100;
      setThumbScale((prev) => (Math.abs(prev - next) < 0.03 ? prev : next));
      const narrow = width < COMPACT_WIDTH;
      setCompact((prev) => (prev === narrow ? prev : narrow));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const filtered = useMemo(() => {
    const q = (searchQuery || "").trim().toLowerCase();
    const rows = [...movies].sort((a, b) => {
      const title = libraryTitle(a, root).localeCompare(libraryTitle(b, root));
      if (title) return title;
      const season = (Number(a.season) || 0) - (Number(b.season) || 0);
      if (season) return season;
      return (Number(a.episode) || 0) - (Number(b.episode) || 0);
    });
    if (!q) return rows;
    return rows.filter((file) => {
      const blob = [
        libraryTitle(file, root),
        file.episodeTitle,
        file.year,
        episodeCode(file),
      ]
        .join(" ")
        .toLowerCase();
      return blob.includes(q);
    });
  }, [movies, searchQuery, root]);

  const grouped = useMemo(() => groupLibrary(filtered, root), [filtered, root]);
  const searching = Boolean((searchQuery || "").trim());
  const expandedSearch = searching && !foldSearch;

  useEffect(() => {
    setFoldSearch(false);
  }, [searchQuery]);

  useEffect(() => {
    if (showSearch) searchInputRef.current?.focus();
  }, [showSearch]);

  useEffect(() => {
    const paths = new Set(movies.map((file) => file.path).filter(Boolean));
    const previous = seenPathsRef.current;
    seenPathsRef.current = paths;
    if (!previous || previous.size === 0) return;
    const added = movies.filter((file) => file.path && !previous.has(file.path));
    if (!added.length) return;
    setOpenShows((current) => {
      const next = { ...current };
      added.forEach((file) => {
        if (Number(file.season) > 0) next[libraryTitle(file, root)] = true;
      });
      return next;
    });
    setOpenSeasons((current) => {
      const next = { ...current };
      added.forEach((file) => {
        const season = Number(file.season) || 0;
        if (season > 0) next[`${libraryTitle(file, root)}:${season}`] = true;
      });
      return next;
    });
  }, [movies, root]);

  const closeSearch = () => {
    setShowSearch(false);
    setSearchQuery("");
  };

  const collapseAll = () => {
    setOpenShows({});
    setOpenSeasons({});
    setFoldSearch(true);
  };

  const anythingOpen =
    expandedSearch ||
    grouped.series.some(
      (show) =>
        openShows[show.title] ||
        show.seasons.some((season) => openSeasons[`${show.title}:${season.season}`])
    );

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
            [item.path, item.poster, item.posterStamp, item.showPoster, item.showPosterStamp, item.seasonPoster, item.seasonPosterStamp, item.year, item.season, item.episode, item.episodeTo, item.rating, item.imdbId, item.episodeTitle, item.title, item.plot].join("\t")
          )
          .join("\n");
        if (listed !== listedRef.current) {
          listedRef.current = listed;
          setMovies(ready);
        }
        setPendingCount(mine.length - ready.length);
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

  const Frame = panel ? Box : Module;
  const frameProps = panel
    ? {
        sx: {
          display: "flex",
          flexDirection: "column",
          minHeight: 0,
          height: "100%",
          overflow: "hidden",
        },
      }
    : {
        onResize: (size) => onUpdate?.(moduleKey, resizedModule(size)),
        onToggleWide: () => onUpdate?.(moduleKey, { maximized: !config?.maximized }),
        moduleConfig: config,
        online: deviceOnline,
        onDelete: () => onDelete?.(moduleKey),
      };

  return (
    <>
      <Frame {...frameProps}>
        <InfoCard
          embedded
          fluid
          title={SECTIONS.library.title}
          icon={SECTIONS.library.icon}
          hideTitle={panel}
          headerActions={
            <Box component="span" sx={{ display: "inline-flex" }}>
              {grouped.series.length > 0 ? (
                <Tooltip title="Collapse all">
                  <span>
                    <IconButton
                      onClick={collapseAll}
                      size="small"
                      disabled={!anythingOpen}
                      aria-label="Collapse all"
                      sx={{ color: "primary.main" }}
                    >
                      <UnfoldLessIcon fontSize="small" />
                    </IconButton>
                  </span>
                </Tooltip>
              ) : null}
              {showSearch ? (
                <Box sx={{ width: 34, height: 34 }} />
              ) : (
                <Tooltip title="Search videos">
                  <span>
                    <IconButton
                      onClick={() => setShowSearch(true)}
                      size="small"
                      sx={{ color: searchQuery ? "secondary.main" : "primary.main" }}
                    >
                      <SearchIcon />
                    </IconButton>
                  </span>
                </Tooltip>
              )}
              <Box
                component="span"
                sx={{
                  position: "absolute",
                  right: 0,
                  top: "50%",
                  transform: "translateY(-50%)",
                  zIndex: 2,
                  display: showSearch ? "block" : "none",
                  width: "min(100%, 360px)",
                }}
              >
                <TextField
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search…"
                  size="small"
                  inputRef={searchInputRef}
                  sx={{
                    width: "100%",
                    "& .MuiInputBase-root": {
                      height: 36,
                      backgroundColor: "background.paper",
                    },
                  }}
                  InputProps={{
                    endAdornment: (
                      <InputAdornment position="end">
                        <IconButton size="small" aria-label="Close search" onClick={closeSearch}>
                          <CloseIcon fontSize="small" />
                        </IconButton>
                      </InputAdornment>
                    ),
                  }}
                />
              </Box>
            </Box>
          }
        >
          {groupBusy ? (
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
              Updating metadata…
            </Typography>
          ) : null}
          {deleteError ? (
            <Typography variant="body2" color="error.main" sx={{ mb: 1 }}>
              {deleteError}
            </Typography>
          ) : null}
          <Box
            ref={listRef}
            data-dnd-scroll="true"
            sx={{
              width: "100%",
              overflow: "auto",
              touchAction: "pan-y",
              backgroundColor: "rgba(0, 0, 0, 0.1)",
              borderRadius: 1,
              flex: "1 1 auto",
              minHeight: 0,
              ...moduleScrollbarSx,
            }}
          >
            {loading ? (
              <Box sx={{ display: "flex", justifyContent: "center", py: 2 }}>
                <CircularProgress size={20} />
              </Box>
            ) : filtered.length === 0 ? (
              <Box sx={{ p: 2, textAlign: "center" }}>
                <Typography variant="body2" color="text.secondary">
                  {movies.length > 0
                    ? "No matches"
                    : pendingCount > 0
                    ? `${pendingCount} ${pendingCount === 1 ? "video is" : "videos are"} being prepared for streaming`
                    : `No videos found in ${root}`}
                </Typography>
              </Box>
            ) : (
              <List dense sx={{ py: 0.5, width: "100%" }}>
                {grouped.series.map((show) => {
                  const showKey = show.title;
                  const expanded = expandedSearch || Boolean(openShows[showKey]);
                  const thumb = showThumb(show);
                  const year = showYear(show);
                  return (
                    <React.Fragment key={showKey}>
                      <ListItem
                        disablePadding
                        sx={libraryItemSx(compact)}
                        secondaryAction={
                          <IconButton
                            edge="end"
                            aria-label={`${show.title} actions`}
                            onClick={(event) =>
                              openGroupMenu(event, { scope: "show", title: show.title, year })
                            }
                          >
                            <MoreVertIcon fontSize="small" />
                          </IconButton>
                        }
                      >
                        <ListItemButton
                          onClick={() => setOpenShows((current) => ({ ...current, [showKey]: !current[showKey] }))}
                          sx={libraryRowSx(0, compact)}
                        >
                          <Thumb path={thumb.path} stamp={thumb.stamp} scale={thumbScale} />
                          <Typography variant="body2" sx={{ overflowWrap: "break-word" }}>
                            {show.title}
                          </Typography>
                        </ListItemButton>
                      </ListItem>
                      {expanded
                        ? show.seasons.map((season) => {
                            const seasonKey = `${showKey}:${season.season}`;
                            const seasonOpen = expandedSearch || Boolean(openSeasons[seasonKey]);
                            const art = seasonThumb(show, season);
                            return (
                              <React.Fragment key={seasonKey}>
                                <ListItem
                                  disablePadding
                                  sx={libraryItemSx(compact)}
                                  secondaryAction={
                                    <IconButton
                                      edge="end"
                                      aria-label={`${show.title} season ${season.season} actions`}
                                      onClick={(event) =>
                                        openGroupMenu(event, {
                                          scope: "season",
                                          title: show.title,
                                          season: season.season,
                                          year,
                                        })
                                      }
                                    >
                                      <MoreVertIcon fontSize="small" />
                                    </IconButton>
                                  }
                                >
                                  <ListItemButton
                                    onClick={() =>
                                      setOpenSeasons((current) => ({ ...current, [seasonKey]: !current[seasonKey] }))
                                    }
                                    sx={libraryRowSx(1, compact)}
                                  >
                                    <Thumb path={art.path} stamp={art.stamp} scale={thumbScale} />
                                    <Typography variant="body2">Season {season.season}</Typography>
                                  </ListItemButton>
                                </ListItem>
                                {seasonOpen
                                  ? season.episodes.map((file) => (
                                      <LibraryRow
                                        key={file.path || file.name}
                                        file={file}
                                        primary={episodeLabel(file)}
                                        depth={2}
                                        scale={thumbScale}
                                        compact={compact}
                                        onOpen={openVideo}
                                        onPrime={primeVideoPlay}
                                        onEdit={openEditor}
                                      />
                                    ))
                                  : null}
                              </React.Fragment>
                            );
                          })
                        : null}
                    </React.Fragment>
                  );
                })}
                {grouped.movies.map((file) => (
                  <LibraryRow
                    key={file.path || file.name}
                    file={file}
                    primary={libraryTitle(file, root)}
                    depth={0}
                    scale={thumbScale}
                    compact={compact}
                    onOpen={openVideo}
                    onPrime={primeVideoPlay}
                    onEdit={openEditor}
                  />
                ))}
              </List>
            )}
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
          {!editing?.scope && audioTracks.length > 1 ? (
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
