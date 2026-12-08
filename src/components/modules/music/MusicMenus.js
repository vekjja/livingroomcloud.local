// The menu of a song, an album, an artist or a playlist, and the small
// windows that name a playlist or ask before one is deleted.

import React, { useRef, useState } from "react";
import { Divider, ListItemIcon, Menu, MenuItem, TextField } from "@mui/material";
import AddRoundedIcon from "@mui/icons-material/AddRounded";
import AlbumOutlinedIcon from "@mui/icons-material/AlbumOutlined";
import ArrowBackRoundedIcon from "@mui/icons-material/ArrowBackRounded";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import EditRoundedIcon from "@mui/icons-material/EditRounded";
import FavoriteBorderRoundedIcon from "@mui/icons-material/FavoriteBorderRounded";
import FavoriteRoundedIcon from "@mui/icons-material/FavoriteRounded";
import PersonOutlineRoundedIcon from "@mui/icons-material/PersonOutlineRounded";
import PlaylistAddRoundedIcon from "@mui/icons-material/PlaylistAddRounded";
import PlaylistPlayRoundedIcon from "@mui/icons-material/PlaylistPlayRounded";
import QueueMusicRoundedIcon from "@mui/icons-material/QueueMusicRounded";
import RemoveCircleOutlineRoundedIcon from "@mui/icons-material/RemoveCircleOutlineRounded";
import TvRoundedIcon from "@mui/icons-material/TvRounded";
import { plural } from "../../../utils/format";
import { deletePlaylist, newPlaylist, renamePlaylist } from "../../../utils/musicLibrary";
import Prompt from "../../common/Prompt";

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
 * @param {Object} props.on - What each choice does. They are given the menu.
 */
export function MusicMenu({ menu, onClose, playlists, liked, tv, queueable, on }) {
  // What it offers stays while it fades out.
  const shown = useRef({ menu, liked });
  if (menu) shown.current = { menu, liked };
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
              <Item key="delete" icon={DeleteOutlineIcon} onClick={pick(on.remove)} sx={{ color: "error.main", "& .MuiListItemIcon-root": { color: "error.main" } }}>
                Delete playlist
              </Item>
            ) : null,
          ]}
    </Menu>
  );
}

/**
 * PlaylistDialog names a new playlist, with `songs` on it to start with, or
 * gives `playlist` another name. onDone is given a new playlist.
 */
export function PlaylistDialog({ playlist, songs = [], onClose, onDone }) {
  const [name, setName] = useState(playlist?.title || "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const clean = name.trim();

  const save = async () => {
    setBusy(true);
    setError("");
    try {
      if (playlist) await renamePlaylist(playlist.id, clean);
      else onDone?.(await newPlaylist(clean, songs.map((song) => song.path)));
      onClose();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const remove = async () => {
    setBusy(true);
    try {
      await deletePlaylist(playlist.id);
      onClose();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };
  return (
    <Prompt
      danger
      icon={DeleteOutlineIcon}
      title={`Delete ${playlist.title}?`}
      detail="Only the playlist goes. Its songs stay in your library."
      onClose={onClose}
      go="Delete"
      going="Deleting"
      onGo={remove}
      busy={busy}
      error={error}
    />
  );
}
