import React, { useEffect, useMemo, useRef, useState } from "react";
import { Box, Chip, IconButton, Menu, MenuItem, Tooltip, Typography } from "@mui/material";
import { alpha } from "@mui/material/styles";
import AutorenewRoundedIcon from "@mui/icons-material/AutorenewRounded";
import CloudOffRoundedIcon from "@mui/icons-material/CloudOffRounded";
import MovieOutlinedIcon from "@mui/icons-material/MovieOutlined";
import ShuffleRoundedIcon from "@mui/icons-material/ShuffleRounded";
import Module from "../Module";
import { EmptyState, SearchField, labelSx, scrollbarSx } from "../../common/controls";
import { isConversion } from "../../toolbar/activity";
import { useIsAdmin } from "../../../utils/access";
import { plural } from "../../../utils/format";
import { useLive } from "../../../utils/live";
import { notify } from "../../../utils/notify";
import { useTvStatus, useVideoOutput } from "../../../utils/tv";
import { useEvent } from "../../../utils/useEvent";
import { liveVideos, refreshVideoGroup } from "../../../utils/videoLibrary";
import { clearWatchPosition } from "../../../utils/watchProgress";
import { onModuleHome, requestModuleOpen } from "../moduleFocus";
import { useSessionState } from "../moduleSession";
import { ContinueCard, EpisodeRow, GridSkeleton, PosterCard, librarySx } from "./LibraryCards";
import ShowPage, { chipLook } from "./ShowPage";
import { DeleteVideoDialog, EditVideoDialog } from "./VideoDialogs";
import { continueWatching, dotted, groupLibrary, isEpisode, pickAtRandom, searchLibrary, startedFiles } from "./libraryModel";
import { requestVideoPlay } from "./videoPlayRequest";

const REFRESH_MS = 2000;
const NO_FILES = [];

const FILTERS = [
  ["all", "All"],
  ["shows", "Shows"],
  ["movies", "Movies"],
];

const shelfSx = { ...labelSx, fontSize: "0.75rem", mb: 1 };

// The TV plays every kind of video. "video" is also it being in the middle of
// one, when whatever is picked next goes there too.
const tvState = (tv) => (tv?.available ? (tv.kind === "video" ? "video" : "idle") : "");

/** The Video Library window: shows and movies, with what to continue on top. */
export default function VideoLibraryModule({ module, onPlay, deviceOnline }) {
  // The videos that can be watched, or null until the list has been read.
  const [files, setFiles] = useState(null);
  const [failed, setFailed] = useState(false);
  // Videos in the conversion queue: waiting, converting, or paused.
  const [converting, setConverting] = useState(0);
  const [search, setSearch] = useSessionState("videoLibrary", "searchQuery", "");
  const [filter, setFilter] = useSessionState("videoLibrary", "filter", "all");
  const [openShow, setOpenShow] = useSessionState("videoLibrary", "openShow", "");
  const [openSeason, setOpenSeason] = useSessionState("videoLibrary", "openSeason", {});
  // The menu of a show or a season: { anchor, target }.
  const [menu, setMenu] = useState(null);
  // What is being edited or deleted: { kind, target }.
  const [dialog, setDialog] = useState(null);
  const [updating, setUpdating] = useState(false);
  // A viewer watches. Renaming, deleting and converting are an admin's.
  const isAdmin = useIsAdmin();
  const tv = useTvStatus(tvState);
  const output = useVideoOutput();
  const scrollRef = useRef(null);

  useLive(liveVideos, {
    every: REFRESH_MS,
    enabled: deviceOnline,
    onData: ({ items, ready }) => {
      setFiles(ready);
      setFailed(false);
      setConverting(items.filter((item) => isConversion(item) && item.status !== "failed").length);
    },
    onError: (err) => {
      console.warn("🎬 Error loading the video library:", err.message);
      setFailed(true);
    },
  });

  const query = search.trim().toLowerCase();
  const library = useMemo(() => groupLibrary(files || NO_FILES), [files]);
  const watching = useMemo(() => continueWatching(library), [library]);
  const shelf = useMemo(() => searchLibrary(library, filter, query), [library, filter, query]);
  const show = openShow ? library.series.find((entry) => entry.title === openShow) : null;

  // A show that was renamed or deleted elsewhere closes its page. One that is
  // being renamed here is back as soon as the list has its new name.
  const gone = Boolean(openShow && files?.length && !show && !dialog);
  useEffect(() => {
    if (gone) setOpenShow("");
  }, [gone, setOpenShow]);

  useEffect(() => {
    scrollRef.current.scrollTop = 0;
  }, [openShow]);

  // Home is the shelves, from the top, with nothing searched for.
  useEffect(
    () =>
      onModuleHome("videoLibrary", () => {
        setOpenShow("");
        setSearch("");
        scrollRef.current.scrollTo({ top: 0, behavior: "smooth" });
      }),
    [setOpenShow, setSearch]
  );

  // The cards are only drawn again when they change, so each kind is given
  // one handler that stays.
  const play = useEvent((file) => {
    onPlay();
    requestVideoPlay(file);
  });

  const open = useEvent((item) => {
    if (item.file) {
      play(item.file);
      return;
    }
    setSearch("");
    setOpenShow(item.title);
  });

  // The card goes: the place the film was left at is forgotten, or, for a
  // show, the place in every episode that was started. Nothing is recorded as
  // watched by this.
  const removeFromContinue = useEvent(async (entry) => {
    await Promise.all(startedFiles(entry).map((file) => clearWatchPosition(file.path)));
    liveVideos.refresh().catch(() => {});
  });

  const edit = useEvent((target) => setDialog({ kind: "edit", target }));
  const openMenu = useEvent((event, target) => setMenu({ anchor: event.currentTarget, target }));
  const openCardMenu = useEvent((event, item) => {
    if (item.file) edit(item.file);
    else openMenu(event, { scope: "show", title: item.title, year: item.year, season: 0 });
  });

  // In a browser it keeps to videos the browser can play, when there are any,
  // so the pick starts at once.
  const playSomething = () => {
    let pool = filter === "all" ? files : files.filter((file) => isEpisode(file) === (filter === "shows"));
    const forTv = tv === "video" || (tv && output === "tv");
    const playable = forTv ? [] : pool.filter((file) => !file.convert);
    if (playable.length) pool = playable;
    const pick = pickAtRandom(pool);
    if (pick) play(pick);
  };

  const pickFromMenu = (action) => () => {
    const { target } = menu;
    setMenu(null);
    action(target);
  };

  const updateGroup = async ({ title, season, year }) => {
    setUpdating(true);
    try {
      await refreshVideoGroup(title, season, year || 0);
      await liveVideos.refresh().catch(() => {});
    } catch (err) {
      notify(err.message, { severity: "error", title });
    } finally {
      setUpdating(false);
    }
  };

  // The season that was looked at last, else the one being watched.
  const seasonOf = ({ title, seasons, current }) => {
    const saved = Number(openSeason[title]) || 0;
    if (seasons.some((entry) => entry.season === saved)) return saved;
    return Number(current?.season) || seasons[0].season;
  };

  let body;
  if (!files) {
    body = failed ? (
      <EmptyState icon={CloudOffRoundedIcon} title="Can't reach your videos" detail="Still trying. They'll show up once the device answers." />
    ) : (
      <GridSkeleton />
    );
  } else if (!files.length) {
    body = converting ? (
      <EmptyState icon={MovieOutlinedIcon} title="Getting your videos ready" detail={`${converting} converting`} />
    ) : (
      <EmptyState icon={MovieOutlinedIcon} title="No videos yet" detail="Add videos to /Videos and they will show up here." />
    );
  } else if (show) {
    body = (
      <ShowPage
        show={show}
        season={seasonOf(show)}
        onSeason={(season) => setOpenSeason((seasons) => ({ ...seasons, [show.title]: season }))}
        onBack={() => setOpenShow("")}
        onPlay={play}
        onEdit={isAdmin ? edit : undefined}
        onMenu={isAdmin ? openMenu : undefined}
      />
    );
  } else {
    body = (
      <>
        {!query && watching.length ? (
          <Box sx={{ mb: 3 }}>
            <Typography sx={shelfSx}>Continue watching</Typography>
            <Box className="lib-row" sx={scrollbarSx}>
              {watching.map((entry) => (
                <ContinueCard key={entry.key} show={entry.show} file={entry.file} onPlay={play} onRemove={removeFromContinue} />
              ))}
            </Box>
          </Box>
        ) : null}
        {shelf.items.length ? (
          <>
            <Typography sx={shelfSx}>
              {query ? "Results" : filter === "all" ? "Library" : FILTERS.find(([value]) => value === filter)[1]}
            </Typography>
            <div className="lib-grid">
              {shelf.items.map((item) => (
                <PosterCard key={item.key} item={item} onOpen={open} onMenu={isAdmin ? openCardMenu : undefined} />
              ))}
            </div>
          </>
        ) : null}
        {shelf.episodes.length ? (
          <Box sx={{ mt: shelf.items.length ? 3 : 0 }}>
            <Typography sx={shelfSx}>Episodes</Typography>
            <Box sx={{ display: "flex", flexDirection: "column", gap: 0.5 }}>
              {shelf.episodes.map((file) => (
                <EpisodeRow key={file.path} withShow file={file} onPlay={play} onEdit={isAdmin ? edit : undefined} />
              ))}
            </Box>
          </Box>
        ) : null}
        {shelf.items.length || shelf.episodes.length ? null : (
          <EmptyState
            icon={MovieOutlinedIcon}
            title="Nothing matches"
            detail={query ? `No shows, movies, or episodes match “${search.trim()}”.` : ""}
          />
        )}
      </>
    );
  }

  const { series, movies } = library;
  return (
    <>
      <Module
        module={module}
        online={deviceOnline}
        headerActions={
          files?.length ? (
            <Typography component="span" sx={{ fontSize: "0.75rem", color: "text.secondary", whiteSpace: "nowrap" }}>
              {dotted(series.length && plural(series.length, "show"), movies.length && plural(movies.length, "movie"))}
            </Typography>
          ) : null
        }
      >
        {files?.length && !show ? (
          <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 1, mb: 2, flex: "0 0 auto" }}>
            <SearchField
              value={search}
              onChange={setSearch}
              label="Search videos"
              placeholder="Search shows, movies, episodes"
              height={38}
              sx={{ flex: "1 1 220px", maxWidth: 420 }}
            />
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
            {series.length && movies.length ? (
              <Box sx={{ display: "flex", gap: 0.75 }}>
                {FILTERS.map(([value, label]) => (
                  <Chip key={value} label={label} onClick={() => setFilter(value)} {...chipLook(filter === value)} />
                ))}
              </Box>
            ) : null}
            {converting ? (
              <Tooltip title={isAdmin ? "Open Conversions" : ""}>
                <Chip
                  size="small"
                  icon={<AutorenewRoundedIcon />}
                  label={`${converting} converting`}
                  onClick={isAdmin ? () => requestModuleOpen({ type: "videoConversions" }) : undefined}
                  sx={{
                    ml: "auto",
                    bgcolor: (theme) => alpha(theme.palette.activity.main, 0.16),
                    "& .MuiChip-icon": { fontSize: 16, color: "inherit" },
                  }}
                />
              </Tooltip>
            ) : null}
          </Box>
        ) : null}
        {updating ? (
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
            Updating metadata…
          </Typography>
        ) : null}
        <Box
          ref={scrollRef}
          sx={{ ...librarySx, ...scrollbarSx, flex: "1 1 auto", minHeight: 0, pr: 0.5, overflowY: "auto", overflowX: "hidden", touchAction: "pan-y" }}
        >
          {body}
        </Box>
      </Module>
      <Menu anchorEl={menu?.anchor} open={Boolean(menu)} onClose={() => setMenu(null)}>
        <MenuItem onClick={pickFromMenu(edit)}>Rename</MenuItem>
        <MenuItem onClick={pickFromMenu(updateGroup)} disabled={updating}>
          Get metadata
        </MenuItem>
        <MenuItem onClick={pickFromMenu((target) => setDialog({ kind: "delete", target }))} sx={{ color: "error.main" }}>
          Delete
        </MenuItem>
      </Menu>
      {dialog?.kind === "edit" ? (
        <EditVideoDialog
          target={dialog.target}
          onClose={() => setDialog(null)}
          onDelete={() => setDialog({ kind: "delete", target: dialog.target })}
          onRenamed={(title) => setOpenShow((open) => (open === dialog.target.title ? title : open))}
        />
      ) : null}
      {dialog?.kind === "delete" ? <DeleteVideoDialog target={dialog.target} onClose={() => setDialog(null)} /> : null}
    </>
  );
}
