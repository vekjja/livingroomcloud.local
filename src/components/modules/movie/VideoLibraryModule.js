import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Box, Chip, Divider, IconButton, ListItemIcon, Menu, MenuItem, Tooltip, Typography } from "@mui/material";
import { alpha } from "@mui/material/styles";
import AutorenewRoundedIcon from "@mui/icons-material/AutorenewRounded";
import CloudOffRoundedIcon from "@mui/icons-material/CloudOffRounded";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import DriveFileMoveRoundedIcon from "@mui/icons-material/DriveFileMoveRounded";
import EditRoundedIcon from "@mui/icons-material/EditRounded";
import MovieOutlinedIcon from "@mui/icons-material/MovieOutlined";
import ShuffleRoundedIcon from "@mui/icons-material/ShuffleRounded";
import TravelExploreRoundedIcon from "@mui/icons-material/TravelExploreRounded";
import Module from "../Module";
import { MoveButton, MoveDialog, MoveStatus } from "../../common/MoveToDrive";
import { EmptyState, SearchField, labelSx, scrollbarSx } from "../../common/controls";
import { isConversion } from "../../toolbar/activity";
import { useCanDownload, useIsAdmin } from "../../../utils/access";
import { useDrivesToMoveTo } from "../../../utils/drives";
import { plural } from "../../../utils/format";
import { useLive } from "../../../utils/live";
import { notify } from "../../../utils/notify";
import { useRequest } from "../../../utils/request";
import { liveVideoSuggestions, useCanFetch, useSuggestions } from "../../../utils/suggestions";
import { useTvStatus, useVideoOutput } from "../../../utils/tv";
import { useEvent } from "../../../utils/useEvent";
import { convertedPath, inLine, liveVideos, refreshVideoGroup } from "../../../utils/videoLibrary";
import { clearWatchPosition } from "../../../utils/watchProgress";
import { onModuleHome, requestModuleOpen } from "../moduleFocus";
import { useSessionState } from "../moduleSession";
import { ContinueCard, EpisodeRow, GridSkeleton, PosterCard, librarySx } from "./LibraryCards";
import ShowPage from "./ShowPage";
import { SuggestionRow } from "./SuggestionRows";
import { chipLook } from "./TitlePage";
import { ConvertGroupDialog, DeleteVideoDialog, EditVideoDialog } from "./VideoDialogs";
import VideoPage from "./VideoPage";
import { continueWatching, dotted, groupLibrary, isEpisode, libraryTitle, pickAtRandom, searchLibrary, shortCode, startedFiles } from "./libraryModel";
import { libraryPage } from "./libraryPageRequest";
import { placeVideos } from "./suggested";
import { requestVideoPlay } from "./videoPlayRequest";

const REFRESH_MS = 2000;
const NO_FILES = [];
const NO_PAGES = [];
const MOST_SUGGESTED = 16;

// Which suggestions go with a filter. A season is of a show.
const ofKind = (filter) => (item) => filter === "all" || (item.kind === "movie") === (filter === "movies");

const FILTERS = [
  ["all", "All"],
  ["shows", "Shows"],
  ["movies", "Movies"],
];

const shelfSx = { ...labelSx, fontSize: "0.75rem", mb: 1 };

// The TV plays every kind of video. "video" is also it being in the middle of
// one, when whatever is picked next goes there too.
const tvState = (tv) => (tv?.available ? (tv.kind === "video" ? "video" : "idle") : "");

// GroupMenu is what can be done with a show, or with one season of it.
function GroupMenu({ menu, onClose, admin, convertible, movable, busy, onRename, onLookUp, onConvert, onMove, onDelete }) {
  // What it offers stays while it fades out.
  const shown = useRef({ convertible, movable, busy, season: 0 });
  if (menu) shown.current = { convertible, movable, busy, season: menu.target.season };
  const { season } = shown.current;
  const count = shown.current.convertible;
  const held = shown.current.busy;
  // A downloader may ask for conversions. The rest is an admin's.
  if (!admin) {
    return (
      <Menu anchorEl={menu?.anchor} open={Boolean(menu)} onClose={onClose}>
        <MenuItem onClick={onConvert} disabled={!count}>
          <ListItemIcon>
            <AutorenewRoundedIcon fontSize="small" />
          </ListItemIcon>
          {count ? "Convert all episodes" : "Nothing here needs converting"}
        </MenuItem>
      </Menu>
    );
  }
  return (
    <Menu anchorEl={menu?.anchor} open={Boolean(menu)} onClose={onClose}>
      <MenuItem onClick={onRename} disabled={held}>
        <ListItemIcon>
          <EditRoundedIcon fontSize="small" />
        </ListItemIcon>
        {season ? "Rename season" : "Rename show"}
      </MenuItem>
      <MenuItem onClick={onLookUp} disabled={held}>
        <ListItemIcon>
          <TravelExploreRoundedIcon fontSize="small" />
        </ListItemIcon>
        Look up posters and plots
      </MenuItem>
      {count ? (
        <MenuItem onClick={onConvert}>
          <ListItemIcon>
            <AutorenewRoundedIcon fontSize="small" />
          </ListItemIcon>
          Convert all episodes
        </MenuItem>
      ) : null}
      {shown.current.movable ? (
        <MenuItem onClick={onMove}>
          <ListItemIcon>
            <DriveFileMoveRoundedIcon fontSize="small" />
          </ListItemIcon>
          Move to a drive
        </MenuItem>
      ) : null}
      <Divider sx={{ my: "6px !important" }} />
      <MenuItem onClick={onDelete} sx={{ color: "error.main" }}>
        <ListItemIcon sx={{ color: "error.main" }}>
          <DeleteOutlineIcon fontSize="small" />
        </ListItemIcon>
        {season ? "Delete season" : "Delete show"}
      </MenuItem>
    </Menu>
  );
}

/** The Video Library window: shows and movies, with what to continue on top. */
export default function VideoLibraryModule({ module, onPlay, deviceOnline }) {
  // The videos that can be watched, or null until the list has been read.
  const [files, setFiles] = useState(null);
  const [failed, setFailed] = useState(false);
  // Videos in the conversion queue: waiting, converting, or paused.
  const [converting, setConverting] = useState(0);
  const [search, setSearch] = useSessionState("videoLibrary", "searchQuery", "");
  const [filter, setFilter] = useSessionState("videoLibrary", "filter", "all");
  // The pages that are open over the shelves, the one in view last: each
  // { kind, key }, a show by its title and a movie or an episode by its path.
  // Back closes that one.
  const [pages, setPages] = useSessionState("videoLibrary", "pages", NO_PAGES);
  const [openSeason, setOpenSeason] = useSessionState("videoLibrary", "openSeason", {});
  // The menu of a show or a season: { anchor, target }.
  const [menu, setMenu] = useState(null);
  // What is being edited, converted or deleted: { kind, target }.
  const [dialog, setDialog] = useState(null);
  const [updating, setUpdating] = useState(false);
  // A viewer watches. A downloader may also ask for conversions. Renaming
  // and deleting are an admin's.
  const isAdmin = useIsAdmin();
  const canDownload = useCanDownload();
  const tv = useTvStatus(tvState);
  const output = useVideoOutput();
  const scrollRef = useRef(null);
  // How far down each page was when another was opened over it.
  const topsRef = useRef([]);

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

  // The page in view, and the show or the video it is of.
  const find = (page) => {
    if (!page) return null;
    return (page.kind === "show" ? library.series.find((entry) => entry.title === page.key) : files?.find((file) => file.path === page.key)) || null;
  };
  const page = pages[pages.length - 1];
  const on = find(page);
  const show = page?.kind === "show" ? on : null;
  const video = page?.kind === "video" ? on : null;

  // A page of something that was renamed or deleted elsewhere closes. One that
  // is being renamed here is back as soon as the list has its new name. A
  // video that was converted meanwhile has another path, and its page stays.
  const strayed = page && files && !on && !dialog ? page : null;
  useEffect(() => {
    if (!strayed) return;
    const converted = strayed.kind === "video" ? convertedPath(strayed.key) : "";
    const there = converted !== strayed.key && files.some((file) => file.path === converted);
    setPages((open) => [...open.slice(0, -1), ...(there ? [{ kind: "video", key: converted }] : [])]);
  }, [strayed, files, setPages]);

  // A page starts at its top, and what it was opened over is where it was left.
  const depth = on ? pages.length : 0;
  const pageKey = on ? `${page.kind} ${page.key}` : "";
  useLayoutEffect(() => {
    scrollRef.current.scrollTop = topsRef.current[depth] || 0;
  }, [depth, pageKey]);

  // Home is the shelves, from the top, with nothing searched for.
  useEffect(
    () =>
      onModuleHome("videoLibrary", () => {
        topsRef.current = [];
        setPages(NO_PAGES);
        setSearch("");
        scrollRef.current.scrollTo({ top: 0, behavior: "smooth" });
      }),
    [setPages, setSearch]
  );

  const canFetch = useCanFetch(deviceOnline);
  const suggestions = useSuggestions(liveVideoSuggestions, deviceOnline && Boolean(files?.length));
  const suggested = useMemo(
    () =>
      placeVideos(
        { movies: filter === "shows" ? [] : library.movies, series: filter === "movies" ? [] : library.series },
        suggestions.filter(ofKind(filter)),
        MOST_SUGGESTED
      ),
    [library, suggestions, filter]
  );

  // The cards are only drawn again when they change, so each kind is given
  // one handler that stays.
  const play = useEvent((file) => {
    onPlay();
    requestVideoPlay(file);
  });

  const showSeason = (title, season) => setOpenSeason((seasons) => ({ ...seasons, [title]: season }));

  const back = () => setPages(pages.slice(0, depth - 1));
  const openPage = (kind, key) => {
    if (on && page.kind === kind && page.key === key) return;
    topsRef.current[depth] = scrollRef.current.scrollTop;
    topsRef.current[depth + 1] = 0;
    setPages([...pages.slice(0, depth), { kind, key }]);
  };

  const openFile = useEvent((file) => {
    // Its show is at its season when the page is closed again.
    if (isEpisode(file)) showSeason(libraryTitle(file), Number(file.season));
    openPage("video", file.path);
  });

  const open = useEvent((item) => {
    if (item.file) openFile(item.file);
    else openPage("show", item.title);
  });

  // The player asks for a page when something is picked there.
  useRequest(libraryPage, open);

  // From an episode to its show, which is where it was opened from or not.
  const openShowOf = (file) => {
    const before = pages[depth - 2];
    if (before?.kind === "show" && before.key === libraryTitle(file)) back();
    else openPage("show", libraryTitle(file));
  };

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

  // The episodes the menu is about: how many can be converted, and whether
  // any is in line for that. A file the device is at work on keeps its name.
  const menuEpisodes = (target) => {
    const episodes = library.series.find(({ title }) => title === target?.title)?.episodes || [];
    return episodes.filter((file) => !target.season || Number(file.season) === target.season);
  };
  // What is on the device and can go to a drive, when one is plugged in.
  const storage = useDrivesToMoveTo(deviceOnline && isAdmin);
  const movable = (list) => (storage.drives.length ? list.filter((file) => !file.onDrive && !inLine(file)) : NO_FILES);
  const askToMove = (name, list) => setDialog({ kind: "move", name, files: movable(list) });
  const looseHere = movable(filter === "all" ? files || NO_FILES : (files || NO_FILES).filter((file) => isEpisode(file) === (filter === "shows")));

  const convertible = (target) => menuEpisodes(target).filter((file) => file.convert && !inLine(file)).length;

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

  const before = find(pages[depth - 2]);
  const backLabel = before ? (before.path ? before.episodeTitle || libraryTitle(before) : before.title) : query ? "Results" : "Library";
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
  } else if (video) {
    body = (
      <VideoPage
        key={video.path}
        file={video}
        backLabel={backLabel}
        onBack={back}
        onPlay={play}
        onShow={openShowOf}
        library={library}
        onOpen={open}
        onEdit={isAdmin ? edit : undefined}
      />
    );
  } else if (show) {
    body = (
      <ShowPage
        show={show}
        season={seasonOf(show)}
        onSeason={(season) => showSeason(show.title, season)}
        key={show.title}
        backLabel={backLabel}
        onBack={back}
        onOpen={openFile}
        onPlay={play}
        library={library}
        onOpenTitle={open}
        onEdit={isAdmin ? edit : undefined}
        onMenu={canDownload ? openMenu : undefined}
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
                <ContinueCard key={entry.key} show={entry.show} file={entry.file} onOpen={open} onPlay={play} onRemove={removeFromContinue} />
              ))}
            </Box>
          </Box>
        ) : null}
        {query ? null : (
          <>
            <SuggestionRow title="You might like" here={suggested.here} onOpen={open} onPlay={play} />
            {canFetch ? <SuggestionRow title="Not here yet" away={suggested.away} dismissable onOpen={open} onPlay={play} /> : null}
          </>
        )}
        {shelf.items.length ? (
          <>
            <Typography sx={shelfSx}>
              {query ? "Results" : filter === "all" ? "Library" : FILTERS.find(([value]) => value === filter)[1]}
            </Typography>
            <div className="lib-grid">
              {shelf.items.map((item) => (
                <PosterCard key={item.key} item={item} onOpen={open} onPlay={play} onMenu={isAdmin || (canDownload && !item.file) ? openCardMenu : undefined} />
              ))}
            </div>
          </>
        ) : null}
        {shelf.episodes.length ? (
          <Box sx={{ mt: shelf.items.length ? 3 : 0 }}>
            <Typography sx={shelfSx}>Episodes</Typography>
            <Box sx={{ display: "flex", flexDirection: "column", gap: 0.5 }}>
              {shelf.episodes.map((file) => (
                <EpisodeRow key={file.path} withShow file={file} onOpen={openFile} onPlay={play} onEdit={isAdmin ? edit : undefined} />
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
        {files?.length && !on ? (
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
            {looseHere.length ? (
              <MoveButton label={`Move ${{ all: "everything", shows: "all shows", movies: "all movies" }[filter]} to a drive`} onClick={() => askToMove(plural(looseHere.length, "video"), looseHere)} />
            ) : null}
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
        <MoveStatus enabled={deviceOnline && isAdmin} />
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
      <GroupMenu
        menu={menu}
        admin={isAdmin}
        onClose={() => setMenu(null)}
        convertible={convertible(menu?.target)}
        movable={movable(menuEpisodes(menu?.target)).length}
        busy={updating || menuEpisodes(menu?.target).some(inLine)}
        onRename={pickFromMenu(edit)}
        onLookUp={pickFromMenu(updateGroup)}
        onConvert={pickFromMenu((target) => setDialog({ kind: "convert", target, count: convertible(target) }))}
        onMove={pickFromMenu((target) => askToMove(target.season ? `${target.title}, season ${target.season},` : target.title, menuEpisodes(target)))}
        onDelete={pickFromMenu((target) => setDialog({ kind: "delete", target }))}
      />
      {dialog?.kind === "edit" ? (
        <EditVideoDialog
          target={dialog.target}
          onClose={() => setDialog(null)}
          onDelete={() => setDialog({ kind: "delete", target: dialog.target })}
          onMove={!dialog.target.scope && movable([dialog.target]).length ? () => askToMove(dotted(libraryTitle(dialog.target), shortCode(dialog.target)), [dialog.target]) : undefined}
          onMoved={({ title, path }) => {
            const moved = (kind, from, to) => (entry) => (entry.kind === kind && entry.key === from ? { kind, key: to } : entry);
            if (title) setPages((open) => open.map(moved("show", dialog.target.title, title)));
            if (path) setPages((open) => open.map(moved("video", dialog.target.path, path)));
          }}
        />
      ) : null}
      {dialog?.kind === "convert" ? <ConvertGroupDialog target={dialog.target} count={dialog.count} onClose={() => setDialog(null)} /> : null}
      {dialog?.kind === "move" ? <MoveDialog kind="videos" name={dialog.name} files={dialog.files} storage={storage} onClose={() => setDialog(null)} /> : null}
      {dialog?.kind === "delete" ? <DeleteVideoDialog target={dialog.target} onClose={() => setDialog(null)} /> : null}
    </>
  );
}
