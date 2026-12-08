// What is playing, and the buttons for it: the bar along the bottom of the
// music window, the big view of the same for a phone, and the queue.

import React, { useState } from "react";
import { Box, IconButton, Slider, Tooltip, Typography } from "@mui/material";
import CastRoundedIcon from "@mui/icons-material/CastRounded";
import CloseRoundedIcon from "@mui/icons-material/CloseRounded";
import FavoriteBorderRoundedIcon from "@mui/icons-material/FavoriteBorderRounded";
import FavoriteRoundedIcon from "@mui/icons-material/FavoriteRounded";
import KeyboardArrowDownRoundedIcon from "@mui/icons-material/KeyboardArrowDownRounded";
import PauseRoundedIcon from "@mui/icons-material/PauseRounded";
import PlayArrowRoundedIcon from "@mui/icons-material/PlayArrowRounded";
import QueueMusicRoundedIcon from "@mui/icons-material/QueueMusicRounded";
import RepeatOneRoundedIcon from "@mui/icons-material/RepeatOneRounded";
import RepeatRoundedIcon from "@mui/icons-material/RepeatRounded";
import ShuffleRoundedIcon from "@mui/icons-material/ShuffleRounded";
import SkipNextRoundedIcon from "@mui/icons-material/SkipNextRounded";
import SkipPreviousRoundedIcon from "@mui/icons-material/SkipPreviousRounded";
import TvRoundedIcon from "@mui/icons-material/TvRounded";
import VolumeDownRoundedIcon from "@mui/icons-material/VolumeDownRounded";
import VolumeOffRoundedIcon from "@mui/icons-material/VolumeOffRounded";
import VolumeUpRoundedIcon from "@mui/icons-material/VolumeUpRounded";
import { MUTED } from "../../../theme/colors";
import { coverUrl } from "../../../utils/musicLibrary";
import { labelSx, scrollbarSx } from "../../common/controls";
import { Scrubber, formatClock } from "../movie/PlayerControls";
import { Cover, musicSx } from "./MusicCards";
import { Equalizer } from "./musicUi";

// With room, the bar has everything on it. Without, it has the least, and a
// press on it opens the big view.
export const WIDE = "@container music (min-width: 720px)";

const REPEAT_LABEL = { all: "Repeating the list", one: "Repeating this song", off: "Repeat is off" };

const oneLine = { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" };
const plainButton = { p: 0, border: 0, background: "none", color: "inherit", font: "inherit", textAlign: "left", cursor: "pointer" };
const surface = { bgcolor: "background.paper", backgroundImage: "linear-gradient(rgba(255, 255, 255, 0.05), rgba(255, 255, 255, 0.05))" };

function SmallButton({ label, color, large, active, children, sx, ...button }) {
  return (
    <Tooltip title={label} disableTouchListener>
      <span>
        <IconButton
          aria-label={label}
          {...button}
          sx={{
            width: large ? 44 : 36,
            height: large ? 44 : 36,
            color: active ? color || "primary.main" : large ? "#fff" : "rgba(255,255,255,0.75)",
            "&:hover": { bgcolor: "rgba(255,255,255,0.08)" },
            "&.Mui-disabled": { color: "rgba(255,255,255,0.25)" },
            "& svg": { fontSize: large ? 30 : 20 },
            ...sx,
          }}
        >
          {children}
        </IconButton>
      </span>
    </Tooltip>
  );
}

function PlayButton({ player, size }) {
  const { playing } = player;
  return (
    <Tooltip title={playing ? "Pause" : "Play"} disableTouchListener>
      <span>
        <IconButton
          aria-label={playing ? "Pause" : "Play"}
          onClick={player.toggle}
          disabled={!player.hasSongs}
          sx={{
            width: size,
            height: size,
            mx: 0.5,
            bgcolor: "primary.main",
            color: "#000",
            transition: "transform 120ms ease, background-color 160ms ease",
            "&:hover": { bgcolor: "primary.light", transform: "scale(1.06)" },
            "&:active": { transform: "scale(0.96)" },
            "&.Mui-disabled": { bgcolor: "rgba(255,255,255,0.12)", color: "rgba(255,255,255,0.3)" },
            "& svg": { fontSize: size * 0.62 },
          }}
        >
          {playing ? <PauseRoundedIcon /> : <PlayArrowRoundedIcon />}
        </IconButton>
      </span>
    </Tooltip>
  );
}

// Shuffle, back, play, on, repeat.
function Transport({ player, large }) {
  const { shuffle, repeat, song, hasSongs } = player;
  return (
    <Box sx={{ display: "flex", alignItems: "center", justifyContent: large ? "space-between" : "center", gap: 0.25 }}>
      <SmallButton label={shuffle ? "Shuffle is on" : "Shuffle"} active={shuffle} disabled={!hasSongs} onClick={player.toggleShuffle}>
        <ShuffleRoundedIcon />
      </SmallButton>
      <SmallButton large label="Previous" disabled={!song} onClick={player.previous}>
        <SkipPreviousRoundedIcon />
      </SmallButton>
      <PlayButton player={player} size={large ? 64 : 40} />
      <SmallButton large label="Next" disabled={!song} onClick={player.skip}>
        <SkipNextRoundedIcon />
      </SmallButton>
      <SmallButton label={REPEAT_LABEL[repeat]} active={repeat !== "off"} disabled={!hasSongs} onClick={player.cycleRepeat}>
        {repeat === "one" ? <RepeatOneRoundedIcon /> : <RepeatRoundedIcon />}
      </SmallButton>
    </Box>
  );
}

const timeSx = { flex: "0 0 auto", minWidth: 34, fontSize: "0.6875rem", color: MUTED, fontVariantNumeric: "tabular-nums" };

// The seek bar and its times: the only part that moves as a song plays.
// `under` has the times below the bar and not beside it.
function Clock({ player, under }) {
  const { time, duration, song } = player;
  const now = time.use();
  // Where the thumb is while it is dragged.
  const [drag, setDrag] = useState(null);
  const shown = Math.min(drag ?? now, duration || 0);
  const bar = (
    <Scrubber
      value={shown}
      duration={duration}
      disabled={!song || !(duration > 0)}
      onScrub={setDrag}
      onCommit={(seconds) => {
        setDrag(null);
        player.seek(seconds);
      }}
    />
  );
  if (under) {
    return (
      <Box>
        {bar}
        <Box sx={{ display: "flex", justifyContent: "space-between", mt: -0.25 }}>
          <Box component="span" sx={timeSx}>
            {formatClock(shown)}
          </Box>
          <Box component="span" sx={{ ...timeSx, textAlign: "right" }}>
            {formatClock(duration)}
          </Box>
        </Box>
      </Box>
    );
  }
  return (
    <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
      <Box component="span" sx={{ ...timeSx, textAlign: "right" }}>
        {formatClock(shown)}
      </Box>
      <Box sx={{ flex: "1 1 auto", minWidth: 0 }}>{bar}</Box>
      <Box component="span" sx={timeSx}>
        {formatClock(duration)}
      </Box>
    </Box>
  );
}

// How far the song is, as the filled part of a line.
function Progress({ player }) {
  const now = player.time.use();
  const share = player.duration > 0 ? Math.min(1, now / player.duration) : 0;
  return <Box style={{ width: `${share * 100}%` }} sx={{ height: "100%", bgcolor: "primary.main" }} />;
}

// The same along the top of the small bar.
function Line({ player }) {
  return (
    <Box sx={{ position: "absolute", top: 0, left: 0, right: 0, height: 2, bgcolor: "rgba(255,255,255,0.14)", [WIDE]: { display: "none" } }}>
      <Progress player={player} />
    </Box>
  );
}

function Like({ player, large }) {
  const { liked, song } = player;
  return (
    <SmallButton
      label={liked ? "Take it out of Liked Songs" : "Like this song"}
      active={liked}
      disabled={!song}
      aria-pressed={liked}
      onClick={player.toggleLike}
      sx={large ? { "& svg": { fontSize: 26 } } : null}
    >
      {liked ? <FavoriteRoundedIcon /> : <FavoriteBorderRoundedIcon />}
    </SmallButton>
  );
}

function Volume({ player }) {
  const { volume, casting } = player;
  const Icon = volume === 0 ? VolumeOffRoundedIcon : volume < 0.5 ? VolumeDownRoundedIcon : VolumeUpRoundedIcon;
  return (
    // The volume of a cast device is set on that device.
    <Box sx={{ display: "flex", alignItems: "center", flex: "1 1 auto", minWidth: 0, maxWidth: 150, opacity: casting ? 0.6 : 1 }}>
      <SmallButton label={volume === 0 ? "Unmute" : "Mute"} disabled={casting} onClick={player.toggleMute}>
        <Icon />
      </SmallButton>
      <Slider
        aria-label="Volume"
        value={volume}
        onChange={(_, level) => player.setVolume(level)}
        disabled={casting}
        min={0}
        max={1}
        step={0.01}
        size="small"
        sx={{
          flex: "1 1 auto",
          minWidth: 0,
          mx: 0.75,
          color: "#fff",
          "& .MuiSlider-rail": { opacity: 0.25 },
          "& .MuiSlider-thumb": { width: 12, height: 12, "&:hover, &.Mui-focusVisible, &.Mui-active": { boxShadow: "0 0 0 6px rgba(255,255,255,0.16)" } },
        }}
      />
    </Box>
  );
}

// What plays here goes on, on the TV. A device with no TV has no button.
function TvButton({ player }) {
  const { tv } = player;
  if (tv === "absent") return null;
  return (
    <SmallButton
      label={tv === "unplugged" ? "No TV plugged in" : "Play on the TV"}
      disabled={tv === "unplugged" || !player.hasSongs || player.sendingToTv}
      onClick={player.playOnTv}
    >
      <TvRoundedIcon />
    </SmallButton>
  );
}

// To the TV, and to a cast device.
function Outputs({ player }) {
  const { casting, song } = player;
  return (
    <>
      <TvButton player={player} />
      <SmallButton label={casting ? "Casting" : "Cast to a device"} active={casting} color="success.main" disabled={!song} onClick={player.cast}>
        <CastRoundedIcon />
      </SmallButton>
    </>
  );
}

function NoSong() {
  return (
    <Box sx={{ minWidth: 0 }}>
      <Typography noWrap sx={{ fontSize: "0.875rem", fontWeight: 600 }}>
        Nothing playing
      </Typography>
      <Typography noWrap sx={{ fontSize: "0.75rem", color: MUTED }}>
        Pick something to start
      </Typography>
    </Box>
  );
}

/**
 * PlayerBar is along the bottom of the window for as long as there is music.
 * @param {Object} props
 * @param {Object} props.player - What plays and the calls that change it.
 * @param {boolean} props.queueOpen
 * @param {() => void} props.onQueue - Shows or hides the queue.
 * @param {() => void} props.onExpand - Opens the big view, on a phone.
 * @param {(song: Object) => void} props.onAlbum - To the page of the song's album.
 * @param {(song: Object) => void} props.onArtist
 */
export function PlayerBar({ player, queueOpen, onQueue, onExpand, onAlbum, onArtist }) {
  const { song } = player;
  const link = { ...plainButton, ...oneLine, display: "block", maxWidth: "100%", "&:hover": { textDecoration: "underline" } };
  return (
    <Box
      sx={{
        ...musicSx,
        position: "relative",
        flex: "0 0 auto",
        display: "flex",
        alignItems: "center",
        gap: 1,
        mt: 1,
        p: "8px 6px 8px 8px",
        borderRadius: 2,
        bgcolor: "rgba(255,255,255,0.05)",
        border: "1px solid rgba(255,255,255,0.06)",
        overflow: "hidden",
        "& .wide": { display: "none" },
        [WIDE]: {
          display: "grid",
          gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1.3fr) minmax(0, 1fr)",
          gap: 2,
          p: "10px 12px",
          "& .wide": { display: "flex" },
          "& .narrow": { display: "none" },
        },
      }}
    >
      <Line player={player} />
      <Box sx={{ display: "flex", alignItems: "center", gap: 1.25, minWidth: 0, flex: "1 1 auto" }}>
        <Box sx={{ flex: "0 0 auto", width: 44, [WIDE]: { width: 52 }, "& .mu-art": { borderRadius: "6px" } }}>
          {song ? <Cover cover={song.cover} info={song} small /> : <Cover info={{ title: "♪" }} />}
        </Box>
        {song ? (
          <>
            {/* On a phone the words open the big view. With room, they lead to the album and the artist. */}
            <Box component="button" type="button" className="narrow" aria-label="Show what is playing" onClick={onExpand} sx={{ ...plainButton, minWidth: 0, flex: "1 1 auto" }}>
              <Typography noWrap sx={{ fontSize: "0.875rem", fontWeight: 600, lineHeight: 1.3 }}>
                {song.title}
              </Typography>
              <Typography noWrap sx={{ fontSize: "0.75rem", color: MUTED }}>
                {song.artist}
              </Typography>
            </Box>
            <Box className="wide" sx={{ flexDirection: "column", alignItems: "flex-start", minWidth: 0 }}>
              <Box component="button" type="button" onClick={() => onAlbum(song)} sx={{ ...link, fontSize: "0.875rem", fontWeight: 600, lineHeight: 1.3 }}>
                {song.title}
              </Box>
              <Box component="button" type="button" onClick={() => onArtist(song)} sx={{ ...link, fontSize: "0.75rem", color: MUTED }}>
                {song.artist}
              </Box>
            </Box>
          </>
        ) : (
          <NoSong />
        )}
        <Like player={player} />
      </Box>

      <Box className="wide" sx={{ flexDirection: "column", gap: 0.25, minWidth: 0 }}>
        <Transport player={player} />
        <Clock player={player} />
      </Box>

      <Box className="wide" sx={{ alignItems: "center", justifyContent: "flex-end", minWidth: 0 }}>
        <SmallButton label={queueOpen ? "Hide the queue" : "Show the queue"} active={queueOpen} onClick={onQueue}>
          <QueueMusicRoundedIcon />
        </SmallButton>
        <Outputs player={player} />
        <Volume player={player} />
      </Box>

      <Box className="narrow" sx={{ display: "flex", alignItems: "center", flex: "0 0 auto" }}>
        <TvButton player={player} />
        <PlayButton player={player} size={40} />
        <SmallButton large label="Next" disabled={!song} onClick={player.skip}>
          <SkipNextRoundedIcon />
        </SmallButton>
      </Box>
    </Box>
  );
}

/**
 * NowPlaying is the big view of what plays, over the whole window: the
 * cover, the buttons in reach of a thumb, and the way to the queue.
 */
export function NowPlaying({ player, onClose, onQueue, onAlbum, onArtist }) {
  const { song, source } = player;
  const art = coverUrl(song?.cover);
  if (!song) return null;
  return (
    <Box sx={{ ...musicSx, ...surface, position: "absolute", inset: 0, zIndex: 3, overflow: "hidden", display: "flex", flexDirection: "column" }}>
      {art ? (
        <Box
          style={{ backgroundImage: `url("${art}")` }}
          sx={{ position: "absolute", inset: -60, backgroundSize: "cover", backgroundPosition: "center", filter: "blur(48px) saturate(1.5)", opacity: 0.45 }}
        />
      ) : null}
      <Box sx={{ position: "relative", flex: "1 1 auto", minHeight: 0, overflowY: "auto", display: "flex", flexDirection: "column", gap: 2, p: 2, ...scrollbarSx }}>
        <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
          <SmallButton large label="Close" onClick={onClose}>
            <KeyboardArrowDownRoundedIcon />
          </SmallButton>
          <Box sx={{ flex: "1 1 auto", minWidth: 0, textAlign: "center" }}>
            {source?.label ? (
              <>
                <Typography sx={{ ...labelSx, fontSize: "0.625rem" }}>Playing from</Typography>
                <Typography noWrap sx={{ fontSize: "0.8125rem", fontWeight: 600 }}>
                  {source.label}
                </Typography>
              </>
            ) : null}
          </Box>
          <SmallButton large label="Show the queue" onClick={onQueue} sx={{ "& svg": { fontSize: 24 } }}>
            <QueueMusicRoundedIcon />
          </SmallButton>
        </Box>

        <Box sx={{ flex: "1 1 auto", minHeight: 120, display: "flex", alignItems: "center", justifyContent: "center" }}>
          <Box sx={{ width: "min(100%, 340px, 46cqh)", "& .mu-art": { borderRadius: "10px", boxShadow: "0 16px 48px rgba(0, 0, 0, 0.55)" } }}>
            <Cover cover={song.cover} info={song} />
          </Box>
        </Box>

        <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
          <Box sx={{ flex: "1 1 auto", minWidth: 0 }}>
            <Box component="button" type="button" onClick={() => onAlbum(song)} sx={{ ...plainButton, ...oneLine, display: "block", maxWidth: "100%", fontSize: "1.25rem", fontWeight: 700, lineHeight: 1.3 }}>
              {song.title}
            </Box>
            <Box component="button" type="button" onClick={() => onArtist(song)} sx={{ ...plainButton, ...oneLine, display: "block", maxWidth: "100%", fontSize: "0.9375rem", color: "rgba(255,255,255,0.75)" }}>
              {song.artist}
            </Box>
          </Box>
          <Like player={player} large />
        </Box>

        <Clock player={player} under />
        <Transport player={player} large />
        <Box sx={{ display: "flex", alignItems: "center", gap: 0.5 }}>
          <Volume player={player} />
          <Box sx={{ flex: "1 1 auto" }} />
          {player.detail ? (
            <Typography noWrap sx={{ fontSize: "0.6875rem", color: MUTED, fontVariantNumeric: "tabular-nums", mr: 0.5 }}>
              {player.detail}
            </Typography>
          ) : null}
          <Outputs player={player} />
        </Box>
      </Box>
    </Box>
  );
}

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
 * asked for, then the rest of the list. With room it stands beside the
 * library, and on a phone over it.
 */
export function Queue({ player, queue, onClose }) {
  const { song, source } = player;
  return (
    <Box
      sx={{
        ...musicSx,
        ...surface,
        position: "absolute",
        inset: 0,
        zIndex: 2,
        display: "flex",
        flexDirection: "column",
        minHeight: 0,
        [WIDE]: { position: "static", flex: "0 0 300px", backgroundImage: "none", bgcolor: "transparent", borderLeft: "1px solid rgba(255,255,255,0.08)", pl: 1.5, ml: 0.5 },
      }}
    >
      <Box sx={{ display: "flex", alignItems: "center", flex: "0 0 auto", pl: 1 }}>
        <Typography sx={{ flex: "1 1 auto", fontSize: "1rem", fontWeight: 700 }}>Queue</Typography>
        <SmallButton label="Hide the queue" onClick={onClose}>
          <CloseRoundedIcon />
        </SmallButton>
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
      </Box>
    </Box>
  );
}

/**
 * MusicDock is the player while no Music window is in view: docked at the
 * bottom of the dashboard, as the TV's remote is, with what a song needs
 * most. Pressing the song opens the window, and the cross stops the music.
 * @param {Object} props
 * @param {Object} props.player
 * @param {boolean} props.phone - Edge to edge along the bottom, on the tabs.
 * @param {() => void} props.onOpen - Opens the Music window.
 */
export function MusicDock({ player, phone, onOpen }) {
  const { song } = player;
  return (
    <Box
      sx={{
        ...musicSx,
        position: "relative",
        overflow: "hidden",
        pointerEvents: "auto",
        display: "flex",
        alignItems: "center",
        gap: 1,
        p: "8px 6px 8px 10px",
        bgcolor: "rgba(28, 30, 32, 0.97)",
        ...(phone
          ? { borderRadius: "16px 16px 0 0", borderTop: "1px solid rgba(255,255,255,0.1)", boxShadow: "0 -6px 30px rgba(0,0,0,0.5)" }
          : { maxWidth: 620, mx: "auto", borderRadius: 3, border: "1px solid rgba(255,255,255,0.1)", boxShadow: "0 8px 40px rgba(0,0,0,0.6)" }),
      }}
    >
      <Box sx={{ position: "absolute", top: 0, left: 0, right: 0, height: 3, bgcolor: "rgba(255,255,255,0.12)" }}>
        <Progress player={player} />
      </Box>
      <Box
        component="button"
        type="button"
        aria-label="Open Music"
        onClick={onOpen}
        sx={{ ...plainButton, display: "flex", alignItems: "center", gap: 1.25, minWidth: 0, flex: "1 1 auto", borderRadius: 1, "&:focus-visible": { outline: "2px solid", outlineColor: "primary.main", outlineOffset: 2 } }}
      >
        <Box sx={{ flex: "0 0 auto", width: 44, "& .mu-art": { borderRadius: "6px" } }}>
          <Cover cover={song.cover} info={song} small />
        </Box>
        <Box sx={{ minWidth: 0 }}>
          <Typography noWrap sx={{ fontSize: "0.875rem", fontWeight: 600, lineHeight: 1.3 }}>
            {song.title}
          </Typography>
          <Typography noWrap sx={{ fontSize: "0.75rem", color: MUTED }}>
            {song.artist}
          </Typography>
        </Box>
      </Box>
      <Box sx={{ display: "flex", alignItems: "center", flex: "0 0 auto" }}>
        {phone ? null : <Like player={player} />}
        <TvButton player={player} />
        <SmallButton large label="Previous" onClick={player.previous}>
          <SkipPreviousRoundedIcon />
        </SmallButton>
        <PlayButton player={player} size={40} />
        <SmallButton large label="Next" onClick={player.skip}>
          <SkipNextRoundedIcon />
        </SmallButton>
        <SmallButton label="Stop the music" onClick={player.stop}>
          <CloseRoundedIcon />
        </SmallButton>
      </Box>
    </Box>
  );
}
