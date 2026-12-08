import React from "react";
import { Box, useMediaQuery } from "@mui/material";
import { useTheme } from "@mui/material/styles";
import SkipNextRoundedIcon from "@mui/icons-material/SkipNextRounded";
import { coverUrl } from "../../../utils/musicLibrary";
import FloatingPlayer from "../../player/FloatingPlayer";
import MiniPlayer, { PlayerDock } from "../../player/MiniPlayer";
import { PlayButton, PlayerButton } from "../../player/PlayerControls";
import { useDocked } from "../../player/useDocked";
import { requestModuleOpen } from "../moduleFocus";
import { Cover, musicSx } from "./MusicCards";
import { useMusic } from "./MusicSession";
import { Like, SongLine, SongTimeline, SongTransport, StopButton, TvButton, Volume } from "./SongControls";

/**
 * MusicMini is the player while a song is on and the music player is not in
 * view. On a phone it is docked above the tabs, with what a song needs most. On
 * a computer it floats over the windows. Pressing the cover or the name opens
 * the big one.
 */
export default function MusicMini() {
  const { player, unattended } = useMusic();
  const phone = useMediaQuery(useTheme().breakpoints.down("sm"));
  if (!useDocked("music", Boolean(player.on && player.song && unattended))) return null;
  return <Small player={player} phone={phone} />;
}

function Small({ player, phone }) {
  const { song } = player;
  const about = { title: song.title, subtitle: song.artist, openLabel: "Open the music player", onOpen: () => requestModuleOpen({ type: "musicPlayer" }) };
  const art = (
    <Box sx={{ ...musicSx, flex: "0 0 auto", width: 44, "& .mu-art": { ...musicSx["& .mu-art"], borderRadius: "6px" } }}>
      <Cover cover={song.cover} info={song} small />
    </Box>
  );
  if (phone) {
    return (
      <PlayerDock label="Music player">
        <MiniPlayer line={<SongLine player={player} />} art={art} {...about}>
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
