// The library: the videos and the music on the device, in one window. It
// shows both, or one of them, and over them the page of whatever is opened.

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Box, Button, Chip, IconButton, Tooltip, Typography } from "@mui/material";
import { alpha } from "@mui/material/styles";
import AutorenewRoundedIcon from "@mui/icons-material/AutorenewRounded";
import CloudOffRoundedIcon from "@mui/icons-material/CloudOffRounded";
import LibraryMusicOutlinedIcon from "@mui/icons-material/LibraryMusicOutlined";
import MovieOutlinedIcon from "@mui/icons-material/MovieOutlined";
import SearchOffRoundedIcon from "@mui/icons-material/SearchOffRounded";
import ShuffleRoundedIcon from "@mui/icons-material/ShuffleRounded";
import VideoLibraryOutlinedIcon from "@mui/icons-material/VideoLibraryOutlined";
import Module from "../Module";
import { MoveButton, MoveStatus } from "../../common/MoveToDrive";
import { EmptyState, SearchField, pillSx, scrollbarSx } from "../../common/controls";
import { useHeldMenu } from "../../common/heldMenu";
import { useIsAdmin } from "../../../utils/access";
import { useBackSteps } from "../../../utils/backSteps";
import { useDrivesToMoveTo } from "../../../utils/drives";
import { dotted } from "../movie/libraryModel";
import { plural } from "../../../utils/format";
import { usePhone } from "../../../utils/phone";
import { useRequest } from "../../../utils/request";
import { safeGetItem, safeSetItem } from "../../../utils/storage";
import { onModuleHome, requestModuleOpen } from "../moduleFocus";
import { useSessionState } from "../moduleSession";
import { VIDEO_PAGES, useVideoShelf } from "../movie/useVideoShelf";
import { MUSIC_PAGES, useMusicShelf } from "../music/useMusicShelf";
import { usePageTops } from "../usePageTops";
import { ViewBar } from "./LibraryNav";
import PosterSize, { posterSizeStyle, readPosterSize } from "./PosterSize";
import { libraryKind } from "./libraryRequests";

const NO_PAGES = [];
const NO_VIEWS = [];

// What the library can show: all of it, or one kind. `of` is whether that
// kind is of the videos or of the music.
const ALL = "all";
const VIEWS = [
  { value: ALL, label: "All" },
  { value: "shows", label: "Shows", of: "videos" },
  { value: "movies", label: "Movies", of: "videos" },
  { value: "albums", label: "Albums", of: "music" },
  { value: "artists", label: "Artists", of: "music" },
  { value: "songs", label: "Songs", of: "music" },
  { value: "playlists", label: "Playlists", of: "music" },
];
const OF = Object.fromEntries(VIEWS.map(({ value, of = "" }) => [value, of]));
const LABELS = Object.fromEntries(VIEWS.map(({ value, label }) => [value, label]));

// Which of them was picked last is kept in this browser.
const VIEW_KEY = "livingroom.libraryView";
const readView = () => {
  const saved = safeGetItem(VIEW_KEY);
  return saved in OF ? saved : ALL;
};

const MOVE_LABELS = { shows: "Move all shows to a drive", movies: "Move all movies to a drive" };
const AT_RANDOM = { shows: "Play an episode at random", movies: "Play a movie at random" };

// With this much room the search need not be as wide as the window.
const ROOMY = "@container (min-width: 640px)";

// The header over a phone's shelves: in the window's own colors, as the
// shelves pass under it.
const floatingHeadSx = {
  position: "absolute",
  top: 0,
  left: 0,
  right: 0,
  zIndex: 3,
  mb: 0,
  px: 1.5,
  pt: 1.5,
  pb: 1,
  backgroundColor: "background.paper",
  backgroundImage: "linear-gradient(rgba(255, 255, 255, 0.05), rgba(255, 255, 255, 0.05))",
  transition: "transform 240ms cubic-bezier(0.2, 0.8, 0.2, 1)",
  // While the search has the keyboard it stays.
  "&[data-away]:not(:focus-within)": { transform: "translateY(-100%)" },
  "@media (prefers-reduced-motion: reduce)": { transition: "none" },
};

// How a page comes into view.
const still = { "@media (prefers-reduced-motion: reduce)": { animation: "none" } };
const pageInSx = {
  "@keyframes lib-page-in": { from: { opacity: 0, transform: "translateX(18px)" }, to: { opacity: 1, transform: "none" } },
  animation: "lib-page-in 220ms cubic-bezier(0.2, 0.8, 0.2, 1)",
  ...still,
};

const roundButtonSx = { flex: "0 0 auto", width: 42, height: 42, color: "primary.main", bgcolor: "rgba(255, 255, 255, 0.07)", "&:hover": { bgcolor: "rgba(255, 255, 255, 0.14)" } };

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
  const [picked, keepPicked] = useState(readView);
  const [search, setSearch] = useSessionState("library", "searchQuery", "");
  // The pages that are open over the shelves, the one in view last: each
  // { kind, key }, a show by its title, a movie or an episode by its path,
  // and an album, an artist or a playlist by its key. Back closes that one.
  const [pages, setPages] = useSessionState("library", "pages", NO_PAGES);
  const [posterSize, setPosterSize] = useState(readPosterSize);
  const isAdmin = useIsAdmin();
  const phone = usePhone();
  // On a phone the header lies over the shelves, which start under it. It
  // slides away while they are scrolled down, and is back as soon as they
  // are scrolled up, so the shelves have the screen.
  const headRef = useRef(null);
  const [headHeight, setHeadHeight] = useState(0);
  const lastTop = useRef(0);

  // A library that is put away asks for nothing.
  const shown = deviceOnline && !module.minimized;
  const query = search.trim().toLowerCase();
  const page = pages[pages.length - 1];

  const pick = useCallback((next) => {
    keepPicked(next);
    safeSetItem(VIEW_KEY, next);
  }, []);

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
  const looking = OF[picked] !== "music" || !music.here || VIDEO_PAGES.has(page?.kind);
  const videos = useVideoShelf({ shown, looking, page, kind: OF[picked] === "videos" ? picked : ALL, query, nav, storage, onPlay });

  // The kinds there are something of. With one kind or none there is
  // nothing to pick, and "All" is all of that.
  const has = { shows: videos.shows > 0, movies: videos.movies > 0, albums: music.albums > 0, artists: music.artists > 1, songs: music.here, playlists: music.here };
  const kinds = VIEWS.filter(({ value }) => has[value])
    .map(({ value }) => value)
    .join(" ");
  // The same list for as long as it holds the same, so the row stays where
  // it was scrolled to.
  const views = useMemo(() => {
    const there = kinds.split(" ");
    return there.length > 1 ? VIEWS.filter(({ value }) => value === ALL || there.includes(value)) : NO_VIEWS;
  }, [kinds]);
  const view = views.some(({ value }) => value === picked) ? picked : ALL;
  const of = OF[view];
  // Until both are read, the library waits, unless what was picked is here.
  const here = videos.here || music.here;
  const loading = !videos.ready || !music.ready;
  const state = loading ? ((OF[picked] === "videos" && videos.here) || (OF[picked] === "music" && music.here) ? "here" : "wait") : here ? "here" : "none";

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

  // What is picked starts at its top. What is searched for stays, and is
  // then searched for there.
  const pickView = (next) => {
    if (next !== view) tops.reset();
    pick(next);
  };

  // Another app asks for the videos or the music. In "All" the videos come
  // first, so the music is shown by its albums. A page of the other kind is
  // closed, so that what was asked for is what shows.
  useRequest(libraryKind, (next) => {
    if (next === "music" && of !== "music" && videos.here) pickView(music.albums ? "albums" : "songs");
    if (next === "videos" && of === "music") pickView(ALL);
    if (page && !(next === "videos" ? VIDEO_PAGES : MUSIC_PAGES).has(page.kind)) setPages(NO_PAGES);
  });

  const sought = search.trim();
  let body;
  if (on) {
    const before = find(pages[depth - 2]);
    body = shelfOf(page).page(on, before ? shelfOf(pages[depth - 2]).nameOf(before) : query ? "Results" : view === ALL ? "Library" : LABELS[view]);
  } else if (state === "wait") {
    body = OF[picked] === "music" ? music.skeleton : videos.skeleton;
  } else if (state === "none") {
    body = nothingHere(videos, music);
  } else if (view === ALL) {
    body =
      query && !videos.matches && !music.matches ? (
        <EmptyState icon={SearchOffRoundedIcon} title="Nothing matches" detail={`Nothing in your library matches “${sought}”.`} />
      ) : (
        <>
          {videos.here ? videos.rows(pickView, !music.here && views === NO_VIEWS, sought) : null}
          {music.here ? music.rows(pickView) : null}
        </>
      );
  } else if (query && !(of === "videos" ? videos.matchesHere : music.matchesIn(view))) {
    // Nothing of this kind, and maybe something of another.
    const elsewhere = videos.matches || music.matches;
    body = (
      <EmptyState
        icon={SearchOffRoundedIcon}
        title={`No ${LABELS[view].toLowerCase()} match`}
        detail={elsewhere ? `“${sought}” does turn up elsewhere in your library, though.` : `Nothing in your library matches “${sought}”.`}
      >
        {elsewhere ? (
          <Button variant="outlined" onClick={() => pickView(ALL)} sx={{ ...pillSx, mt: 2, fontWeight: 600 }}>
            Show everything it found
          </Button>
        ) : null}
      </EmptyState>
    );
  } else {
    body = of === "videos" ? videos.shelf(sought) : music.shelf(view);
  }

  // What the buttons beside the search do, by what is looked at. "All" of
  // both has nothing to shuffle or to move.
  const single = view === ALL && !(videos.here && music.here) ? (videos.here ? "videos" : "music") : of;
  const shuffle =
    single === "videos"
      ? { label: AT_RANDOM[view] || "Play something at random", run: videos.shuffle }
      : single === "music"
        ? { label: music.shuffleLabel(view), run: () => music.shuffle(view) }
        : null;
  const loose = view === ALL ? [] : of === "videos" ? videos.loose : music.loose;
  const moveLabel = MOVE_LABELS[view] || "Move all your music to a drive";
  const reading = music.reading && (of !== "videos" || !music.here) ? music.reading : null;
  // What the device is at work on.
  const converting = videos.converting && (of !== "music" || !videos.here) ? videos.converting : 0;
  // A list of songs has no posters or covers to size.
  const sizable = view !== "songs";
  const slideSize = (size) => tops.ref.current?.style.setProperty("--lib-zoom", String(size));
  const busy =
    converting || reading ? (
      <Box sx={{ flex: "0 0 auto", display: "flex", alignItems: "center", gap: 0.75 }}>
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
      </Box>
    ) : null;

  useHeldMenu(tops.ref);
  // A phone's Back closes the page in front, while the library is in view.
  useBackSteps(phone && !module.minimized ? depth : 0, (steps) => setPages((open) => open.slice(0, Math.max(0, open.length - steps))));
  const header = !on && here;
  useEffect(() => {
    const head = headRef.current;
    if (!head || !phone) return undefined;
    const measure = () => setHeadHeight(head.offsetHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(head);
    return () => observer.disconnect();
  }, [header, phone]);
  const notices = (
    <>
      <MoveStatus enabled={shown && isAdmin} />
      {videos.updating ? (
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
          Looking up posters and plots…
        </Typography>
      ) : null}
    </>
  );
  // The header moves by a style of its own, so nothing is drawn again while
  // the shelves are scrolled.
  const onScroll = (event) => {
    tops.onScroll(event);
    const head = headRef.current;
    if (!head || !phone) return;
    const top = event.currentTarget.scrollTop;
    const moved = top - lastTop.current;
    if (Math.abs(moved) < 8) return;
    lastTop.current = top;
    head.toggleAttribute("data-away", moved > 0 && top > head.offsetHeight);
  };

  // A row that scrolls sideways reaches the edges of what it is in, so the
  // scroller says how far those are.
  const edges = phone ? { "--lib-l": "12px", "--lib-r": "12px" } : { "--lib-l": "4px", "--lib-r": "12px" };

  return (
    <>
      <Module
        module={module}
        online={deviceOnline}
        bodySx={phone ? { position: "relative", px: 0 } : undefined}
        note={view === ALL ? dotted(videos.note, music.here && plural(music.library.songs.length, "song")) : of === "music" ? music.note : videos.note}
      >
        {header ? (
          <Box ref={headRef} sx={{ containerType: "inline-size", flex: "0 0 auto", mb: 2, display: "flex", flexDirection: "column", gap: 1.25, ...(phone ? floatingHeadSx : null) }}>
            <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 1, minWidth: 0 }}>
              <SearchField
                value={search}
                onChange={setSearch}
                label="Search your library"
                placeholder={view === ALL ? "Search your library" : `Search ${LABELS[view].toLowerCase()}`}
                height={42}
                enterKeyHint="search"
                sx={{ flex: "1 1 160px", borderRadius: "21px", [ROOMY]: { maxWidth: 420 } }}
              />
              {shuffle ? (
                <Tooltip title={shuffle.label}>
                  <IconButton aria-label={shuffle.label} onClick={shuffle.run} sx={roundButtonSx}>
                    <ShuffleRoundedIcon fontSize="small" />
                  </IconButton>
                </Tooltip>
              ) : null}
              {sizable && phone ? <PosterSize value={posterSize} onSlide={slideSize} onPick={setPosterSize} button={roundButtonSx} /> : null}
              {loose.length ? <MoveButton label={moveLabel} onClick={of === "music" ? music.askToMoveAll : videos.askToMoveAll} /> : null}
              {phone ? null : (
                <Box sx={{ ml: "auto", display: "flex", alignItems: "center", gap: 2 }}>
                  {busy}
                  {sizable ? <PosterSize value={posterSize} onSlide={slideSize} onPick={setPosterSize} /> : null}
                </Box>
              )}
            </Box>
            {views.length ? <ViewBar label="What to show" options={views} value={view} onPick={pickView} /> : null}
            {phone ? busy : null}
          </Box>
        ) : null}
        {phone ? null : notices}
        <Box
          ref={tops.ref}
          onScroll={onScroll}
          style={{ ...posterSizeStyle(posterSize), ...edges, paddingTop: header && phone ? headHeight : undefined }}
          sx={{
            ...scrollbarSx,
            flex: "1 1 auto",
            minHeight: 0,
            minWidth: 0,
            ...(phone ? { px: 1.5 } : { pl: 0.5, ml: -0.5, pr: 1.5, mr: -1.25 }),
            overflowY: "auto",
            overflowX: "hidden",
            touchAction: "pan-y",
            overscrollBehavior: "contain",
          }}
        >
          {/* Under a phone's header, which lies over what is above the shelves. */}
          {phone ? notices : null}
          {/* A page comes in from the side it leads to. The shelves do not
              move: they can be very long, and a phone would hold all of
              what moves as one picture. */}
          <Box key={on ? `${depth} ${page.kind} ${page.key}` : "shelves"} sx={on ? pageInSx : undefined}>
            {body}
          </Box>
        </Box>
      </Module>
      {videos.overlays}
      {music.overlays}
    </>
  );
}
