// The music in the library: the albums, artists and playlists, their pages,
// and what can be done with them. The library window shows it beside the
// videos. What is played from here is in the music player, or in the small
// one while that is not in view.

import React, { useEffect, useMemo, useState } from "react";
import { Box } from "@mui/material";
import { MoveDialog } from "../../common/MoveToDrive";
import { useIsAdmin } from "../../../utils/access";
import { plural } from "../../../utils/format";
import { addToPlaylist, arrangePlaylist, removeFromPlaylist } from "../../../utils/musicLibrary";
import { notify } from "../../../utils/notify";
import { positionOf } from "../../../utils/shares";
import { useRequest } from "../../../utils/request";
import { useEvent } from "../../../utils/useEvent";
import { GridSkeleton, musicSx, nameOf } from "./MusicCards";
import { shareSong } from "../../share/ShareButton";
import { AddSongsDialog, DeleteMusicDialog, DeletePlaylistDialog, EditMusicDialog, MusicMenu, PlaylistDialog } from "./MusicMenus";
import { Collection, MusicRows, Shelves } from "./MusicPages";
import { useMusic, useMusicWindow } from "./MusicSession";
import { searchMusic } from "./musicModel";
import { musicPage } from "./musicPageRequest";

/** The kinds of page that are the music's. */
export const MUSIC_PAGES = new Set(["album", "artist", "playlist", "liked"]);

const NO_SONGS = [];

// What the shuffle button plays, by what is being looked at.
const AT_RANDOM = { all: "Shuffle all your music", songs: "Shuffle all your music", albums: "Play an album at random", artists: "Play an artist at random", playlists: "Play a playlist at random" };

const sourceOf = (item) => ({ kind: item.kind, key: item.key, label: nameOf(item) });

/**
 * useMusicShelf is the music of the library window.
 * @param {Object} props
 * @param {boolean} props.inView - The window is not put away.
 * @param {boolean} props.shown - It is in view and the device answers.
 * @param {Object} [props.page] - The page in front: { kind, key }.
 * @param {string} props.query - What is searched for, in lower case.
 * @param {Object} props.nav - Opens and closes the library's pages.
 * @param {Object} props.storage - The drives what is here can move to.
 */
export function useMusicShelf({ inView, shown, page, query, nav, storage }) {
  const { listed, failed, library, kept, keptRead, liked, queue, player, now, play, toggleLike, sendToTv } = useMusic();
  // The library looks at the music while it is open, whatever it shows, so
  // it knows whether there is some.
  useMusicWindow(inView, false);
  // The menu of a song or of a page, and the dialog over everything.
  const [menu, setMenu] = useState(null);
  const [dialog, setDialog] = useState(null);
  // A viewer and a downloader listen and make playlists. The songs themselves
  // are an admin's.
  const isAdmin = useIsAdmin();

  const mine = Boolean(page && MUSIC_PAGES.has(page.kind));
  const find = (target) => {
    if (!target || !MUSIC_PAGES.has(target.kind)) return null;
    if (target.kind === "album") return library.byAlbum.get(target.key) || null;
    if (target.kind === "artist") return library.byArtist.get(target.key) || null;
    if (target.kind === "liked") return kept.liked;
    return kept.playlists.find((list) => list.id === target.key) || null;
  };
  const item = mine ? find(page) : null;
  // A page of something that was deleted or renamed elsewhere closes.
  const gone = mine && !item && Boolean(listed?.looked) && keptRead && !dialog;
  const { setPages } = nav;
  useEffect(() => {
    if (gone) setPages((open) => open.slice(0, -1));
  }, [gone, setPages]);

  const open = useEvent((target) => nav.openPage(target.kind, target.key));
  // The player asks for a page when a name is pressed there.
  useRequest(musicPage, open);
  const openArtist = useEvent((name) => {
    const artist = library.byArtist.get(String(name).toLowerCase());
    if (artist) open(artist);
  });
  const openAlbumOf = useEvent((target) => {
    const album = library.byAlbum.get(target.albumKey);
    if (album) open(album);
    else openArtist(target.by);
  });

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
  const movable = (songs) => (storage.drives.length ? songs.filter((entry) => entry.path.startsWith(`${library.root}/`)) : NO_SONGS);
  const loose = useMemo(() => library.songs.filter((entry) => entry.path.startsWith(`${library.root}/`)), [library]);

  const what = ({ song: one, item: all, songs }) => (one ? one.title : all ? nameOf(all) : plural(songs.length, "song"));
  const menuDoes = {
    play: (chosen) => play(chosen.songs, -1, sourceOf(chosen.item)),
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
    // A link to the song that plays can start where it is: on the TV, as
    // the player says, or in this browser.
    share: ({ song: shared }) => shareSong(shared, () => positionOf("song", shared.path) ?? (player.on && player.song?.path === shared.path ? player.time.get() : 0)),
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
      .finally(() => setArranged((latest) => (latest?.paths === paths ? null : latest)));
  });
  const addSongs = useEvent(() => setDialog({ kind: "songs", id: item.key }));

  const atRandom = (filter) => {
    const pool = { albums: library.albums, artists: library.artists, playlists: [kept.liked, ...kept.playlists].filter((list) => list.songs.length) }[filter];
    const pick = pool?.[Math.floor(Math.random() * pool.length)];
    if (pick) play(pick.songs, -1, sourceOf(pick));
    else play(library.songs, -1, { kind: "songs", key: "all", label: "All songs" }, true);
  };

  const onTv = player.tv === "music";

  const list = useMemo(
    () => ({ current: now.path, moving: now.moving, liked, onPlay: playSongs, onLike: toggleLike, onMenu: openSongMenu }),
    [now.path, now.moving, liked, playSongs, toggleLike, openSongMenu]
  );
  const found = useMemo(() => (query ? searchMusic(library, kept, query) : null), [library, kept, query]);
  const cards = { library, kept, onOpen: open, onPlay: playItem, onMenu: openItemMenu, onNewPlaylist: newPlaylist, list };

  const { albums, songs } = library;
  return {
    library,
    failed,
    ready: Boolean(listed?.looked) || failed,
    here: player.hasSongs,
    // How far a first look through a big folder is: { read, found }.
    reading: listed?.reading ? { read: listed.read, found: listed.found } : null,
    matches: Boolean(found && (found.songs.length || found.albums.length || found.artists.length || found.playlists.length)),
    // The same of one kind of it.
    matchesIn: (filter) => Boolean(found?.[filter]?.length),
    albums: albums.length,
    artists: library.artists.length,
    note: player.hasSongs ? [plural(songs.length, "song"), albums.length ? plural(albums.length, "album") : ""].filter(Boolean).join(" · ") : "",
    find,
    nameOf,
    shuffleLabel: (filter) => AT_RANDOM[filter],
    shuffle: atRandom,
    loose: storage.drives.length ? loose : NO_SONGS,
    askToMoveAll: () => setDialog({ kind: "move", name: plural(loose.length, "song"), songs: loose }),
    skeleton: (
      <Box sx={musicSx}>
        <GridSkeleton />
      </Box>
    ),

    /** page is the page of an album, an artist or a playlist. */
    page: (target, backLabel) => {
      const moved = arranged && arranged.key === target.key ? arranged.paths.map((path) => library.byPath.get(path)).filter(Boolean) : null;
      return (
        <Box sx={musicSx}>
          <Collection
            item={moved ? { ...target, songs: moved } : target}
            library={library}
            here={isSource(target) && now.on ? (now.moving ? "playing" : "paused") : ""}
            backLabel={backLabel}
            onBack={nav.back}
            onOpen={open}
            onOpenArtist={openArtist}
            onPlay={playItem}
            onShuffle={shuffleItem}
            onMenu={openItemMenu}
            onAddSongs={addSongs}
            onArrange={arrange}
            list={list}
          />
        </Box>
      );
    },

    /** shelf is one kind of the music, or what of it a search found. */
    shelf: (filter) => (
      <Box sx={musicSx}>
        <Shelves filter={filter} query={query} found={found} {...cards} />
      </Box>
    ),

    /** rows is the music in "All". */
    rows: (onMore) => (
      <Box sx={musicSx}>
        <MusicRows query={query} found={found} onMore={onMore} {...cards} />
      </Box>
    ),

    overlays: (
      <>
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
    ),
  };
}
