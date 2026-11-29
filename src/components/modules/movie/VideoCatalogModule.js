import React, { useEffect, useMemo, useRef, useState } from "react";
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

const REFRESH_MS = 15000;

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
  if (code) {
    return file.episodeTitle ? `${code} · ${file.episodeTitle}` : code;
  }
  return [file?.year ? String(file.year) : "", shownRating(file)].filter(Boolean).join(" · ");
}

export default function VideoCatalogModule({
  config,
  onUpdate,
  onDelete,
  onPlay,
  deviceOnline = true,
}) {
  const moduleKey = config?.key;
  const [movies, setMovies] = useState([]);
  const [pendingCount, setPendingCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [showSearch, setShowSearch] = useState(false);
  const [pendingDelete, setPendingDelete] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const listedRef = useRef(null);
  const root = videoRoot(config);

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
            [item.path, item.year, item.season, item.episode, item.episodeTo, item.rating, item.imdbId, item.episodeTitle].join("\t")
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

  return (
    <>
      <Module
        onResize={({ width, height }) =>
          onUpdate?.(moduleKey, { size: "custom", width, height })
        }
        onToggleWide={() => onUpdate?.(moduleKey, { wide: !config?.wide })}
        moduleConfig={config}
        online={deviceOnline}
        onDelete={() => onDelete?.(moduleKey)}
        onSettings={() => setSettingsOpen(true)}
        settingsDisabled={!deviceOnline}
        settingsTooltip="Settings"
      >
        <InfoCard
          embedded
          fluid
          title={SECTIONS.catalog.title}
          icon={SECTIONS.catalog.icon}
          headerActions={
            <Box component="span" sx={{ display: "inline-flex" }}>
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
                  autoFocus={showSearch}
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
                        <IconButton size="small" onClick={() => setShowSearch(false)}>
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
            data-no-dnd="true"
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
                {filtered.map((file) => {
                  const detail = catalogDetail(file);
                  const link = imdbUrl(file.imdbId);
                  return (
                    <ListItem
                      key={file.path || file.name}
                      disablePadding
                      secondaryAction={
                        <IconButton
                          edge="end"
                          aria-label="Delete video"
                          onClick={() => setPendingDelete(file)}
                        >
                          <DeleteOutlineIcon fontSize="small" />
                        </IconButton>
                      }
                    >
                      <ListItemButton onClick={() => openVideo(file)} sx={{ pr: 6 }}>
                        {file.poster ? (
                          <Box
                            component="img"
                            src={videoPosterUrl(file.poster)}
                            alt=""
                            sx={{ width: 42, height: 62, objectFit: "cover", borderRadius: 0.5, mr: 1.5, flex: "0 0 auto" }}
                          />
                        ) : null}
                        <ListItemText
                          primary={catalogTitle(file, root)}
                          secondary={
                            detail || link ? (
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
                            ) : null
                          }
                          primaryTypographyProps={{
                            sx: {
                              fontSize: "0.85rem",
                              overflowWrap: "anywhere",
                              display: "-webkit-box",
                              WebkitLineClamp: 2,
                              WebkitBoxOrient: "vertical",
                              overflow: "hidden",
                            },
                          }}
                          secondaryTypographyProps={{ component: "div" }}
                        />
                      </ListItemButton>
                    </ListItem>
                  );
                })}
              </List>
            )}
          </Box>
        </InfoCard>
      </Module>
      <MoviePlayerSettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        title="Video Catalog"
        deleteTooltip="Delete Video Catalog"
        onDelete={() => onDelete?.(moduleKey)}
      />
      <Dialog open={Boolean(pendingDelete)} onClose={() => (deleting ? null : setPendingDelete(null))}>
        <DialogTitle>Delete video</DialogTitle>
        <DialogContent>
          <Typography variant="body2">
            Delete {pendingDelete ? catalogTitle(pendingDelete, root) : "this video"}? This removes the video file and its catalog entry.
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
