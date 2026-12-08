// What is playing, and the buttons for it: the bar along the bottom of the
// music window, the big view of the same for a phone, and the queue.

import React, { useState } from "react";
import { Box, IconButton, Typography } from "@mui/material";
import CastRoundedIcon from "@mui/icons-material/CastRounded";
import CloseRoundedIcon from "@mui/icons-material/CloseRounded";
import FavoriteBorderRoundedIcon from "@mui/icons-material/FavoriteBorderRounded";
import FavoriteRoundedIcon from "@mui/icons-material/FavoriteRounded";
import KeyboardArrowDownRoundedIcon from "@mui/icons-material/KeyboardArrowDownRounded";
import PlaylistAddRoundedIcon from "@mui/icons-material/PlaylistAddRounded";
import QueueMusicRoundedIcon from "@mui/icons-material/QueueMusicRounded";
import RepeatOneRoundedIcon from "@mui/icons-material/RepeatOneRounded";
import RepeatRoundedIcon from "@mui/icons-material/RepeatRounded";
import ShuffleRoundedIcon from "@mui/icons-material/ShuffleRounded";
import SkipNextRoundedIcon from "@mui/icons-material/SkipNextRounded";
import StopRoundedIcon from "@mui/icons-material/StopRounded";
import TvRoundedIcon from "@mui/icons-material/TvRounded";
import { MUTED } from "../../../theme/colors";
import { coverUrl } from "../../../utils/musicLibrary";
import { soundLevel } from "../../../utils/sound";
import { labelSx, scrollbarSx } from "../../common/controls";
import FloatingPlayer from "../../player/FloatingPlayer";
import MiniPlayer, { PlayedLine, PlayerDock } from "../../player/MiniPlayer";
import { PlayButton, PlayerButton, Timeline, Transport, VolumeControl } from "../../player/PlayerControls";
import PlayerPanel from "../../player/PlayerPanel";
import { Cover, musicSx } from "./MusicCards";
import { Equalizer } from "./musicUi";

// With room, the bar has everything on it. Without, it has the least, and a
// press on it opens the big view.
export const WIDE = "@container music (min-width: 720px)";

const REPEAT_LABEL = { off: "Repeat", all: "Repeating the list", one: "Repeating this song" };

const oneLine = { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" };
const plainButton = { p: 0, border: 0, background: "none", color: "inherit", font: "inherit", textAlign: "left", cursor: "pointer" };
const surface = { bgcolor: "background.paper", backgroundImage: "linear-gradient(rgba(255, 255, 255, 0.05), rgba(255, 255, 255, 0.05))" };

// Back, play and on, with shuffle and repeat at the ends.
function SongTransport({ player, large }) {
  const { shuffle, repeat, song, hasSongs } = player;
  return (
    <Transport
      large={large}
      playing={player.playing}
      disabled={!hasSongs}
      onToggle={player.toggle}
      onPrevious={song ? player.previous : null}
      onNext={song ? player.skip : null}
      before={
        <PlayerButton className="pc-end" label={shuffle ? "Shuffle is on" : "Shuffle"} active={shuffle} disabled={!hasSongs} onClick={player.toggleShuffle}>
          <ShuffleRoundedIcon />
        </PlayerButton>
      }
      after={
        <PlayerButton className="pc-end" label={REPEAT_LABEL[repeat]} active={repeat !== "off"} disabled={!hasSongs} onClick={player.cycleRepeat}>
          {repeat === "one" ? <RepeatOneRoundedIcon /> : <RepeatRoundedIcon />}
        </PlayerButton>
      }
    />
  );
}

// The seek bar and its times: the only part that moves as a song plays.
function SongTimeline({ player, under }) {
  const { time, duration, song } = player;
  const now = time.use();
  // Where the thumb is while it is dragged.
  const [drag, setDrag] = useState(null);
  return (
    <Timeline
      under={under}
      value={Math.min(drag ?? now, duration || 0)}
      duration={duration}
      disabled={!song || !(duration > 0)}
      onScrub={setDrag}
      onCommit={(seconds) => {
        setDrag(null);
        player.seek(seconds);
      }}
    />
  );
}

// How far the song is, along the top of a small player.
function Line({ player }) {
  const now = player.time.use();
  return <PlayedLine share={player.duration > 0 ? now / player.duration : 0} />;
}

function Like({ player, size }) {
  const { liked, song } = player;
  return (
    <PlayerButton size={size} label={liked ? "Take it out of Liked Songs" : "Like this song"} active={liked} disabled={!song} aria-pressed={liked} onClick={player.toggleLike}>
      {liked ? <FavoriteRoundedIcon /> : <FavoriteBorderRoundedIcon />}
    </PlayerButton>
  );
}

function Volume({ player }) {
  // The volume of a cast device is set on that device.
  return <VolumeControl {...soundLevel.use()} disabled={player.casting} onVolume={player.setVolume} onToggleMute={player.toggleMute} />;
}

// What plays here goes on, on the TV. A device with no TV has no button.
function TvButton({ player }) {
  const { tv } = player;
  if (tv === "absent") return null;
  return (
    <PlayerButton
      label={tv === "unplugged" ? "No TV plugged in" : "Play on the TV"}
      disabled={tv === "unplugged" || !player.hasSongs || player.sendingToTv}
      onClick={player.playOnTv}
    >
      <TvRoundedIcon />
    </PlayerButton>
  );
}

// To the TV, and to a cast device.
function Outputs({ player }) {
  const { casting, song } = player;
  return (
    <>
      <TvButton player={player} />
      <PlayerButton label={casting ? "Casting" : "Cast to a device"} active={casting} color="success.main" disabled={!song} onClick={player.cast}>
        <CastRoundedIcon />
      </PlayerButton>
    </>
  );
}

function StopButton({ player }) {
  return (
    <PlayerButton label="Stop the music" disabled={!player.on} onClick={player.stop}>
      <StopRoundedIcon />
    </PlayerButton>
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
      data-player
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
        "@container music (max-width: 960px)": { "& .pc-volume-slider": { display: "none" } },
      }}
    >
      <Box className="narrow">
        <Line player={player} />
      </Box>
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
        <SongTransport player={player} />
        <SongTimeline player={player} />
      </Box>

      <Box className="wide" sx={{ alignItems: "center", justifyContent: "flex-end", minWidth: 0 }}>
        <PlayerButton label={queueOpen ? "Hide the queue" : "Show the queue"} active={queueOpen} onClick={onQueue}>
          <QueueMusicRoundedIcon />
        </PlayerButton>
        <Volume player={player} />
        <Outputs player={player} />
        <StopButton player={player} />
      </Box>

      <Box className="narrow" sx={{ display: "flex", alignItems: "center", flex: "0 0 auto" }}>
        <PlayButton playing={player.playing} disabled={!player.hasSongs} onClick={player.toggle} />
        <PlayerButton label="Next" size={38} disabled={!song} onClick={player.skip}>
          <SkipNextRoundedIcon />
        </PlayerButton>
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
          <PlayerButton label="Close" size={44} onClick={onClose}>
            <KeyboardArrowDownRoundedIcon />
          </PlayerButton>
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
          <PlayerButton label="Show the queue" size={44} onClick={onQueue}>
            <QueueMusicRoundedIcon />
          </PlayerButton>
        </Box>

        <Box sx={{ flex: "1 1 auto", minHeight: 120, display: "flex", alignItems: "center", justifyContent: "center" }}>
          <Box sx={{ width: "min(100%, 340px, 46cqh)", "& .mu-art": { borderRadius: "10px", boxShadow: "0 16px 48px rgba(0, 0, 0, 0.55)" } }}>
            <Cover cover={song.cover} info={song} />
          </Box>
        </Box>

        <PlayerPanel
          title={song.title}
          onTitle={() => onAlbum(song)}
          subtitle={song.artist}
          onSubtitle={() => onArtist(song)}
          aside={<Like player={player} size={44} />}
          timeline={<SongTimeline player={player} under />}
          transport={<SongTransport player={player} large />}
          tools={
            <>
              <Volume player={player} />
              {player.detail ? (
                <Typography noWrap sx={{ fontSize: "0.6875rem", color: MUTED, fontVariantNumeric: "tabular-nums", minWidth: 0 }}>
                  {player.detail}
                </Typography>
              ) : null}
              <Box sx={{ display: "flex", flex: "0 0 auto" }}>
                <Outputs player={player} />
                <StopButton player={player} />
              </Box>
            </>
          }
        />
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
 * asked for, then the rest of the list, and what goes on when that is
 * through. With room it stands beside the library, and on a phone over it.
 * @param {Object} props
 * @param {() => void} props.onSave - Makes a playlist of it.
 * @param {React.ReactNode} [props.children] - Below it.
 */
export function Queue({ player, queue, onClose, onSave, children }) {
  const { song, source } = player;
  const after = queue.after();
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

/**
 * MusicMini is the player while no Music window is in view. On a phone it is
 * docked at the bottom, with what a song needs most. On a computer it floats
 * over the windows. Pressing the song opens the Music window.
 * @param {Object} props
 * @param {Object} props.player
 * @param {boolean} props.phone
 * @param {() => void} props.onOpen - Opens the Music window.
 */
export function MusicMini({ player, phone, onOpen }) {
  const { song } = player;
  const about = { title: song.title, subtitle: song.artist, openLabel: "Open Music", onOpen };
  const art = (
    <Box sx={{ ...musicSx, flex: "0 0 auto", width: 44, "& .mu-art": { ...musicSx["& .mu-art"], borderRadius: "6px" } }}>
      <Cover cover={song.cover} info={song} small />
    </Box>
  );
  if (phone) {
    return (
      <PlayerDock label="Music player">
        <MiniPlayer look="phone" line={<Line player={player} />} art={art} {...about}>
          <PlayButton playing={player.playing} onClick={player.toggle} />
          <PlayerButton label="Next" size={38} onClick={player.skip}>
            <SkipNextRoundedIcon />
          </PlayerButton>
          <StopButton player={player} />
        </MiniPlayer>
      </PlayerDock>
    );
  }
  return (
    <FloatingPlayer
      kind="music"
      label="Music player"
      {...about}
      card={{ title: song.title, subtitle: song.artist, art: coverUrl(song.cover), progress: () => (player.duration > 0 ? player.time.get() / player.duration : 0) }}
      art={art}
      picture={
        <Box sx={{ ...musicSx, height: "100%", "& .mu-art": { ...musicSx["& .mu-art"], width: "100%", height: "100%", aspectRatio: "auto", borderRadius: 0 } }}>
          <Cover cover={song.cover} info={song} />
        </Box>
      }
      stop={<StopButton player={player} />}
      timeline={<SongTimeline player={player} />}
      transport={<SongTransport player={player} />}
      left={
        <>
          <Like player={player} />
          <TvButton player={player} />
        </>
      }
      right={<Volume player={player} />}
    />
  );
}
