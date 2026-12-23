// The menu of a song, an album, an artist or a playlist, and the small
// windows: to name a playlist and put songs on it, to put names right, and to
// ask before something is deleted.

import React, { useMemo, useRef, useState } from "react";
import { Box, Divider, ListItemIcon, Menu, MenuItem, TextField, Typography } from "@mui/material";
import AddRoundedIcon from "@mui/icons-material/AddRounded";
import AlbumOutlinedIcon from "@mui/icons-material/AlbumOutlined";
import ArrowBackRoundedIcon from "@mui/icons-material/ArrowBackRounded";
import CheckRoundedIcon from "@mui/icons-material/CheckRounded";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import DriveFileMoveRoundedIcon from "@mui/icons-material/DriveFileMoveRounded";
import EditRoundedIcon from "@mui/icons-material/EditRounded";
import FavoriteBorderRoundedIcon from "@mui/icons-material/FavoriteBorderRounded";
import FavoriteRoundedIcon from "@mui/icons-material/FavoriteRounded";
import IosShareRoundedIcon from "@mui/icons-material/IosShareRounded";
import PersonOutlineRoundedIcon from "@mui/icons-material/PersonOutlineRounded";
import PlayArrowRoundedIcon from "@mui/icons-material/PlayArrowRounded";
import PlaylistAddRoundedIcon from "@mui/icons-material/PlaylistAddRounded";
import PlaylistPlayRoundedIcon from "@mui/icons-material/PlaylistPlayRounded";
import QueueMusicRoundedIcon from "@mui/icons-material/QueueMusicRounded";
import RemoveCircleOutlineRoundedIcon from "@mui/icons-material/RemoveCircleOutlineRounded";
import TvRoundedIcon from "@mui/icons-material/TvRounded";
import { MUTED } from "../../../theme/colors";
import { plural } from "../../../utils/format";
import { addToPlaylist, deletePlaylist, deleteSongs, newPlaylist, removeFromPlaylist, renamePlaylist, renameSongs } from "../../../utils/musicLibrary";
import { notify } from "../../../utils/notify";
import { SearchField, scrollbarSx } from "../../common/controls";
import Prompt from "../../common/Prompt";
import { Cover, musicSx, nameOf } from "./MusicCards";
import { searchMusic } from "./musicModel";

function Item({ icon: Icon, children, ...item }) {
  return (
    <MenuItem {...item}>
      <ListItemIcon>
        <Icon fontSize="small" />
      </ListItemIcon>
      {children}
    </MenuItem>
  );
}

/**
 * MusicMenu is what can be done with one song, or with all the songs of an
 * album, an artist or a playlist.
 * @param {Object} props
 * @param {Object} [props.menu] - { anchor, songs, song, item, source }: `song` for one song,
 *   listed on the page of `source`. `item` for an album, an artist or a playlist.
 * @param {Object[]} props.playlists
 * @param {boolean} props.liked - Whether the song is liked.
 * @param {boolean} props.tv - A TV is plugged in, to play them on.
 * @param {boolean} props.queueable - Songs can be lined up. The TV takes a whole list, and has no queue to add to.
 * @param {boolean} props.admin - A song can be shared, and the files renamed and deleted.
 * @param {boolean} props.movable - Some of them are on the device, and a drive is plugged in.
 * @param {Object} props.on - What each choice does. They are given the menu.
 */
export function MusicMenu({ menu, onClose, playlists, liked, tv, queueable, admin, movable, on }) {
  // What it offers stays while it fades out.
  const shown = useRef({ menu, liked, movable });
  if (menu) shown.current = { menu, liked, movable };
  const { song, item, source, songs = [] } = shown.current.menu || {};
  // The playlists, in place of the choices.
  const [picking, setPicking] = useState(false);

  const close = () => {
    onClose();
    setPicking(false);
  };
  const pick = (action) => () => {
    close();
    action(shown.current.menu);
  };
  const none = !songs.length;
  // What of the library itself it is about, when it is.
  const what = song ? "song" : item?.kind === "album" || item?.kind === "artist" ? item.kind : "";
  const danger = { color: "error.main", "& .MuiListItemIcon-root": { color: "error.main" } };

  return (
    <Menu anchorEl={menu?.anchor} open={Boolean(menu)} onClose={close} slotProps={{ paper: { sx: { minWidth: 220, maxHeight: 420 } } }}>
      {picking
        ? [
            <Item key="back" icon={ArrowBackRoundedIcon} onClick={() => setPicking(false)}>
              Back
            </Item>,
            <Divider key="line" sx={{ my: "6px !important" }} />,
            <Item key="new" icon={AddRoundedIcon} onClick={pick((chosen) => on.addTo(chosen, null))}>
              New playlist
            </Item>,
            ...playlists
              .filter((list) => list.id !== item?.id)
              .map((list) => (
                <Item key={list.id} icon={PlaylistPlayRoundedIcon} onClick={pick((chosen) => on.addTo(chosen, list))}>
                  {list.title}
                </Item>
              )),
          ]
        : [
            // A touch screen has no play button on a cover, so it is here.
            item ? (
              <Item key="play" icon={PlayArrowRoundedIcon} disabled={none} onClick={pick(on.play)}>
                Play
              </Item>
            ) : null,
            queueable ? (
              <Item key="next" icon={PlaylistPlayRoundedIcon} disabled={none} onClick={pick(on.playNext)}>
                Play next
              </Item>
            ) : null,
            queueable ? (
              <Item key="queue" icon={QueueMusicRoundedIcon} disabled={none} onClick={pick(on.addToQueue)}>
                Add to the queue
              </Item>
            ) : null,
            <Item key="add" icon={PlaylistAddRoundedIcon} disabled={none} onClick={() => setPicking(true)}>
              Add to a playlist
            </Item>,
            tv ? (
              <Item key="tv" icon={TvRoundedIcon} disabled={none} onClick={pick(on.tv)}>
                Play on the TV
              </Item>
            ) : null,
            song ? (
              <Item key="like" icon={shown.current.liked ? FavoriteRoundedIcon : FavoriteBorderRoundedIcon} onClick={pick(on.like)}>
                {shown.current.liked ? "Take out of Liked Songs" : "Like"}
              </Item>
            ) : null,
            admin && song ? (
              <Item key="share" icon={IosShareRoundedIcon} onClick={pick(on.share)}>
                Share
              </Item>
            ) : null,
            song ? <Divider key="line" sx={{ my: "6px !important" }} /> : null,
            song?.albumKey && source?.kind !== "album" ? (
              <Item key="album" icon={AlbumOutlinedIcon} onClick={pick(on.album)}>
                Go to the album
              </Item>
            ) : null,
            song && source?.kind !== "artist" ? (
              <Item key="artist" icon={PersonOutlineRoundedIcon} onClick={pick(on.artist)}>
                Go to the artist
              </Item>
            ) : null,
            song && source?.kind === "playlist" ? (
              <Item key="off" icon={RemoveCircleOutlineRoundedIcon} onClick={pick(on.takeOff)}>
                Take off this playlist
              </Item>
            ) : null,
            item?.kind === "playlist" ? <Divider key="line2" sx={{ my: "6px !important" }} /> : null,
            item?.kind === "playlist" ? (
              <Item key="rename" icon={EditRoundedIcon} onClick={pick(on.rename)}>
                Rename
              </Item>
            ) : null,
            item?.kind === "playlist" ? (
              <Item key="delete" icon={DeleteOutlineIcon} onClick={pick(on.remove)} sx={danger}>
                Delete playlist
              </Item>
            ) : null,
            admin && what ? <Divider key="line3" sx={{ my: "6px !important" }} /> : null,
            admin && what ? (
              <Item key="edit" icon={EditRoundedIcon} disabled={none} onClick={pick(on.edit)}>
                {what === "song" ? "Edit the song" : what === "album" ? "Edit the album" : "Rename the artist"}
              </Item>
            ) : null,
            admin && what && shown.current.movable ? (
              <Item key="move" icon={DriveFileMoveRoundedIcon} onClick={pick(on.move)}>
                Move to a drive
              </Item>
            ) : null,
            admin && what ? (
              <Item key="gone" icon={DeleteOutlineIcon} disabled={none} onClick={pick(on.removeSongs)} sx={danger}>
                {`Delete ${what === "artist" ? "everything by them" : `the ${what}`}`}
              </Item>
            ) : null,
          ]}
    </Menu>
  );
}

// useWork runs one piece of work on the device, and closes the window when it
// is done. `busy` says that it is under way, and `error` what went wrong.
function useWork(onClose) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const run = async (work) => {
    setBusy(true);
    setError("");
    try {
      await work();
      onClose();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };
  return { busy, error, run };
}

/**
 * PlaylistDialog names a new playlist, with `songs` on it to start with, or
 * gives `playlist` another name. onDone is given a new playlist.
 */
export function PlaylistDialog({ playlist, songs = [], onClose, onDone }) {
  const [name, setName] = useState(playlist?.title || "");
  const { busy, error, run } = useWork(onClose);
  const clean = name.trim();

  // It closes first, as what comes next may be another window.
  const save = async () => {
    let made = null;
    await run(async () => {
      if (playlist) await renamePlaylist(playlist.id, clean);
      else made = await newPlaylist(clean, songs.map((song) => song.path));
    });
    if (made) onDone?.(made);
  };

  return (
    <Prompt
      icon={playlist ? EditRoundedIcon : PlaylistAddRoundedIcon}
      title={playlist ? "Rename playlist" : "New playlist"}
      detail={!playlist && songs.length ? `It starts with ${songs.length === 1 ? songs[0].title : plural(songs.length, "song")} on it.` : ""}
      onClose={onClose}
      go={playlist ? "Rename" : "Make it"}
      going="Saving"
      onGo={save}
      ready={Boolean(clean) && clean !== playlist?.title}
      busy={busy}
      error={error}
    >
      <TextField
        autoFocus
        fullWidth
        size="small"
        label="Name"
        placeholder="Road trip"
        value={name}
        onChange={(event) => setName(event.target.value.slice(0, 80))}
        disabled={busy}
      />
    </Prompt>
  );
}

/** DeletePlaylistDialog asks before a playlist is deleted. */
export function DeletePlaylistDialog({ playlist, onClose }) {
  const { busy, error, run } = useWork(onClose);
  return (
    <Prompt
      danger
      icon={DeleteOutlineIcon}
      title={`Delete ${playlist.title}?`}
      detail="Only the playlist goes. Its songs stay in your library."
      onClose={onClose}
      go="Delete"
      going="Deleting"
      onGo={() => run(() => deletePlaylist(playlist.id))}
      busy={busy}
      error={error}
    />
  );
}

/**
 * EditMusicDialog puts right what a song, an album or an artist is called. A
 * loose song can be put on an album this way. The files keep their own names.
 * @param {Object} props
 * @param {Object} [props.song] - The song it is about, or else
 * @param {Object} [props.item] - the album or the artist.
 * @param {Object[]} props.songs
 * @param {() => void} props.onClose
 * @param {(name: string) => void} [props.onRenamed] - What an artist is called now.
 */
export function EditMusicDialog({ song, item, songs, onClose, onRenamed }) {
  const kind = song ? "song" : item.kind;
  const was = {
    title: song?.title || "",
    album: song ? song.album || "" : item.title || "",
    artist: song ? song.artist : item.kind === "artist" ? item.name : item.artist,
    year: String((song ? song.year : item.year) || ""),
  };
  const [names, setNames] = useState(was);
  const { busy, error, run } = useWork(onClose);
  const change = (name, clean = (text) => text) => (event) => setNames({ ...names, [name]: clean(event.target.value) });
  const said = Object.fromEntries(Object.entries(names).map(([name, text]) => [name, text.trim()]));
  const changed = (name) => (said[name] !== was[name] ? said[name] : "");
  const save = () =>
    run(async () => {
      const paths = songs.map((entry) => entry.path);
      const { title, album, artist, year } = { title: changed("title"), album: changed("album"), artist: changed("artist"), year: Number(changed("year")) || 0 };
      // The name of a song says that the artist is that song's alone.
      if (song) await renameSongs(paths, { title: title || (artist ? said.title : ""), artist, album, year });
      else await renameSongs(paths, { artist, album, year });
      if (kind === "artist") onRenamed?.(said.artist);
    });
  const field = (name, label, props) => <TextField fullWidth size="small" label={label} value={names[name]} onChange={change(name)} disabled={busy} {...props} />;
  const digits = (text) => text.replace(/\D/g, "").slice(0, 4);
  return (
    <Prompt
      icon={EditRoundedIcon}
      title={kind === "song" ? "Edit the song" : kind === "album" ? "Edit the album" : "Rename the artist"}
      detail={kind === "song" ? "" : `${plural(songs.length, "song")}. A cover that is missing is looked up by the new name.`}
      onClose={onClose}
      go="Save"
      going="Saving"
      onGo={save}
      ready={["title", "album", "artist", "year"].some(changed) && Boolean(said.artist) && (!song || Boolean(said.title))}
      busy={busy}
      error={error}
    >
      <Box sx={{ display: "flex", flexDirection: "column", gap: 1.75 }}>
        {kind === "song" ? field("title", "Title", { autoFocus: true }) : null}
        {kind === "album" ? field("album", "Album", { autoFocus: true }) : null}
        {field("artist", "Artist", { autoFocus: kind === "artist" })}
        {kind === "song" ? field("album", "Album") : null}
        {kind === "artist" ? null : field("year", "Year", { onChange: change("year", digits), inputProps: { inputMode: "numeric" }, sx: { maxWidth: 110 } })}
      </Box>
    </Prompt>
  );
}

/** DeleteMusicDialog asks before a song, an album, or all that is there of an artist is deleted. */
export function DeleteMusicDialog({ song, item, songs, onClose, onDeleted }) {
  const { busy, error, run } = useWork(onClose);
  const name = song ? song.title : nameOf(item);
  const count = plural(songs.length, "song");
  const detail = song
    ? `${song.artist}'s song goes, file and all. This can't be undone.`
    : item.kind === "album"
    ? `${songs.length === 1 ? "Its one song goes" : `All its ${count} go`}, with the folder and the cover. This can't be undone.`
    : `${count} on ${plural(item.albums.length, "album")} go, files and all. This can't be undone.`;
  return (
    <Prompt
      danger
      icon={DeleteOutlineIcon}
      title={song || item.kind === "album" ? `Delete ${name}?` : `Delete everything by ${name}?`}
      detail={detail}
      onClose={onClose}
      cancel="Keep it"
      go="Delete"
      going="Deleting"
      onGo={() =>
        run(async () => {
          const paths = songs.map((entry) => entry.path);
          await deleteSongs(paths);
          onDeleted(paths);
          notify(`${name} is gone.`);
        })
      }
      busy={busy}
      error={error}
    />
  );
}

// This many songs are offered at a time. More is a reason to type more.
const MOST_OFFERED = 60;

/**
 * AddSongsDialog puts songs on a playlist: a search, and a press on each one
 * that is wanted. A press on one that is on it takes it off again.
 */
export function AddSongsDialog({ playlist, library, kept, onClose }) {
  const [search, setSearch] = useState("");
  // What was pressed and is on its way to the device, by path.
  const [wishes, setWishes] = useState({});
  const query = search.trim().toLowerCase();
  const on = new Set(playlist.songs.map((song) => song.path));
  // Without a search, what was played last and what is by the same artists.
  const offered = useMemo(() => {
    if (query) return searchMusic(library, kept, query).songs.slice(0, MOST_OFFERED);
    const artists = new Set(playlist.songs.map((song) => song.by));
    const start = [...kept.recent, ...library.songs.filter((song) => artists.has(song.by)), ...library.songs];
    return [...new Set(start)].slice(0, MOST_OFFERED);
    // The list does not move while songs are picked from it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, library]);

  const toggle = async (song) => {
    const { path } = song;
    const wanted = !(wishes[path] ?? on.has(path));
    setWishes((now) => ({ ...now, [path]: wanted }));
    try {
      if (wanted) await addToPlaylist(playlist.id, [path]);
      else await removeFromPlaylist(playlist.id, path);
    } catch (err) {
      notify(err.message, { severity: "error" });
    } finally {
      setWishes((now) => {
        const rest = { ...now };
        delete rest[path];
        return rest;
      });
    }
  };

  return (
    <Prompt icon={PlaylistAddRoundedIcon} title={`Add songs to ${playlist.title}`} detail={plural(playlist.songs.length, "song")} width={520} onClose={onClose} cancel="Done">
      <SearchField value={search} onChange={setSearch} label="Search songs" placeholder="Search songs, albums, artists" autoFocus height={40} />
      <Box sx={{ ...musicSx, ...scrollbarSx, height: "min(420px, 48vh)", overflowY: "auto", mt: 1.5 }}>
        {offered.length ? (
          offered.map((song) => {
            const there = wishes[song.path] ?? on.has(song.path);
            return (
              <div key={song.path} className="song">
                <button type="button" className="song-press" aria-pressed={there} aria-label={`${there ? "Take off" : "Add"} ${song.title} by ${song.artist}`} onClick={() => toggle(song)}>
                  <span className="song-art">
                    <Cover cover={song.cover} info={song} small />
                  </span>
                  <span className="song-text">
                    <span className="song-title">{song.title}</span>
                    <span className="song-artist">{song.artist}</span>
                  </span>
                  <Box component="span" sx={{ display: "flex", flex: "0 0 auto", color: there ? "primary.main" : MUTED }}>
                    {there ? <CheckRoundedIcon /> : <AddRoundedIcon />}
                  </Box>
                </button>
              </div>
            );
          })
        ) : (
          <Typography sx={{ py: 4, textAlign: "center", fontSize: "0.875rem", color: MUTED }}>No songs match “{search.trim()}”.</Typography>
        )}
      </Box>
    </Prompt>
  );
}
