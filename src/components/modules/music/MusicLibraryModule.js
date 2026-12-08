import React, { useEffect, useMemo, useState } from "react";
import { Box, Chip, IconButton, Tooltip, Typography } from "@mui/material";
import CloudOffRoundedIcon from "@mui/icons-material/CloudOffRounded";
import LibraryMusicOutlinedIcon from "@mui/icons-material/LibraryMusicOutlined";
import ShuffleRoundedIcon from "@mui/icons-material/ShuffleRounded";
import Module from "../Module";
import { MoveButton, MoveDialog, MoveStatus } from "../../common/MoveToDrive";
import { EmptyState, SearchField, scrollbarSx } from "../../common/controls";
import { useIsAdmin } from "../../../utils/access";
import { useDrivesToMoveTo } from "../../../utils/drives";
import { plural } from "../../../utils/format";
import { addToPlaylist, arrangePlaylist, removeFromPlaylist } from "../../../utils/musicLibrary";
import { notify } from "../../../utils/notify";
import { useRequest } from "../../../utils/request";
import { liveMusicSuggestions, useCanFetch, useSuggestions } from "../../../utils/suggestions";
import { useEvent } from "../../../utils/useEvent";
import { onModuleHome } from "../moduleFocus";
import { useSessionState } from "../moduleSession";
import { chipLook } from "../movie/TitlePage";
import { usePageTops } from "../usePageTops";
import { GridSkeleton, musicSx, nameOf } from "./MusicCards";
import { AddSongsDialog, DeleteMusicDialog, DeletePlaylistDialog, EditMusicDialog, MusicMenu, PlaylistDialog } from "./MusicMenus";
import { Collection, Shelves } from "./MusicPages";
import { useMusic, useMusicWindow } from "./MusicSession";
import { musicPage } from "./musicPageRequest";
import { placeMusic } from "./suggested";

const FILTERS = [
  ["all", "All"],
  ["albums", "Albums"],
  ["artists", "Artists"],
  ["songs", "Songs"],
  ["playlists", "Playlists"],
];

const NO_PAGES = [];
const NO_SONGS = [];
const MOST_SUGGESTED = 16;

// What the button beside the search plays, by what is being looked at.
const AT_RANDOM = { all: "Shuffle all your music", songs: "Shuffle all your music", albums: "Play an album at random", artists: "Play an artist at random", playlists: "Play a playlist at random" };

const sourceOf = (item) => ({ kind: item.kind, key: item.key, label: nameOf(item) });

/**
 * The Music Library window: the albums, artists and playlists, and their
 * pages. What is played from here is in the music player, or in the small one
 * while that is not in view.
 */
export default function MusicLibraryModule({ module, deviceOnline }) {
  const { listed, failed, library, kept, keptRead, liked, queue, player, now, play, toggleLike, sendToTv } = useMusic();
  useMusicWindow(!module.minimized, false);
  const [search, setSearch] = useSessionState("music", "searchQuery", "");
  const [filter, setFilter] = useSessionState("music", "filter", "all");
  // The pages that are open over the shelves, the one in view last: each
  // { kind, key }. Back closes that one.
  const [pages, setPages] = useSessionState("music", "pages", NO_PAGES);
  // The menu of a song or of a page, and the dialog over everything.
  const [menu, setMenu] = useState(null);
  const [dialog, setDialog] = useState(null);
  const { hasSongs } = player;
  // A viewer and a downloader listen and make playlists. The songs themselves
  // are an admin's.
  const isAdmin = useIsAdmin();

  // The page in view, and what it is of.
  const find = (page) => {
    if (!page) return null;
    if (page.kind === "album") return library.byAlbum.get(page.key);
    if (page.kind === "artist") return library.byArtist.get(page.key);
    if (page.kind === "liked") return kept.liked;
    return kept.playlists.find((list) => list.id === page.key);
  };
  const page = pages[pages.length - 1];
  const item = find(page) || null;
  // A page of something that was deleted or renamed elsewhere closes.
  const gone = Boolean(page && !item && listed?.looked && keptRead && !dialog);
  useEffect(() => {
    if (gone) setPages((open) => open.slice(0, -1));
  }, [gone, setPages]);

  const depth = item ? pages.length : 0;
  const tops = usePageTops(Boolean(module.minimized), depth, item ? `${page.kind} ${page.key}` : "");

  const open = useEvent((target) => {
    if (item && target.kind === item.kind && target.key === item.key) return;
    tops.start(depth + 1);
    setPages([...pages.slice(0, depth), { kind: target.kind, key: target.key }]);
  });
  // The player asks for a page when a name is pressed there.
  useRequest(musicPage, open);
  const back = () => setPages(pages.slice(0, depth - 1));
  const openArtist = useEvent((name) => {
    const artist = library.byArtist.get(String(name).toLowerCase());
    if (artist) open(artist);
  });
  const openAlbumOf = useEvent((target) => {
    const album = library.byAlbum.get(target.albumKey);
    if (album) open(album);
    else openArtist(target.by);
  });

  // Home is the shelves, from the top, with nothing searched for.
  useEffect(
    () =>
      onModuleHome("musicLibrary", () => {
        setPages(NO_PAGES);
        setSearch("");
        tops.reset();
      }),
    [setPages, setSearch, tops]
  );

  // The rows and cards are only drawn again when they change, so each kind
  // of press gets a handler that stays.
  const playSongs = useEvent((songs, index, source) => play(songs, index, source));
  const newPlaylist = useEvent(() => setDialog({ kind: "new", songs: [], open: true }));
  const isSource = (target) => now.source?.kind === target.kind && now.source.key === target.key;
  const playItem = useEvent((target) => {
    if (isSource(target) && now.on) now.toggle();
    else play(target.songs, -1, sourceOf(target));
  });
  const shuffleItem = useEvent((target) => play(target.songs, -1, sourceOf(target), true));

  const openSongMenu = useEvent((event, target, source) => setMenu({ anchor: event.currentTarget, songs: [target], song: target, source }));
  const openItemMenu = useEvent((event, target) => setMenu({ anchor: event.currentTarget, songs: target.songs, item: target }));

  // What is on the device and can go to a drive, when one is plugged in.
  const storage = useDrivesToMoveTo(deviceOnline && !module.minimized && isAdmin);
  const movable = (songs) => (storage.drives.length ? songs.filter((entry) => entry.path.startsWith(`${library.root}/`)) : NO_SONGS);
  const looseHere = useMemo(() => library.songs.filter((entry) => entry.path.startsWith(`${library.root}/`)), [library]);

  const what = ({ song: one, item: all, songs }) => (one ? one.title : all ? nameOf(all) : plural(songs.length, "song"));
  const menuDoes = {
    playNext: ({ songs }) => queue.add(songs, true),
    addToQueue: (chosen) => {
      queue.add(chosen.songs, false);
      notify(`${what(chosen)} is in the queue.`);
    },
    // Onto `list`, or onto a new playlist when there is none.
    addTo: (chosen, list) => {
      if (!list) {
        setDialog({ kind: "new", songs: chosen.songs });
        return;
      }
      addToPlaylist(list.id, chosen.songs.map((entry) => entry.path)).then(
        (added) => notify(added ? `${what(chosen)} is on ${list.title} now.` : `Already on ${list.title}.`),
        (err) => notify(err.message, { severity: "error" })
      );
    },
    like: (chosen) => toggleLike(chosen.song),
    album: (chosen) => openAlbumOf(chosen.song),
    artist: (chosen) => openArtist(chosen.song.by),
    tv: (chosen) => sendToTv({ paths: chosen.songs.map((entry) => entry.path) }),
    takeOff: (chosen) => removeFromPlaylist(chosen.source.key, chosen.song.path).catch((err) => notify(err.message, { severity: "error" })),
    rename: (chosen) => setDialog({ kind: "rename", playlist: chosen.item }),
    remove: (chosen) => setDialog({ kind: "delete", playlist: chosen.item }),
    edit: (chosen) => setDialog({ kind: "edit", about: { song: chosen.song, item: chosen.item, songs: chosen.songs } }),
    move: (chosen) => setDialog({ kind: "move", name: what(chosen), songs: movable(chosen.songs) }),
    removeSongs: (chosen) => setDialog({ kind: "deleteSongs", about: { song: chosen.song, item: chosen.item, songs: chosen.songs } }),
  };

  // A song that is dragged stays where it was put until the device has it.
  const [arranged, setArranged] = useState(null);
  const arrange = useEvent((paths) => {
    const { key } = item;
    setArranged({ key, paths });
    arrangePlaylist(key, paths)
      .catch((err) => notify(err.message, { severity: "error" }))
      .finally(() => setArranged((now) => (now?.paths === paths ? null : now)));
  });
  const addSongs = useEvent(() => setDialog({ kind: "songs", id: item.key }));

  const atRandom = () => {
    const pool = { albums: library.albums, artists: library.artists, playlists: [kept.liked, ...kept.playlists].filter((list) => list.songs.length) }[filter];
    const pick = pool?.[Math.floor(Math.random() * pool.length)];
    if (pick) play(pick.songs, -1, sourceOf(pick));
    else play(library.songs, -1, { kind: "songs", key: "all", label: "All songs" }, true);
  };

  const shown = deviceOnline && !module.minimized;
  const canFetch = useCanFetch(shown && hasSongs);
  const suggestions = useSuggestions(liveMusicSuggestions, shown && hasSongs);
  const suggested = useMemo(() => {
    const { here, away } = placeMusic(library, kept, suggestions, MOST_SUGGESTED);
    return { here, away: canFetch ? away : [] };
  }, [library, kept, suggestions, canFetch]);

  const onTv = player.tv === "music";

  const query = search.trim().toLowerCase();
  const list = useMemo(
    () => ({ current: now.path, moving: now.moving, liked, onPlay: playSongs, onLike: toggleLike, onMenu: openSongMenu }),
    [now.path, now.moving, liked, playSongs, toggleLike, openSongMenu]
  );

  let body;
  if (!listed?.looked) {
    body = failed ? (
      <EmptyState icon={CloudOffRoundedIcon} title="Can't reach your music" detail="Still trying. It'll show up once the device answers." />
    ) : (
      <GridSkeleton />
    );
  } else if (!hasSongs) {
    body = listed.reading ? (
      <EmptyState icon={LibraryMusicOutlinedIcon} title="Reading your music" detail={`${listed.read} of ${plural(listed.found, "song")} so far.`} />
    ) : (
      <EmptyState icon={LibraryMusicOutlinedIcon} title="No music yet" detail={`Add songs to ${library.root} and they will show up here.`} />
    );
  } else if (item) {
    const before = find(pages[depth - 2]);
    const moved = arranged && arranged.key === item.key ? arranged.paths.map((path) => library.byPath.get(path)).filter(Boolean) : null;
    body = (
      <Collection
        item={moved ? { ...item, songs: moved } : item}
        library={library}
        here={isSource(item) && now.on ? (now.moving ? "playing" : "paused") : ""}
        backLabel={before ? nameOf(before) : query ? "Results" : "Library"}
        onBack={back}
        onOpen={open}
        onOpenArtist={openArtist}
        onPlay={playItem}
        onShuffle={shuffleItem}
        onMenu={openItemMenu}
        onAddSongs={addSongs}
        onArrange={arrange}
        list={list}
      />
    );
  } else {
    body = (
      <Shelves
        library={library}
        kept={kept}
        filter={filter}
        query={query}
        onFilter={setFilter}
        onOpen={open}
        onPlay={playItem}
        onMenu={openItemMenu}
        onNewPlaylist={newPlaylist}
        suggested={suggested}
        list={list}
      />
    );
  }

  const { albums } = library;
  return (
    <>
      <Module
        module={module}
        online={deviceOnline}
        bodySx={{ containerType: "inline-size", containerName: "music" }}
        headerActions={
          hasSongs ? (
            <Typography component="span" sx={{ fontSize: "0.75rem", color: "text.secondary", whiteSpace: "nowrap" }}>
              {[plural(library.songs.length, "song"), albums.length ? plural(albums.length, "album") : ""].filter(Boolean).join(" · ")}
            </Typography>
          ) : null
        }
      >
        {hasSongs && !item ? (
          <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 1, mb: 2, flex: "0 0 auto" }}>
            <SearchField
              value={search}
              onChange={setSearch}
              label="Search music"
              placeholder="Search songs, albums, artists"
              height={38}
              sx={{ flex: "1 1 220px", maxWidth: 420 }}
            />
            <Tooltip title={AT_RANDOM[filter]}>
              <IconButton
                aria-label={AT_RANDOM[filter]}
                onClick={atRandom}
                sx={{ width: 38, height: 38, color: "primary.main", bgcolor: "rgba(255, 255, 255, 0.07)", "&:hover": { bgcolor: "rgba(255, 255, 255, 0.14)" } }}
              >
                <ShuffleRoundedIcon fontSize="small" />
              </IconButton>
            </Tooltip>
            {storage.drives.length && looseHere.length ? (
              <MoveButton label="Move all your music to a drive" onClick={() => setDialog({ kind: "move", name: plural(looseHere.length, "song"), songs: looseHere })} />
            ) : null}
            {query ? null : (
              <Box sx={{ display: "flex", gap: 0.75, minWidth: 0, overflowX: "auto", scrollbarWidth: "none", "&::-webkit-scrollbar": { display: "none" } }}>
                {FILTERS.map(([value, label]) => (
                  <Chip key={value} label={label} onClick={() => setFilter(value)} {...chipLook(filter === value)} />
                ))}
              </Box>
            )}
            {listed.reading ? (
              <Chip size="small" label={`Reading your music · ${listed.read} of ${listed.found}`} sx={{ ml: "auto", bgcolor: "rgba(255, 255, 255, 0.08)" }} />
            ) : null}
          </Box>
        ) : null}
        <MoveStatus enabled={deviceOnline && !module.minimized && isAdmin} />
        <Box
          ref={tops.ref}
          onScroll={tops.onScroll}
          sx={{ ...musicSx, ...scrollbarSx, flex: "1 1 auto", minHeight: 0, minWidth: 0, px: 0.5, mx: -0.5, overflowY: "auto", overflowX: "hidden", touchAction: "pan-y", overscrollBehavior: "contain" }}
        >
          {body}
        </Box>
      </Module>
      <MusicMenu
        menu={menu}
        onClose={() => setMenu(null)}
        playlists={kept.playlists}
        liked={Boolean(menu?.song && liked.has(menu.song.path))}
        tv={player.tv === "ready" || onTv}
        queueable={!onTv}
        admin={isAdmin}
        movable={movable(menu?.songs || NO_SONGS).length > 0}
        on={menuDoes}
      />
      {dialog?.kind === "new" ? (
        <PlaylistDialog
          songs={dialog.songs}
          onClose={() => setDialog(null)}
          onDone={(made) => {
            // An empty one is filled right away.
            if (!dialog.open) notify(`${made.name} is ready.`);
            else {
              open({ kind: "playlist", key: made.id });
              setDialog({ kind: "songs", id: made.id });
            }
          }}
        />
      ) : null}
      {dialog?.kind === "songs" && kept.playlists.some((entry) => entry.id === dialog.id) ? (
        <AddSongsDialog playlist={kept.playlists.find((entry) => entry.id === dialog.id)} library={library} kept={kept} onClose={() => setDialog(null)} />
      ) : null}
      {dialog?.kind === "edit" ? (
        <EditMusicDialog
          {...dialog.about}
          onClose={() => setDialog(null)}
          onRenamed={(name) => setPages((open) => open.map((entry) => (entry.kind === "artist" && entry.key === dialog.about.item.key ? { kind: "artist", key: name.toLowerCase() } : entry)))}
        />
      ) : null}
      {dialog?.kind === "move" ? <MoveDialog kind="music" name={dialog.name} files={dialog.songs} storage={storage} onClose={() => setDialog(null)} /> : null}
      {dialog?.kind === "deleteSongs" ? <DeleteMusicDialog {...dialog.about} onClose={() => setDialog(null)} onDeleted={queue.forget} /> : null}
      {dialog?.kind === "rename" ? <PlaylistDialog playlist={dialog.playlist} onClose={() => setDialog(null)} /> : null}
      {dialog?.kind === "delete" ? <DeletePlaylistDialog playlist={dialog.playlist} onClose={() => setDialog(null)} /> : null}
    </>
  );
}
