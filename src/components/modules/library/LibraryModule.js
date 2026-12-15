// The library: the videos and the music on the device, in one window. It
// shows both, or one of them, and over them the page of whatever is opened.

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Box, Chip, IconButton, Tooltip, Typography } from "@mui/material";
import { alpha } from "@mui/material/styles";
import AlbumRoundedIcon from "@mui/icons-material/AlbumRounded";
import AppsRoundedIcon from "@mui/icons-material/AppsRounded";
import AutorenewRoundedIcon from "@mui/icons-material/AutorenewRounded";
import CloudOffRoundedIcon from "@mui/icons-material/CloudOffRounded";
import GridViewRoundedIcon from "@mui/icons-material/GridViewRounded";
import HeadphonesRoundedIcon from "@mui/icons-material/HeadphonesRounded";
import LibraryMusicOutlinedIcon from "@mui/icons-material/LibraryMusicOutlined";
import MovieOutlinedIcon from "@mui/icons-material/MovieOutlined";
import MovieRoundedIcon from "@mui/icons-material/MovieRounded";
import MusicNoteRoundedIcon from "@mui/icons-material/MusicNoteRounded";
import PersonRoundedIcon from "@mui/icons-material/PersonRounded";
import QueueMusicRoundedIcon from "@mui/icons-material/QueueMusicRounded";
import ShuffleRoundedIcon from "@mui/icons-material/ShuffleRounded";
import SmartDisplayRoundedIcon from "@mui/icons-material/SmartDisplayRounded";
import TvRoundedIcon from "@mui/icons-material/TvRounded";
import VideoLibraryOutlinedIcon from "@mui/icons-material/VideoLibraryOutlined";
import Module from "../Module";
import { MoveButton, MoveStatus } from "../../common/MoveToDrive";
import { EmptyState, SearchField, scrollbarSx } from "../../common/controls";
import { useIsAdmin } from "../../../utils/access";
import { useDrivesToMoveTo } from "../../../utils/drives";
import { dotted } from "../movie/libraryModel";
import { plural } from "../../../utils/format";
import { useRequest } from "../../../utils/request";
import { safeGetItem, safeSetItem } from "../../../utils/storage";
import { onModuleHome, requestModuleOpen } from "../moduleFocus";
import { useSessionState } from "../moduleSession";
import { VIDEO_PAGES, useVideoShelf } from "../movie/useVideoShelf";
import { MUSIC_PAGES, useMusicShelf } from "../music/useMusicShelf";
import { usePageTops } from "../usePageTops";
import { FilterBar, KindSwitch } from "./LibraryNav";
import PosterSize, { posterSizeStyle, readPosterSize } from "./PosterSize";
import { libraryKind } from "./libraryRequests";

const NO_PAGES = [];

const KINDS = [
  { value: "all", label: "All", icon: GridViewRoundedIcon },
  { value: "videos", label: "Videos", icon: SmartDisplayRoundedIcon },
  { value: "music", label: "Music", icon: HeadphonesRoundedIcon },
];

// Within the videos or the music.
const EVERYTHING = { value: "all", label: "Everything", icon: AppsRoundedIcon };
const FILTERS = {
  videos: [EVERYTHING, { value: "shows", label: "Shows", icon: TvRoundedIcon }, { value: "movies", label: "Movies", icon: MovieRoundedIcon }],
  music: [
    EVERYTHING,
    { value: "albums", label: "Albums", icon: AlbumRoundedIcon },
    { value: "artists", label: "Artists", icon: PersonRoundedIcon },
    { value: "songs", label: "Songs", icon: MusicNoteRoundedIcon },
    { value: "playlists", label: "Playlists", icon: QueueMusicRoundedIcon },
  ],
};
const NO_FILTERS = [];

// Which of them was picked last is kept in this browser.
const KIND_KEY = "livingroom.libraryKind";
const readKind = () => {
  const saved = safeGetItem(KIND_KEY);
  return KINDS.some(({ value }) => value === saved) ? saved : "all";
};

// With this much room the switch and the search are beside each other, and
// otherwise above one another.
const ROOMY = "@container (min-width: 640px)";

const roundButtonSx = { flex: "0 0 auto", width: 42, height: 42, color: "primary.main", bgcolor: "rgba(255, 255, 255, 0.07)", "&:hover": { bgcolor: "rgba(255, 255, 255, 0.14)" } };

/**
 * viewOf is what the library shows: what was picked when there are videos
 * and music, else whichever of them there is. "wait" is until that is known,
 * and "none" is that there is nothing yet.
 */
function viewOf(kind, videos, music) {
  const here = { videos: videos.here, music: music.here };
  if (here.videos && here.music) return kind;
  if (kind !== "all" && here[kind]) return kind;
  if (!videos.ready || !music.ready) return "wait";
  return here.videos ? "videos" : here.music ? "music" : "none";
}

// What the library says while there is nothing in it.
function nothingHere(videos, music) {
  if (videos.failed || music.failed) {
    return <EmptyState icon={CloudOffRoundedIcon} title="Can't reach your library" detail="Still trying. It'll show up once the device answers." />;
  }
  if (videos.converting) return <EmptyState icon={MovieOutlinedIcon} title="Getting your videos ready" detail={`${videos.converting} converting`} />;
  if (music.reading) {
    return <EmptyState icon={LibraryMusicOutlinedIcon} title="Reading your music" detail={`${music.reading.read} of ${plural(music.reading.found, "song")} so far.`} />;
  }
  return <EmptyState icon={VideoLibraryOutlinedIcon} title="Nothing here yet" detail="Add videos to the Videos folder and songs to the Music folder, and they'll show up here." />;
}

/** The Library window: the videos and the music, with what to continue on top. */
export default function LibraryModule({ module, onPlay, deviceOnline }) {
  const [kind, keepKind] = useState(readKind);
  const [search, setSearch] = useSessionState("library", "searchQuery", "");
  const [filters, setFilters] = useSessionState("library", "filters", { videos: "all", music: "all" });
  // The pages that are open over the shelves, the one in view last: each
  // { kind, key }, a show by its title, a movie or an episode by its path,
  // and an album, an artist or a playlist by its key. Back closes that one.
  const [pages, setPages] = useSessionState("library", "pages", NO_PAGES);
  const [posterSize, setPosterSize] = useState(readPosterSize);
  const isAdmin = useIsAdmin();

  // A library that is put away asks for nothing.
  const shown = deviceOnline && !module.minimized;
  const query = search.trim().toLowerCase();
  const page = pages[pages.length - 1];

  const setKind = useCallback((next) => {
    keepKind(next);
    safeSetItem(KIND_KEY, next);
  }, []);
  const setFilter = (of, value) => setFilters((now) => ({ ...now, [of]: value }));

  // The videos and the music open and close pages before it is known which
  // page is in front. They are given these, which do what `go` says once it is.
  const go = useRef(null);
  const nav = useMemo(
    () => ({
      setPages,
      openPage: (pageKind, key) => go.current.openPage(pageKind, key),
      back: () => go.current.back(),
      reach: (pageKind, key) => go.current.reach(pageKind, key),
    }),
    [setPages]
  );

  // The drives are looked at once for both.
  const storage = useDrivesToMoveTo(shown && isAdmin);
  const music = useMusicShelf({ inView: !module.minimized, shown, page, query, nav, storage });
  const looking = kind !== "music" || !music.here || VIDEO_PAGES.has(page?.kind);
  const videos = useVideoShelf({ shown, looking, page, filter: filters.videos, query, nav, storage, onPlay });
  const view = viewOf(kind, videos, music);

  // The page in front, and what it is of.
  const shelfOf = (target) => (!target ? null : VIDEO_PAGES.has(target.kind) ? videos : MUSIC_PAGES.has(target.kind) ? music : null);
  const find = (target) => shelfOf(target)?.find(target) || null;
  const on = find(page);
  const depth = on ? pages.length : 0;
  const tops = usePageTops(Boolean(module.minimized), depth, on ? `${page.kind} ${page.key}` : "");

  const openPage = (pageKind, key) => {
    if (on && page.kind === pageKind && page.key === key) return;
    tops.start(depth + 1);
    setPages([...pages.slice(0, depth), { kind: pageKind, key }]);
  };
  const back = () => setPages(pages.slice(0, depth - 1));
  go.current = {
    openPage,
    back,
    // To the page of `key`: back, when that is where this one was opened from.
    reach: (pageKind, key) => {
      const before = pages[depth - 2];
      if (before?.kind === pageKind && before.key === key) back();
      else openPage(pageKind, key);
    },
  };

  // Home is the shelves, from the top, with nothing searched for.
  useEffect(
    () =>
      onModuleHome("library", () => {
        setPages(NO_PAGES);
        setSearch("");
        tops.reset();
      }),
    [setPages, setSearch, tops]
  );

  // Another app asks for the videos or the music. A page of the other kind
  // is closed, so that what was asked for is what shows.
  useRequest(libraryKind, (next) => {
    setKind(next);
    if (page && !(next === "videos" ? VIDEO_PAGES : MUSIC_PAGES).has(page.kind)) setPages(NO_PAGES);
  });

  // What is picked starts at its top.
  const pickKind = (next) => {
    if (next !== kind) tops.reset();
    setKind(next);
  };
  const pickFilter = (value) => {
    if (value !== filters[view]) tops.reset();
    setFilter(view, value);
  };

  // "Show all" in "All" goes to the videos or the music, picked as it says.
  const showAll = (of) => (filter) => {
    setKind(of);
    if (filter) setFilter(of, filter);
    tops.reset();
  };

  let body;
  if (on) {
    const before = find(pages[depth - 2]);
    body = shelfOf(page).page(on, before ? shelfOf(pages[depth - 2]).nameOf(before) : query ? "Results" : "Library");
  } else if (view === "wait") {
    body = kind === "music" ? music.skeleton : videos.skeleton;
  } else if (view === "none") {
    body = nothingHere(videos, music);
  } else if (view === "videos") {
    body = videos.shelves(search.trim());
  } else if (view === "music") {
    body = music.shelves(filters.music, pickFilter);
  } else if (query && !videos.matches && !music.matches) {
    body = <EmptyState icon={VideoLibraryOutlinedIcon} title="Nothing matches" detail={`No shows, movies, songs, or artists match “${search.trim()}”.`} />;
  } else {
    body = (
      <>
        {videos.rows(showAll("videos"))}
        {music.rows(showAll("music"))}
      </>
    );
  }

  const both = videos.here && music.here;
  // The music's own kinds are not for a search, which finds all of them.
  const filtersHere = view === "videos" ? (videos.mixed ? FILTERS.videos : NO_FILTERS) : view === "music" && !query ? FILTERS.music : NO_FILTERS;
  const loose = view === "videos" ? videos.loose : view === "music" ? music.loose : [];
  const moveLabel = view === "music" ? "Move all your music to a drive" : `Move ${{ all: "all your videos", shows: "all shows", movies: "all movies" }[filters.videos]} to a drive`;
  const shuffleLabel = view === "music" ? music.shuffleLabel(filters.music) : "Play something at random";
  const reading = music.reading && (view !== "videos" || !music.here) ? music.reading : null;

  // What the device is at work on, at the end of the filters.
  const converting = videos.converting && (view !== "music" || !videos.here) ? videos.converting : 0;
  // A list of songs has no posters or covers to size.
  const sizable = !(view === "music" && filters.music === "songs" && !query);
  const busyWith =
    converting || reading || sizable ? (
      <Box sx={{ flex: "0 0 auto", ml: "auto", display: "flex", alignItems: "center", gap: 0.75 }}>
        {converting ? (
          <Tooltip title={isAdmin ? "Open Conversions" : ""}>
            <Chip
              size="small"
              icon={<AutorenewRoundedIcon />}
              label={`${converting} converting`}
              onClick={isAdmin ? () => requestModuleOpen({ type: "videoConversions" }) : undefined}
              sx={{ bgcolor: (theme) => alpha(theme.palette.activity.main, 0.16), "& .MuiChip-icon": { fontSize: 16, color: "inherit" } }}
            />
          </Tooltip>
        ) : null}
        {reading ? <Chip size="small" label={`Reading your music · ${reading.read} of ${reading.found}`} sx={{ bgcolor: "rgba(255, 255, 255, 0.08)" }} /> : null}
        {sizable ? (
          <Box sx={{ ml: converting || reading ? 1.5 : 0 }}>
            <PosterSize value={posterSize} onSlide={(size) => tops.ref.current?.style.setProperty("--lib-zoom", String(size))} onPick={setPosterSize} />
          </Box>
        ) : null}
      </Box>
    ) : null;

  return (
    <>
      <Module module={module} online={deviceOnline} note={view === "all" ? dotted(videos.note, music.here && plural(music.library.songs.length, "song")) : view === "music" ? music.note : videos.note}>
        {!on && (videos.here || music.here) ? (
          <Box sx={{ containerType: "inline-size", flex: "0 0 auto", mb: 2 }}>
            <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", columnGap: 1.5, rowGap: 1.25 }}>
              {both ? (
                <KindSwitch label="What to show" options={KINDS} value={kind} onPick={pickKind} sx={{ order: 2, flex: "1 1 100%", [ROOMY]: { order: 0, flex: "0 0 auto" } }} />
              ) : null}
              <Box sx={{ order: 1, flex: "1 1 100%", minWidth: 0, display: "flex", alignItems: "center", gap: 1, [ROOMY]: { flex: "1 1 260px", justifyContent: both ? "flex-end" : "flex-start" } }}>
                <SearchField
                  value={search}
                  onChange={setSearch}
                  label="Search your library"
                  placeholder={view === "videos" ? "Search shows, movies, episodes" : view === "music" ? "Search songs, albums, artists" : "Search shows, movies, music"}
                  height={42}
                  sx={{ flex: "1 1 auto", borderRadius: "21px", [ROOMY]: { maxWidth: both ? 340 : 420 } }}
                />
                {view === "videos" || view === "music" ? (
                  <Tooltip title={shuffleLabel}>
                    <IconButton aria-label={shuffleLabel} onClick={view === "music" ? () => music.shuffle(filters.music) : videos.shuffle} sx={roundButtonSx}>
                      <ShuffleRoundedIcon fontSize="small" />
                    </IconButton>
                  </Tooltip>
                ) : null}
                {loose.length ? <MoveButton label={moveLabel} onClick={view === "music" ? music.askToMoveAll : videos.askToMoveAll} /> : null}
              </Box>
              {filtersHere.length || busyWith ? (
                <Box sx={{ order: 3, flex: "1 1 100%", minWidth: 0, display: "flex", flexWrap: "wrap", alignItems: "center", columnGap: 1.5, rowGap: 1, [ROOMY]: { flexWrap: "nowrap" } }}>
                  {filtersHere.length ? (
                    <FilterBar label={view === "music" ? "Which music" : "Which videos"} options={filtersHere} value={filters[view]} onPick={pickFilter} sx={{ flex: "1 1 auto" }} />
                  ) : null}
                  {busyWith}
                </Box>
              ) : null}
            </Box>
          </Box>
        ) : null}
        <MoveStatus enabled={shown && isAdmin} />
        {videos.updating ? (
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
            Looking up posters and plots…
          </Typography>
        ) : null}
        <Box
          ref={tops.ref}
          onScroll={tops.onScroll}
          style={posterSizeStyle(posterSize)}
          sx={{ ...scrollbarSx, flex: "1 1 auto", minHeight: 0, minWidth: 0, pl: 0.5, ml: -0.5, pr: 1.5, mr: -1.25, overflowY: "auto", overflowX: "hidden", touchAction: "pan-y", overscrollBehavior: "contain" }}
        >
          {body}
        </Box>
      </Module>
      {videos.overlays}
      {music.overlays}
    </>
  );
}
