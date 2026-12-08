import React from "react";
import { Box, IconButton, Typography } from "@mui/material";
import CloseRoundedIcon from "@mui/icons-material/CloseRounded";
import PlaylistAddRoundedIcon from "@mui/icons-material/PlaylistAddRounded";
import { MUTED } from "../../../theme/colors";
import { labelSx, scrollbarSx } from "../../common/controls";
import { PlayerButton } from "../../player/PlayerControls";
import { Cover, musicSx } from "./MusicCards";
import { Equalizer } from "./musicUi";

const plainButton = { p: 0, border: 0, background: "none", color: "inherit", font: "inherit", textAlign: "left", cursor: "pointer" };

function QueueRow({ song, on, moving, label, onPress, onRemove }) {
  return (
    <div className={on ? "song on" : "song"}>
      <button type="button" className="song-press" aria-label={label} disabled={!onPress} onClick={onPress}>
        <span className="song-art">
          <Cover cover={song.cover} info={song} small />
          {on ? (
            <span className="song-over">
              <Equalizer moving={moving} size={16} />
            </span>
          ) : null}
        </span>
        <span className="song-text">
          <span className="song-title">{song.title}</span>
          <span className="song-artist">{song.artist}</span>
        </span>
      </button>
      {onRemove ? (
        <IconButton size="small" aria-label={`Take ${song.title} out of the queue`} onClick={onRemove} sx={{ color: MUTED }}>
          <CloseRoundedIcon sx={{ fontSize: 18 }} />
        </IconButton>
      ) : null}
    </div>
  );
}

const headingSx = { ...labelSx, display: "flex", alignItems: "center", minHeight: 28, mt: 2, mb: 0.5, px: 1 };

/**
 * Queue is what plays now and what comes after it: first the songs somebody
 * asked for, then the rest of the list, and what goes on when that is
 * through. With room it stands beside the player, and without over it.
 * @param {Object} props
 * @param {() => void} props.onSave - Makes a playlist of it.
 * @param {boolean} props.beside - There is room for it beside the player.
 * @param {number} [props.under] - How much of its top lies under something else.
 * @param {React.ReactNode} [props.children] - Below it.
 */
export default function Queue({ player, queue, beside, onClose, onSave, under = 0, children }) {
  const { song, source } = player;
  const after = queue.after();
  return (
    <Box
      sx={{
        ...musicSx,
        display: "flex",
        flexDirection: "column",
        minHeight: 0,
        p: 1.5,
        ...(under ? { pt: `${under}px` } : null),
        ...(beside
          ? { flex: "0 0 min(320px, 44%)", bgcolor: "rgba(0, 0, 0, 0.22)" }
          : { position: "absolute", inset: 0, zIndex: 2, bgcolor: "background.paper", backgroundImage: "linear-gradient(rgba(255, 255, 255, 0.05), rgba(255, 255, 255, 0.05))" }),
      }}
    >
      <Box sx={{ display: "flex", alignItems: "center", flex: "0 0 auto", pl: 1 }}>
        <Typography sx={{ flex: "1 1 auto", fontSize: "1rem", fontWeight: 700 }}>Queue</Typography>
        <PlayerButton label="Make a playlist of this" disabled={!song} onClick={onSave}>
          <PlaylistAddRoundedIcon />
        </PlayerButton>
        <PlayerButton label="Hide the queue" onClick={onClose}>
          <CloseRoundedIcon />
        </PlayerButton>
      </Box>
      <Box sx={{ flex: "1 1 auto", minHeight: 0, overflowY: "auto", overflowX: "hidden", pr: 0.5, ...scrollbarSx, "& .song-press:disabled": { cursor: "default" } }}>
        {song ? (
          <>
            <Box sx={{ ...headingSx, mt: 0.5 }}>Now playing</Box>
            <QueueRow song={song} on moving={player.playing} label={`${song.title} is playing`} />
          </>
        ) : (
          <Typography sx={{ px: 1, py: 3, fontSize: "0.875rem", color: MUTED, textAlign: "center" }}>
            Nothing is lined up. Play something, or add songs from their menus.
          </Typography>
        )}
        {queue.next.length ? (
          <>
            <Box sx={headingSx}>
              <Box component="span" sx={{ flex: "1 1 auto" }}>
                Next up
              </Box>
              <Box component="button" type="button" onClick={queue.clear} sx={{ ...plainButton, ...labelSx, color: "primary.main" }}>
                Clear
              </Box>
            </Box>
            {queue.next.map(({ song: next, place }) => (
              <QueueRow key={`${place} ${next.path}`} song={next} label={next.title} onRemove={() => queue.remove(place)} />
            ))}
          </>
        ) : null}
        {queue.upcoming.length ? (
          <>
            <Box sx={headingSx}>{source?.label ? `Next from ${source.label}` : "After that"}</Box>
            {queue.upcoming.map(({ song: later, place }) => (
              <QueueRow key={`${place} ${later.path}`} song={later} label={`Skip to ${later.title}`} onPress={() => queue.jump(place)} />
            ))}
          </>
        ) : null}
        {song && after ? (
          <Typography noWrap sx={{ px: 1, py: 1.25, fontSize: "0.8125rem", color: MUTED }}>
            Then{" "}
            <Box component="b" sx={{ color: "text.primary", fontWeight: 600 }}>
              {after.source.label}
            </Box>
          </Typography>
        ) : null}
        {children}
      </Box>
    </Box>
  );
}
