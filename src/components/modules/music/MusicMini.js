// The music's player: the song that plays and all of its controls, in the
// player's card. It floats over the windows on a computer, and is the page of
// the Player tab on a phone. Its panels have the lyrics and the queue.

import React, { useRef, useState } from "react";
import { Box } from "@mui/material";
import CastRoundedIcon from "@mui/icons-material/CastRounded";
import FavoriteBorderRoundedIcon from "@mui/icons-material/FavoriteBorderRounded";
import FavoriteRoundedIcon from "@mui/icons-material/FavoriteRounded";
import IosShareRoundedIcon from "@mui/icons-material/IosShareRounded";
import LyricsRoundedIcon from "@mui/icons-material/LyricsRounded";
import MusicNoteRoundedIcon from "@mui/icons-material/MusicNoteRounded";
import PlaylistAddRoundedIcon from "@mui/icons-material/PlaylistAddRounded";
import QueueMusicRoundedIcon from "@mui/icons-material/QueueMusicRounded";
import RepeatOneRoundedIcon from "@mui/icons-material/RepeatOneRounded";
import RepeatRoundedIcon from "@mui/icons-material/RepeatRounded";
import ShuffleRoundedIcon from "@mui/icons-material/ShuffleRounded";
import SkipNextRoundedIcon from "@mui/icons-material/SkipNextRounded";
import StopRoundedIcon from "@mui/icons-material/StopRounded";
import TvRoundedIcon from "@mui/icons-material/TvRounded";
import { useIsAdmin } from "../../../utils/access";
import { coverUrl } from "../../../utils/musicLibrary";
import { notify } from "../../../utils/notify";
import { usePhone } from "../../../utils/phone";
import { canSetVolume, setVolume, soundLevel } from "../../../utils/sound";
import NothingOn from "../../player/NothingOn";
import PlayerCard from "../../player/PlayerCard";
import MiniPlayer, { PlayerDock } from "../../player/MiniPlayer";
import { PlayButton, PlayerButton } from "../../player/PlayerControls";
import { useDocked } from "../../player/useDocked";
import { usePlayerKeys } from "../../player/usePlayerKeys";
import { shareSong } from "../../share/ShareButton";
import Lyrics from "./Lyrics";
import { Cover, musicSx } from "./MusicCards";
import { PlaylistDialog } from "./MusicMenus";
import { requestModuleClose, requestModuleOpen } from "../moduleFocus";
import { musicPlayerApp, useMusic } from "./MusicSession";
import Queue from "./Queue";
import SimilarInQueue from "./SimilarInQueue";
import { Like, Outputs, REPEAT_LABEL, SongLine, SongTimeline, SongTransport, Volume } from "./SongControls";
import { openMusicPage } from "./musicPageRequest";

const SKIP_SECONDS = 10;
const VOLUME_STEP = 0.05;

/**
 * MusicMini is the music's player card on a computer, while a song is on or
 * the player app is open with nothing on. The app put away puts it away too.
 * On a phone the app draws the card itself, as its page.
 */
export default function MusicMini() {
  const { player } = useMusic();
  const app = musicPlayerApp.use();
  const phone = usePhone();
  const playing = Boolean(player.on && player.song);
  // While it shows, the TV's remote leaves the controls to it.
  useDocked("music", !phone && playing && app !== "hidden");
  // On a phone the Player tab is the card. While another app is in view,
  // the song has a row over the tabs.
  if (phone) return playing && app !== "shown" ? <MusicRow player={player} /> : null;
  if (app === "hidden" || (!playing && app !== "shown")) return null;
  return <MusicCard player={player} />;
}

// MusicRow is the song over a phone's tabs: what it is, play and the next
// one. A press on it opens the player.
function MusicRow({ player }) {
  const { song } = player;
  return (
    <PlayerDock label="Music player">
      <MiniPlayer
        line={<SongLine player={player} />}
        art={
          <Box sx={{ ...musicSx, flex: "0 0 auto", width: 44, "& .mu-art": { ...musicSx["& .mu-art"], borderRadius: "6px" } }}>
            <Cover cover={song.cover} info={song} small />
          </Box>
        }
        title={song.title}
        subtitle={song.artist}
        openLabel="Open the player"
        onOpen={() => requestModuleOpen({ type: "musicPlayer" })}
      >
        <PlayButton playing={player.playing} onClick={player.toggle} />
        <PlayerButton label="Next" size={38} onClick={player.skip}>
          <SkipNextRoundedIcon />
        </PlayerButton>
      </MiniPlayer>
    </PlayerDock>
  );
}

/**
 * MusicCard is the card of the music.
 * @param {Object} props
 * @param {Object} props.player - From useMusic.
 * @param {boolean} [props.page] - The Player tab's page on a phone.
 * @param {boolean} [props.hidden]
 */
export function MusicCard({ player, page, hidden }) {
  const { library, queue } = useMusic();
  const isAdmin = useIsAdmin();
  // The songs a playlist is made of.
  const [saving, setSaving] = useState(null);
  const cardRef = useRef(null);
  const { song, shuffle, repeat, liked, tv, casting, hasSongs } = player;

  usePlayerKeys(cardRef, () => {
    const louder = (by) => () => setVolume(soundLevel.get().volume + by);
    return {
      toggle: player.toggle,
      next: player.skip,
      previous: player.previous,
      back: () => player.seek(Math.max(0, player.time.get() - SKIP_SECONDS)),
      forward: () => player.seek(player.time.get() + SKIP_SECONDS),
      mute: player.toggleMute,
      ...(canSetVolume() ? { louder: louder(VOLUME_STEP), quieter: louder(-VOLUME_STEP) } : null),
    };
  });

  // The names lead to the pages in the library.
  const openArtist = () => {
    const artist = library.byArtist.get(String(song.by).toLowerCase());
    if (artist) openMusicPage(artist);
  };
  const openAlbum = () => {
    const album = library.byAlbum.get(song.albumKey);
    if (album) openMusicPage(album);
    else openArtist();
  };
  // Stopping ends the player app too, as there is nothing left in it.
  const stop = () => {
    player.stop();
    requestModuleClose({ type: "musicPlayer" });
  };
  const saveQueue = () => setSaving([song, ...queue.next.map((entry) => entry.song), ...queue.upcoming.map((entry) => entry.song)]);

  const art = song ? (
    <Box sx={{ ...musicSx, flex: "0 0 auto", width: 44, "& .mu-art": { ...musicSx["& .mu-art"], borderRadius: "6px" } }}>
      <Cover cover={song.cover} info={song} small />
    </Box>
  ) : (
    <Box sx={{ width: 44, height: 44, borderRadius: "6px", display: "flex", alignItems: "center", justifyContent: "center", bgcolor: "rgba(255, 255, 255, 0.08)", color: "primary.main" }}>
      <MusicNoteRoundedIcon />
    </Box>
  );
  const picture = song ? (
    <>
      {coverUrl(song.cover) ? (
        <Box
          style={{ backgroundImage: `url("${coverUrl(song.cover)}")` }}
          sx={{ position: "absolute", inset: -40, backgroundSize: "cover", backgroundPosition: "center", filter: "blur(36px) saturate(1.4)", opacity: 0.5 }}
        />
      ) : null}
      <Box sx={{ position: "absolute", inset: 0, p: 2, containerType: "size", display: "flex", alignItems: "center", justifyContent: "center" }}>
        <Box sx={{ ...musicSx, width: "min(100cqw, 100cqh)", "& .mu-art": { ...musicSx["& .mu-art"], borderRadius: "10px", boxShadow: "0 12px 36px rgba(0, 0, 0, 0.5)" } }}>
          <Cover cover={song.cover} info={song} />
        </Box>
      </Box>
    </>
  ) : (
    <NothingOn />
  );

  const actions = [
    song && { label: liked ? "Take it out of Liked Songs" : "Like this song", icon: liked ? FavoriteRoundedIcon : FavoriteBorderRoundedIcon, active: liked, onClick: player.toggleLike },
    song && isAdmin && { label: "Share a link", icon: IosShareRoundedIcon, onClick: () => shareSong(song) },
    tv !== "absent" && { label: tv === "unplugged" ? "No TV plugged in" : "Play on the TV", icon: TvRoundedIcon, disabled: tv === "unplugged" || !hasSongs || player.sendingToTv, onClick: player.playOnTv },
    { label: casting ? "Casting" : "Cast to a device", icon: CastRoundedIcon, active: casting, disabled: !song, onClick: player.cast },
    { label: shuffle ? "Shuffle is on" : "Shuffle", icon: ShuffleRoundedIcon, active: shuffle, disabled: !hasSongs, onClick: player.toggleShuffle },
    { label: REPEAT_LABEL[repeat], icon: repeat === "one" ? RepeatOneRoundedIcon : RepeatRoundedIcon, active: repeat !== "off", disabled: !hasSongs, onClick: player.cycleRepeat },
    song && { label: "Make a playlist of the queue", icon: PlaylistAddRoundedIcon, onClick: saveQueue },
    { label: "Stop the music", icon: StopRoundedIcon, onClick: stop },
  ];

  return (
    <>
      <PlayerCard
        kind="music"
        label="Music player"
        page={page}
        hidden={hidden}
        cardRef={cardRef}
        empty={!song}
        onClose={stop}
        card={song ? { title: song.title, subtitle: song.artist, art: coverUrl(song.cover), progress: () => (player.duration > 0 ? player.time.get() / player.duration : 0) } : undefined}
        title={song ? song.title : "Nothing playing"}
        subtitle={song ? song.artist : "Put something on, and it's right here."}
        titleLabel="Open the album"
        onTitle={song ? openAlbum : undefined}
        art={art}
        picture={picture}
        stop={
          <PlayerButton label="Stop the music" size={32} onClick={stop}>
            <StopRoundedIcon />
          </PlayerButton>
        }
        timeline={<SongTimeline player={player} />}
        transport={<SongTransport player={player} />}
        left={
          <>
            <Like player={player} />
            <Outputs player={player} />
          </>
        }
        right={<Volume player={player} />}
        actions={actions}
        panel={
          song
            ? [
                {
                  label: "Lyrics",
                  icon: LyricsRoundedIcon,
                  render: ({ close }) => <Lyrics song={song} player={player} onClose={close} />,
                },
                {
                  label: "Queue",
                  icon: QueueMusicRoundedIcon,
                  render: ({ close }) => (
                    <Queue player={player} queue={queue} onClose={close} onSave={saveQueue}>
                      <SimilarInQueue song={song} library={library} onOpen={openMusicPage} />
                    </Queue>
                  ),
                },
              ]
            : undefined
        }
      />
      {saving ? <PlaylistDialog songs={saving} onClose={() => setSaving(null)} onDone={(made) => notify(`${made.name} is ready.`)} /> : null}
    </>
  );
}
