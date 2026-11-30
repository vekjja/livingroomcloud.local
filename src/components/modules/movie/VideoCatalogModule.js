import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import Module from "../Module";
import { moduleScrollbarSx } from "../moduleConfig";
import InfoCard from "../../common/InfoCard";
import { SECTIONS } from "../../common/SectionTitle";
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
  CircularProgress,
} from "@mui/material";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import SearchIcon from "@mui/icons-material/Search";
import CloseIcon from "@mui/icons-material/Close";
import UnfoldLessIcon from "@mui/icons-material/UnfoldLess";
import MoviePlayerSettingsModal from "./MoviePlayerSettingsModal";
import { libraryLabel } from "../../../utils/libraryFiles";
import {
  deleteVideo,
  episodeCode,
  fetchVideos,
  imdbUrl,
  shownRating,
  underRoot,
  videoPosterUrl,
} from "../../../utils/videoLibrary";
import { requestVideoPlay } from "./videoPlayRequest";
import { useSessionState } from "../moduleSession";

const REFRESH_MS = 2000;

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

function CatalogRow({ file, primary, depth, scale, onOpen, onDelete }) {
  const detail = file?.season > 0 ? "" : catalogDetail(file);
  const link = imdbUrl(file.imdbId);
  const plot = String(file?.plot || "").trim();
  return (
    <ListItem
      disablePadding
      secondaryAction={
        <IconButton
          edge="end"
          aria-label="Delete video"
          onClick={(event) => {
            event.stopPropagation();
            onDelete(file);
          }}
        >
          <DeleteOutlineIcon fontSize="small" />
        </IconButton>
      }
    >
      <ListItemButton
        onClick={() => onOpen(file)}
        sx={{
          pl: depth > 0 ? 5 : 1,
          pr: 6,
          gap: 1.25,
          py: 1,
          minHeight: 56,
        }}
      >
        <Thumb path={file.poster} stamp={file.posterStamp} scale={scale} wide={Number(file?.season) > 0} />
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

function catalogTitle(file, root) {
  if (file?.title) return file.title;
  return stripExtension(libraryLabel(file, root));
}

function catalogDetail(file) {
  const code = episodeCode(file);
  if (code) return code;
  return [file?.year ? String(file.year) : "", shownRating(file)].filter(Boolean).join(" · ");
}

function groupCatalog(files, root) {
  const movies = [];
  const shows = new Map();
  files.forEach((file) => {
    const series = Number(file.season) > 0 && Number(file.episode) > 0;
    if (!series) {
      movies.push(file);
      return;
    }
    const title = catalogTitle(file, root);
    if (!shows.has(title)) shows.set(title, new Map());
    const seasons = shows.get(title);
    const season = Number(file.season);
    if (!seasons.has(season)) seasons.set(season, []);
    seasons.get(season).push(file);
  });
  movies.sort((a, b) => catalogTitle(a, root).localeCompare(catalogTitle(b, root)));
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

export default function VideoCatalogModule({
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
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useSessionState("videoCatalog", "searchQuery", "");
  const [showSearch, setShowSearch] = useSessionState("videoCatalog", "showSearch", false);
  const [openShows, setOpenShows] = useSessionState("videoCatalog", "openShows", {});
  const [openSeasons, setOpenSeasons] = useSessionState("videoCatalog", "openSeasons", {});
  const [foldSearch, setFoldSearch] = useState(false);
  const searchInputRef = useRef(null);
  const [pendingDelete, setPendingDelete] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const listedRef = useRef(null);
  const seenPathsRef = useRef(null);
  const root = videoRoot(config);
  const listRef = useRef(null);
  const [thumbScale, setThumbScale] = useState(1);

  useLayoutEffect(() => {
    const node = listRef.current;
    if (!node) return undefined;
    const measure = () => {
      const width = node.clientWidth;
      if (width <= 0) return;
      const next = Math.round(Math.min(2.6, Math.max(0.65, width / 480)) * 100) / 100;
      setThumbScale((prev) => (Math.abs(prev - next) < 0.03 ? prev : next));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const filtered = useMemo(() => {
    const q = (searchQuery || "").trim().toLowerCase();
    const rows = [...movies].sort((a, b) => {
      const title = catalogTitle(a, root).localeCompare(catalogTitle(b, root));
      if (title) return title;
      const season = (Number(a.season) || 0) - (Number(b.season) || 0);
      if (season) return season;
      return (Number(a.episode) || 0) - (Number(b.episode) || 0);
    });
    if (!q) return rows;
    return rows.filter((file) => {
      const blob = [
        catalogTitle(file, root),
        file.episodeTitle,
        file.year,
        episodeCode(file),
      ]
        .join(" ")
        .toLowerCase();
      return blob.includes(q);
    });
  }, [movies, searchQuery, root]);

  const grouped = useMemo(() => groupCatalog(filtered, root), [filtered, root]);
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
        if (Number(file.season) > 0) next[catalogTitle(file, root)] = true;
      });
      return next;
    });
    setOpenSeasons((current) => {
      const next = { ...current };
      added.forEach((file) => {
        const season = Number(file.season) || 0;
        if (season > 0) next[`${catalogTitle(file, root)}:${season}`] = true;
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
        if (!cancelled) console.warn("🎬 Error loading the video catalog:", err.message || err);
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

  const confirmDelete = async () => {
    const file = pendingDelete;
    if (!file?.path) return;
    setDeleting(true);
    setDeleteError("");
    try {
      await deleteVideo(file.path);
      console.log("🗑️ video deleted:", file.path);
      setMovies((current) => current.filter((item) => item.path !== file.path));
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
        onResize: ({ width, height }) => onUpdate?.(moduleKey, { size: "custom", width, height }),
        onToggleWide: () => onUpdate?.(moduleKey, { maximized: !config?.maximized }),
        moduleConfig: config,
        online: deviceOnline,
        onDelete: () => onDelete?.(moduleKey),
        onSettings: () => setSettingsOpen(true),
        settingsDisabled: !deviceOnline,
        settingsTooltip: "Settings",
      };

  return (
    <>
      <Frame {...frameProps}>
        <InfoCard
          embedded
          fluid
          title={SECTIONS.catalog.title}
          icon={SECTIONS.catalog.icon}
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
                  return (
                    <React.Fragment key={showKey}>
                      <ListItemButton
                        onClick={() => setOpenShows((current) => ({ ...current, [showKey]: !current[showKey] }))}
                        sx={{ pl: 1, gap: 1, py: 0.75 }}
                      >
                        <Thumb path={thumb.path} stamp={thumb.stamp} scale={thumbScale} />
                        <Typography variant="body2" sx={{ overflowWrap: "break-word" }}>
                          {show.title}
                        </Typography>
                      </ListItemButton>
                      {expanded
                        ? show.seasons.map((season) => {
                            const seasonKey = `${showKey}:${season.season}`;
                            const seasonOpen = expandedSearch || Boolean(openSeasons[seasonKey]);
                            const art = seasonThumb(show, season);
                            return (
                              <React.Fragment key={seasonKey}>
                                <ListItemButton
                                  onClick={() =>
                                    setOpenSeasons((current) => ({ ...current, [seasonKey]: !current[seasonKey] }))
                                  }
                                  sx={{ pl: 3, gap: 1, py: 0.75 }}
                                >
                                  <Thumb path={art.path} stamp={art.stamp} scale={thumbScale} />
                                  <Typography variant="body2">Season {season.season}</Typography>
                                </ListItemButton>
                                {seasonOpen
                                  ? season.episodes.map((file) => (
                                      <CatalogRow
                                        key={file.path || file.name}
                                        file={file}
                                        primary={episodeLabel(file)}
                                        depth={2}
                                        scale={thumbScale}
                                        onOpen={openVideo}
                                        onDelete={setPendingDelete}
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
                  <CatalogRow
                    key={file.path || file.name}
                    file={file}
                    primary={catalogTitle(file, root)}
                    depth={0}
                    scale={thumbScale}
                    onOpen={openVideo}
                    onDelete={setPendingDelete}
                  />
                ))}
              </List>
            )}
          </Box>
        </InfoCard>
      </Frame>
      <MoviePlayerSettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        title="Video Library"
        deleteTooltip="Delete Video Library"
        onDelete={() => onDelete?.(moduleKey)}
      />
      <Dialog open={Boolean(pendingDelete)} onClose={() => (deleting ? null : setPendingDelete(null))}>
        <DialogTitle>Delete video</DialogTitle>
        <DialogContent>
          <Typography variant="body2">
            Delete {pendingDelete ? catalogTitle(pendingDelete, root) : "this video"}? This removes the video file and its library entry.
          </Typography>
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
    </>
  );
}
