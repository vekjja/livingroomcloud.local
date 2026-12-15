// The controls of the music as pieces, for its player card.

import React, { useState } from "react";
import CastRoundedIcon from "@mui/icons-material/CastRounded";
import FavoriteBorderRoundedIcon from "@mui/icons-material/FavoriteBorderRounded";
import FavoriteRoundedIcon from "@mui/icons-material/FavoriteRounded";
import RepeatOneRoundedIcon from "@mui/icons-material/RepeatOneRounded";
import RepeatRoundedIcon from "@mui/icons-material/RepeatRounded";
import ShuffleRoundedIcon from "@mui/icons-material/ShuffleRounded";
import StopRoundedIcon from "@mui/icons-material/StopRounded";
import TvRoundedIcon from "@mui/icons-material/TvRounded";
import { soundLevel } from "../../../utils/sound";
import { PlayedLine } from "../../player/MiniPlayer";
import { PlayerButton, Timeline, Transport, VolumeControl } from "../../player/PlayerControls";

export const REPEAT_LABEL = { off: "Repeat", all: "Repeating the list", one: "Repeating this song" };

// Back, play and on, with shuffle and repeat at the ends.
export function SongTransport({ player, large }) {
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
export function SongTimeline({ player, under }) {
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

// How far the song is, along the top of the row over a phone's tabs.
export function SongLine({ player }) {
  const now = player.time.use();
  return <PlayedLine share={player.duration > 0 ? now / player.duration : 0} />;
}

export function Like({ player, size, className }) {
  const { liked, song } = player;
  return (
    <PlayerButton className={className} size={size} label={liked ? "Take it out of Liked Songs" : "Like this song"} active={liked} disabled={!song} aria-pressed={liked} onClick={player.toggleLike}>
      {liked ? <FavoriteRoundedIcon /> : <FavoriteBorderRoundedIcon />}
    </PlayerButton>
  );
}

export function Volume({ player }) {
  // The volume of a cast device is set on that device.
  return <VolumeControl {...soundLevel.use()} disabled={player.casting} onVolume={player.setVolume} onToggleMute={player.toggleMute} />;
}

// What plays here goes on, on the TV. A device with no TV has no button.
export function TvButton({ player, className }) {
  const { tv } = player;
  if (tv === "absent") return null;
  return (
    <PlayerButton
      className={className}
      label={tv === "unplugged" ? "No TV plugged in" : "Play on the TV"}
      disabled={tv === "unplugged" || !player.hasSongs || player.sendingToTv}
      onClick={player.playOnTv}
    >
      <TvRoundedIcon />
    </PlayerButton>
  );
}

// To the TV, and to a cast device.
export function Outputs({ player }) {
  const { casting, song } = player;
  return (
    <>
      <TvButton player={player} className="pc-tv" />
      <PlayerButton className="pc-mode" label={casting ? "Casting" : "Cast to a device"} active={casting} color="success.main" disabled={!song} onClick={player.cast}>
        <CastRoundedIcon />
      </PlayerButton>
    </>
  );
}

export function StopButton({ player, size }) {
  return (
    <PlayerButton label="Stop the music" size={size} disabled={!player.on} onClick={player.stop}>
      <StopRoundedIcon />
    </PlayerButton>
  );
}
