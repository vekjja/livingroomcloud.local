// The music's player: the song that plays and all of its controls, in the
// player's card. It floats over the windows on a computer, and is the page of
// the Player tab on a phone, where a row over the tabs has the song while
// another app is in view. Its panels have the lyrics and the queue.
//
// While the TV plays the music, the same card and row are the TV's remote:
// the buttons steer the TV, the lyrics follow it, and the button that sent
// the music there brings it back.

import React, { useEffect, useRef, useState } from "react";
import { Box } from "@mui/material";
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
import { useIsAdmin } from "../../../utils/access";
import { coverUrl } from "../../../utils/musicLibrary";
import { notify } from "../../../utils/notify";
import { usePhone } from "../../../utils/phone";
import { canSetVolume, setVolume, soundLevel, useSoundOwner } from "../../../utils/sound";
import { castId, castName, whereOn } from "../../../utils/cast";
import { remoteOut, tvPlace, useTvHost, useTvStatus } from "../../../utils/tv";
import CastMenu, { castButton } from "../../cast/CastMenu";
import NothingOn from "../../player/NothingOn";
import PlayerCard from "../../player/PlayerCard";
import MiniPlayer, { PlayerDock } from "../../player/MiniPlayer";
import { PlayButton, PlayerButton, TvSwitch, tvSwitch } from "../../player/PlayerControls";
import { useDocked } from "../../player/useDocked";
import { usePlayerKeys } from "../../player/usePlayerKeys";
import { shareSong } from "../../share/ShareButton";
import { tellPosition } from "../../../utils/shares";
import { useEvent } from "../../../utils/useEvent";
import TvRow, { OnTv } from "../../tv/TvRow";
import TvScreen from "../../tv/TvScreen";
import { useTvMedia } from "../../tv/tvMedia";
import { useTvClock } from "../../tv/useTvControls";
import { useTvPlayer } from "../../tv/useTvPlayer";
import Lyrics from "./Lyrics";
import { Cover, musicSx } from "./MusicCards";
import { PlaylistDialog } from "./MusicMenus";
import { requestModuleClose, requestModuleOpen } from "../moduleFocus";
import { musicPlayerApp, useMusic } from "./MusicSession";
import Queue from "./Queue";
import SimilarInQueue from "./SimilarInQueue";
import { Like, REPEAT_LABEL, SongLine, SongTimeline, SongTransport, Volume } from "./SongControls";
import { openMusicPage } from "./musicPageRequest";

const SKIP_SECONDS = 10;
const VOLUME_STEP = 0.05;

// What the TV's pieces are made of before the TV has answered.
const NO_TV = {};

const openPlayer = () => requestModuleOpen({ type: "musicPlayer" });

// Whether the TV plays anything.
const tvBusy = (tv) => Boolean(tv?.available && tv.kind);

/**
 * MusicMini is the music's player card on a computer, while a song is on,
 * here or on the TV, or the player app is open with nothing on. The app put
 * away puts it away too. On a phone the app draws the card itself, as its
 * page, and this is the row over the tabs.
 *
 * One card shows at a time. What plays in this browser comes before what the
 * TV plays, and a card with nothing on makes way for the TV's remote.
 */
export default function MusicMini() {
  const { player } = useMusic();
  const app = musicPlayerApp.use();
  const phone = usePhone();
  const owner = useSoundOwner();
  const tvPlays = useTvStatus(tvBusy);
  const playing = Boolean(player.on && player.song);
  const onTv = player.tv === "music" && !owner;
  // While it shows, the TV's remote leaves the controls to it.
  useDocked("music", !phone && playing && app !== "hidden");
  // On a phone the Player tab is the card. While another app is in view,
  // the song has a row over the tabs. A video that plays here has its own.
  if (phone) return (playing || onTv) && app !== "shown" ? <MusicRow player={player} /> : null;
  if (app === "hidden") return null;
  if (!playing && !onTv && (app !== "shown" || tvPlays)) return null;
  return <MusicCard player={player} />;
}

// useSong is the song that plays, here or on the TV, and what leads from it.
// While the TV plays, `tv` is what it reports and `shown` what to call it,
// also for a song the library does not list.
function useSong(player) {
  const { library, liked, toggleLike } = useMusic();
  const status = useTvStatus();
  const tv = player.tv === "music" && !(player.on && player.song) && status?.available ? status : null;
  const shown = useTvMedia(tv);
  const song = tv ? library.byPath.get(tv.path) || null : player.song;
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
  return {
    tv,
    song,
    title: tv ? shown?.title || song?.title || "" : song?.title || "",
    artist: tv ? shown?.detail || song?.artist || "" : song?.artist || "",
    // What the tile of a song with no cover is colored and lettered by.
    info: song || shown?.info || null,
    liked: Boolean(song && liked.has(song.path)),
    toggleLike: () => song && toggleLike(song),
    openAlbum: song ? openAlbum : undefined,
  };
}

// The cover, small: beside the name in the card, and in the row.
function SmallCover({ song, info }) {
  if (!info) {
    return (
      <Box sx={{ width: 44, height: 44, borderRadius: "6px", display: "flex", alignItems: "center", justifyContent: "center", bgcolor: "rgba(255, 255, 255, 0.08)", color: "primary.main" }}>
        <MusicNoteRoundedIcon />
      </Box>
    );
  }
  return (
    <Box sx={{ ...musicSx, flex: "0 0 auto", width: 44, "& .mu-art": { ...musicSx["& .mu-art"], borderRadius: "6px" } }}>
      <Cover cover={song?.cover} info={info} small />
    </Box>
  );
}

// MusicRow is the song over a phone's tabs: what it is, play and the next
// one. A press on its name opens the player, and one on its cover the album.
function MusicRow({ player }) {
  const { tv, song, title, artist, info, openAlbum } = useSong(player);
  const art = <SmallCover song={song} info={info} />;
  if (tv) return <TvRow status={tv} title={title} subtitle={artist} art={art} artLabel="Open the album" onArt={openAlbum} onOpen={openPlayer} />;
  if (!song) return null;
  return (
    <PlayerDock label="Music player">
      <MiniPlayer line={<SongLine player={player} />} art={art} artLabel="Open the album" onArt={openAlbum} title={title} subtitle={artist} openLabel="Open the player" onOpen={openPlayer}>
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
  const { shuffle, repeat, casting, hasSongs } = player;
  // The button the list of devices opens from, while it is open.
  const [castAnchor, setCastAnchor] = useState(null);
  const { tv, song, title, artist, info, liked, toggleLike, openAlbum } = useSong(player);
  // The TV's own remote stays away while this card is it.
  useTvHost(Boolean(tv) && !hidden, "music");
  const remote = useTvPlayer(tv || NO_TV);
  const tvClock = useTvClock(tv);
  // Popped out as the TV's remote, its window's buttons are the TV's too.
  const [out, setOut] = useState(false);
  const remoteIsOut = out && Boolean(tv);
  useEffect(() => {
    if (!remoteIsOut) return undefined;
    remoteOut.set(true);
    return () => remoteOut.set(false);
  }, [remoteIsOut]);

  usePlayerKeys(cardRef, () => {
    if (tv) return remote.keys;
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

  // Stopping ends the player app too, as there is nothing left in it.
  const stop = () => {
    player.stop();
    requestModuleClose({ type: "musicPlayer" });
  };
  const saveQueue = () => setSaving([song, ...queue.next.map((entry) => entry.song), ...queue.upcoming.map((entry) => entry.song)]);

  const on = Boolean(tv) || Boolean(song);
  const cover = coverUrl(song?.cover);
  const picture = tv ? (
    <TvScreen title={title} subtitle={artist} art={cover} />
  ) : song ? (
    <>
      {cover ? (
        <Box style={{ backgroundImage: `url("${cover}")` }} sx={{ position: "absolute", inset: -40, backgroundSize: "cover", backgroundPosition: "center", filter: "blur(36px) saturate(1.4)", opacity: 0.5 }} />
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

  // The button for the TV is the same one, there and back, and so is its
  // line in the menu.
  // A device of the network has the music: a speaker, or a TV of its own.
  const castOn = castName(tv);
  const toTv = {
    tv: useTvStatus(tvPlace),
    // While a device of the network has the music, the way back is in its
    // list, and this button moves the music to the TV.
    on: Boolean(tv) && !castOn,
    back: "Listen here instead",
    disabled: player.sendingToTv || (!tv && !hasSongs),
    onSend: player.playOnTv,
    onBack: player.playHere,
  };
  // The list of what else there is to play on: the devices of the network,
  // and on an iPhone its own AirPlay. AirPlay's own light is green.
  const toCast = { ...castButton(castOn || (casting ? "AirPlay" : "")), disabled: player.sendingToTv || (!tv && !hasSongs), onClick: (event) => setCastAnchor(event.currentTarget) };
  const castSwitch = (
    <PlayerButton className="pc-tv" label={toCast.label} active={toCast.active} color={castOn ? undefined : "success.main"} aria-haspopup="menu" disabled={toCast.disabled} onClick={toCast.onClick}>
      <toCast.icon />
    </PlayerButton>
  );
  // The heart is the song's, wherever it plays.
  const heart = { song, liked, toggleLike };
  const likeAction = song && { label: liked ? "Take it out of Liked Songs" : "Like this song", icon: liked ? FavoriteRoundedIcon : FavoriteBorderRoundedIcon, active: liked, onClick: toggleLike };
  // Sharing is an admin's. The link can start at the moment that plays.
  const position = useEvent(() => (song ? { path: song.path, seconds: tv ? tvClock.get() : player.time.get() } : null));
  // A link made from the song's menu in the library starts where it plays too.
  useEffect(() => tellPosition("song", position), [position]);
  const share = song && isAdmin ? () => shareSong(song, () => position()?.seconds) : undefined;
  const shareAction = share && { label: "Share a link", icon: IosShareRoundedIcon, onClick: share };
  const lyrics = (clock, seek) =>
    song && {
      label: "Lyrics",
      icon: LyricsRoundedIcon,
      render: ({ close }) => <Lyrics song={song} player={{ time: clock, seek }} onClose={close} />,
    };

  // The card's rows: the song's own, or the TV's while the TV has the music.
  const rows = tv
    ? {
        subtitle: <OnTv detail={artist} />,
        stop: remote.stop,
        timeline: remote.timeline(),
        transport: remote.transport(),
        left: (
          <>
            <Like player={heart} />
            {remote.audio}
          </>
        ),
        right: (
          <>
            {remote.volume}
            {castSwitch}
            <TvSwitch {...toTv} />
          </>
        ),
        onShare: share,
        actions: [likeAction, shareAction, toCast, tvSwitch(toTv), ...remote.actions],
        panel: [lyrics(tvClock, remote.seek)],
      }
    : {
        subtitle: song ? artist : "Put something on, and it's right here.",
        stop: (
          <PlayerButton label="Stop the music" size={32} onClick={stop}>
            <StopRoundedIcon />
          </PlayerButton>
        ),
        timeline: <SongTimeline player={player} />,
        transport: <SongTransport player={player} />,
        left: (
          <>
            <Like player={heart} />
          </>
        ),
        right: (
          <>
            <Volume player={player} />
            {castSwitch}
            <TvSwitch {...toTv} />
          </>
        ),
        onShare: share,
        actions: [
          likeAction,
          shareAction,
          toCast,
          tvSwitch(toTv),
          { label: shuffle ? "Shuffle is on" : "Shuffle", icon: ShuffleRoundedIcon, active: shuffle, disabled: !hasSongs, onClick: player.toggleShuffle },
          { label: REPEAT_LABEL[repeat], icon: repeat === "one" ? RepeatOneRoundedIcon : RepeatRoundedIcon, active: repeat !== "off", disabled: !hasSongs, onClick: player.cycleRepeat },
          song && { label: "Make a playlist of the queue", icon: PlaylistAddRoundedIcon, onClick: saveQueue },
          { label: "Stop the music", icon: StopRoundedIcon, onClick: stop },
        ],
        panel: song
          ? [
              lyrics(player.time, player.seek),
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
          : undefined,
      };

  const progress = tv ? () => remote.share : () => (player.duration > 0 ? player.time.get() / player.duration : 0);
  return (
    <>
      <PlayerCard
        kind="music"
        label={tv ? "TV remote" : "Music player"}
        page={page}
        hidden={hidden}
        cardRef={cardRef}
        empty={!on}
        onClose={stop}
        card={on ? { title, subtitle: tv ? [whereOn(tv), artist].filter(Boolean).join(" · ") : artist, art: cover, progress } : undefined}
        onOut={setOut}
        title={on ? title : "Nothing playing"}
        titleLabel="Open the album"
        onTitle={openAlbum}
        art={<SmallCover song={song} info={info} />}
        picture={picture}
        {...rows}
      />
      {tv ? remote.menus : null}
      <CastMenu
        anchor={castAnchor}
        kind="music"
        playing={castId(tv)}
        back="Listen here instead"
        onBack={player.playHere}
        own={!tv && song ? player.ownCast && { ...player.ownCast, pick: player.cast } : null}
        disabled={player.sendingToTv || (!tv && !hasSongs)}
        onPick={player.playOn}
        onClose={() => setCastAnchor(null)}
      />
      {saving ? <PlaylistDialog songs={saving} onClose={() => setSaving(null)} onDone={(made) => notify(`${made.name} is ready.`)} /> : null}
    </>
  );
}
