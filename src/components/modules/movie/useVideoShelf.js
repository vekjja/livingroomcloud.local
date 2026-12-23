// The videos in the library: shows and movies, what to continue, the page of
// a show and of a video, and what can be done with them. The library window
// shows them beside the music.

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Box, Divider, ListItemIcon, Menu, MenuItem } from "@mui/material";
import AutorenewRoundedIcon from "@mui/icons-material/AutorenewRounded";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import DriveFileMoveRoundedIcon from "@mui/icons-material/DriveFileMoveRounded";
import EditRoundedIcon from "@mui/icons-material/EditRounded";
import MovieOutlinedIcon from "@mui/icons-material/MovieOutlined";
import TravelExploreRoundedIcon from "@mui/icons-material/TravelExploreRounded";
import { MoveDialog } from "../../common/MoveToDrive";
import { EmptyState, scrollbarSx } from "../../common/controls";
import { isConversion } from "../../toolbar/activity";
import { useCanDownload, useIsAdmin } from "../../../utils/access";
import { plural } from "../../../utils/format";
import { useLive } from "../../../utils/live";
import { notify } from "../../../utils/notify";
import { useRequest } from "../../../utils/request";
import { useTvStatus, useVideoOutput } from "../../../utils/tv";
import { useEvent } from "../../../utils/useEvent";
import { convertedPath, inLine, liveVideos, refreshVideoGroup } from "../../../utils/videoLibrary";
import { clearWatchPosition } from "../../../utils/watchProgress";
import Shelf from "../library/Shelf";
import SortButton, { useOrder } from "../library/SortButton";
import { useGrowingList } from "../library/useGrowingList";
import { useSessionState } from "../moduleSession";
import { ContinueCard, EpisodeRow, GridSkeleton, PosterCard, librarySx } from "./LibraryCards";
import ShowPage from "./ShowPage";
import { ConvertGroupDialog, DeleteVideoDialog, EditVideoDialog } from "./VideoDialogs";
import VideoPage from "./VideoPage";
import { continueWatching, dotted, groupLibrary, isEpisode, libraryTitle, pickAtRandom, searchLibrary, shortCode, startedFiles } from "./libraryModel";
import { libraryPage } from "./libraryPageRequest";
import { requestVideoPlay } from "./videoPlayRequest";

/** The kinds of page that are the videos'. */
export const VIDEO_PAGES = new Set(["show", "video"]);

const REFRESH_MS = 2000;
// While only the music shows, the videos are looked at now and then, so the
// library still knows that there are some.
const AWAY_MS = 15000;
const NO_FILES = [];

// A row in "All" has this many, and the row's name leads to the rest. A
// search there lists this many episodes before it.
const MOST_IN_ROW = 12;
const MOST_LISTED = 6;

const HEADINGS = { all: "Shows and movies", shows: "Shows", movies: "Movies" };
// The orders a shelf of shows or movies can be in. They come by name, and
// those that are the same in another order stay by name among themselves.
const ORDERS = [
  { value: "name", label: "A to Z" },
  { value: "year", label: "Newest release" },
  { value: "rating", label: "Top rated" },
];
const BY = {
  year: (a, b) => (Number(b.year) || 0) - (Number(a.year) || 0),
  rating: (a, b) => (Number(b.rating) || 0) - (Number(a.rating) || 0),
};

// What a search that found nothing was looking for.
const SOUGHT = { all: "shows, movies, or episodes", shows: "shows or episodes", movies: "movies" };

// The TV plays every kind of video. "video" is also it being in the middle of
// one, when whatever is picked next goes there too.
const tvState = (tv) => (tv?.available ? (tv.kind === "video" ? "video" : "idle") : "");

const ofKind = (files, filter) => (filter === "all" ? files : files.filter((file) => isEpisode(file) === (filter === "shows")));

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

/**
 * useVideoShelf is the videos of the library window.
 * @param {Object} props
 * @param {boolean} props.shown - The window is in view and the device answers.
 * @param {boolean} props.looking - The videos are in view, and are kept up to the second.
 * @param {Object} [props.page] - The page in front: { kind, key }.
 * @param {"all"|"shows"|"movies"} props.kind - Which of them the library is looking at.
 * @param {string} props.query - What is searched for, in lower case.
 * @param {Object} props.nav - Opens and closes the library's pages.
 * @param {Object} props.storage - The drives what is here can move to.
 * @param {() => void} props.onPlay - Brings the player forward.
 */
export function useVideoShelf({ shown, looking, page, kind: asked, query, nav, storage, onPlay }) {
  // The videos that can be watched, or null until the list has been read.
  const [files, setFiles] = useState(null);
  const [failed, setFailed] = useState(false);
  // Videos in the conversion queue: waiting, converting, or paused.
  const [converting, setConverting] = useState(0);
  const [openSeason, setOpenSeason] = useSessionState("library", "openSeason", {});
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

  useLive(liveVideos, {
    every: looking ? REFRESH_MS : AWAY_MS,
    enabled: shown,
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

  const library = useMemo(() => groupLibrary(files || NO_FILES), [files]);
  // A kind there is nothing of is not looked at alone.
  const kind = asked !== "all" && !(asked === "shows" ? library.series : library.movies).length ? "all" : asked;
  const watching = useMemo(() => continueWatching(library), [library]);
  const [order, setOrder] = useOrder("videos", ORDERS);
  // What a search found stays by name.
  const sorted = !query && BY[order] ? order : "name";
  const shelf = useMemo(() => {
    const found = searchLibrary(library, kind, query);
    return sorted === "name" ? found : { ...found, items: [...found.items].sort(BY[sorted]) };
  }, [library, kind, query, sorted]);
  // "All" searches every kind of video.
  const found = useMemo(() => (kind === "all" ? shelf : searchLibrary(library, "all", query)), [shelf, library, kind, query]);
  // A shelf of hundreds is drawn a part at a time.
  const drawn = useGrowingList(`videos:${kind}:${query}:${sorted}`, shelf.items.length);

  // The show or the video a page is of. A page can be of a spare copy for a
  // moment: the one just picked to watch, or the one left when the copy that
  // was listed is deleted. Until the library lists it, the page is of the
  // copy that is listed in its place.
  const find = (target) => {
    if (!target || !VIDEO_PAGES.has(target.kind)) return null;
    if (target.kind === "show") return library.series.find((entry) => entry.title === target.key) || null;
    return (
      files?.find((file) => file.path === target.key) ||
      files?.find((file) => file.copies?.some((copy) => copy.path === target.key)) ||
      null
    );
  };

  // A page of something that was renamed or deleted elsewhere closes. One that
  // is being renamed here is back as soon as the list has its new name. A
  // video that was converted meanwhile has another path, and its page stays.
  const strayed = page && VIDEO_PAGES.has(page.kind) && files && !find(page) && !dialog ? page : null;
  const { setPages } = nav;
  useEffect(() => {
    if (!strayed) return;
    const converted = strayed.kind === "video" ? convertedPath(strayed.key) : "";
    const there = converted !== strayed.key && files.some((file) => file.path === converted);
    setPages((open) => [...open.slice(0, -1), ...(there ? [{ kind: "video", key: converted }] : [])]);
  }, [strayed, files, setPages]);

  // The page of a video goes along to another copy of it.
  const follow = useEvent((from, to) =>
    setPages((open) => open.map((entry) => (entry.kind === "video" && from.includes(entry.key) ? { kind: "video", key: to } : entry))),
  );

  // The cards are only drawn again when they change, so each kind is given
  // one handler that stays.
  const play = useEvent((file) => {
    onPlay();
    requestVideoPlay(file);
  });

  const showSeason = (title, season) => setOpenSeason((seasons) => ({ ...seasons, [title]: season }));

  const openFile = useEvent((file) => {
    // Its show is at its season when the page is closed again.
    if (isEpisode(file)) showSeason(libraryTitle(file), Number(file.season));
    nav.openPage("video", file.path);
  });

  const open = useEvent((item) => {
    if (item.file) openFile(item.file);
    else nav.openPage("show", item.title);
  });

  // The player asks for a page when something is picked there.
  useRequest(libraryPage, open);

  // From an episode to its show, which is where it was opened from or not.
  const openShowOf = useEvent((file) => nav.reach("show", libraryTitle(file)));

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
  const cardMenu = (item) => (isAdmin || (canDownload && !item.file) ? openCardMenu : undefined);

  // In a browser it keeps to videos the browser can play, when there are any,
  // so the pick starts at once.
  const playSomething = (of) => {
    let pool = ofKind(files, of);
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
  // What is on the device and can go to a drive, when one is plugged in. What
  // is in one of your own folders stays there.
  const movable = (list) =>
    storage.drives.length ? list.filter((file) => !file.onDrive && !file.folder && !inLine(file)) : NO_FILES;
  const askToMove = (name, list) => setDialog({ kind: "move", name, files: movable(list) });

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

  const posters = (items) => items.map((item) => <PosterCard key={item.key} item={item} onOpen={open} onPlay={play} onMenu={cardMenu(item)} />);
  const episodes = (list) => (
    <Box sx={{ display: "flex", flexDirection: "column", gap: 0.5 }}>
      {list.map((file) => (
        <EpisodeRow key={file.path} withShow file={file} onOpen={openFile} onPlay={play} onEdit={isAdmin ? edit : undefined} />
      ))}
    </Box>
  );
  const continueRow = !query && watching.length ? (
    <Shelf title="Continue watching">
      <Box className="lib-row" sx={scrollbarSx}>
        {watching.map((entry) => (
          <ContinueCard key={entry.key} show={entry.show} file={entry.file} onOpen={open} onPlay={play} onRemove={removeFromContinue} />
        ))}
      </Box>
    </Shelf>
  ) : null;

  const loose = files ? movable(ofKind(files, kind)) : NO_FILES;
  const { series, movies } = library;
  // The shelf the library is looking at: every one of a kind, or what of
  // that kind a search found, and under the shows the episodes it found.
  // A library of one kind says which.
  const heading = kind !== "all" ? HEADINGS[kind] : !series.length ? HEADINGS.movies : !movies.length ? HEADINGS.shows : HEADINGS.all;
  const grid = (search) => (
    <>
      {shelf.items.length ? (
        <Shelf
          title={heading}
          count={shelf.items.length}
          tools={!query && shelf.items.length > 2 ? <SortButton label={`${heading} in order`} options={ORDERS} value={order} onPick={setOrder} /> : null}
        >
          <div className="lib-grid">{posters(shelf.items.slice(0, drawn.count))}</div>
          {drawn.count < shelf.items.length ? <div className="lib-more" ref={drawn.end} aria-hidden="true" /> : null}
        </Shelf>
      ) : null}
      {kind !== "movies" && shelf.episodes.length ? <Shelf title="Episodes">{episodes(shelf.episodes)}</Shelf> : null}
      {shelf.items.length || (kind !== "movies" && shelf.episodes.length) ? null : (
        <EmptyState icon={MovieOutlinedIcon} title="Nothing matches" detail={query ? `No ${SOUGHT[kind]} match “${search}”.` : ""} />
      )}
    </>
  );
  return {
    library,
    failed,
    converting,
    updating,
    ready: Boolean(files) || failed,
    here: Boolean(files?.length),
    matches: Boolean(found.items.length || found.episodes.length),
    // The same of the kind that is looked at.
    matchesHere: Boolean(shelf.items.length || (kind !== "movies" && shelf.episodes.length)),
    shows: series.length,
    movies: movies.length,
    note: files?.length ? dotted(series.length && plural(series.length, "show"), movies.length && plural(movies.length, "movie")) : "",
    find,
    nameOf: (target) => (target.path ? target.episodeTitle || libraryTitle(target) : target.title),
    shuffle: () => playSomething(kind),
    loose,
    askToMoveAll: () => askToMove(plural(loose.length, "video"), loose),
    skeleton: (
      <Box sx={librarySx}>
        <GridSkeleton />
      </Box>
    ),

    /** page is the page of a show or of a video. */
    page: (target, backLabel) => (
      <Box sx={librarySx}>
        {target.path ? (
          <VideoPage
            key={target.path}
            file={target}
            backLabel={backLabel}
            onBack={nav.back}
            onPlay={play}
            onShow={openShowOf}
            library={library}
            onOpen={open}
            onEdit={isAdmin ? edit : undefined}
            onFollow={follow}
          />
        ) : (
          <ShowPage
            show={target}
            season={seasonOf(target)}
            onSeason={(season) => showSeason(target.title, season)}
            key={target.title}
            backLabel={backLabel}
            onBack={nav.back}
            onOpen={openFile}
            onPlay={play}
            library={library}
            onOpenTitle={open}
            onEdit={isAdmin ? edit : undefined}
            onMenu={canDownload ? openMenu : undefined}
          />
        )}
      </Box>
    ),

    /** shelf is the shows or the movies, or what a search found of them. */
    shelf: (search) => <Box sx={librarySx}>{grid(search)}</Box>,

    /**
     * rows is the videos in "All": what to continue, then a row of shows and
     * one of movies, or what a search found. `whole` is for a library that
     * has nothing else to show, which then lists all of them here.
     */
    rows: (onMore, whole, search) => {
      const more = (count, of) => (count > MOST_IN_ROW ? { action: "Show all", onAction: () => onMore(of) } : null);
      if (whole) {
        return (
          <Box sx={librarySx}>
            {continueRow}
            {grid(search)}
          </Box>
        );
      }
      if (query) {
        return (
          <Box sx={librarySx}>
            {found.items.length ? (
              <Shelf title="Shows and movies">
                <Box className="lib-row lib-posters" sx={scrollbarSx}>
                  {posters(found.items)}
                </Box>
              </Shelf>
            ) : null}
            {found.episodes.length ? (
              <Shelf title="Episodes" action={found.episodes.length > MOST_LISTED ? "Show all" : ""} onAction={() => onMore("shows")}>
                {episodes(found.episodes.slice(0, MOST_LISTED))}
              </Shelf>
            ) : null}
          </Box>
        );
      }
      return (
        <Box sx={librarySx}>
          {continueRow}
          {series.length ? (
            <Shelf title="Shows" count={series.length} {...more(series.length, "shows")}>
              <Box className="lib-row lib-posters" sx={scrollbarSx}>
                {posters(series.slice(0, MOST_IN_ROW))}
              </Box>
            </Shelf>
          ) : null}
          {movies.length ? (
            <Shelf title="Movies" count={movies.length} {...more(movies.length, "movies")}>
              <Box className="lib-row lib-posters" sx={scrollbarSx}>
                {posters(movies.slice(0, MOST_IN_ROW))}
              </Box>
            </Shelf>
          ) : null}
        </Box>
      );
    },

    overlays: (
      <>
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
    ),
  };
}
