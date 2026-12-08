import React, { useContext, useEffect, useRef, useState } from "react";
import { Box, Button, Typography } from "@mui/material";
import LibraryMusicRoundedIcon from "@mui/icons-material/LibraryMusicRounded";
import QueueMusicRoundedIcon from "@mui/icons-material/QueueMusicRounded";
import ShuffleRoundedIcon from "@mui/icons-material/ShuffleRounded";
import Module from "../Module";
import { MUTED } from "../../../theme/colors";
import { coverUrl } from "../../../utils/musicLibrary";
import { notify } from "../../../utils/notify";
import { canSetVolume, setVolume, soundLevel } from "../../../utils/sound";
import { tvPress, useTvHost, useTvStatus } from "../../../utils/tv";
import { labelSx, pillSx, primaryPillSx, scrollbarSx } from "../../common/controls";
import NothingOn from "../../player/NothingOn";
import { PlayerButton } from "../../player/PlayerControls";
import PlayerPanel from "../../player/PlayerPanel";
import { usePlayerKeys } from "../../player/usePlayerKeys";
import { useTvMedia } from "../../tv/tvMedia";
import { useTvPlayer } from "../../tv/useTvPlayer";
import { requestModuleOpen } from "../moduleFocus";
import { useSessionState } from "../moduleSession";
import { OVER_BAR, WindowContext } from "../windowContext";
import { Cover, musicSx } from "./MusicCards";
import { PlaylistDialog } from "./MusicMenus";
import { useMusic, useMusicWindow } from "./MusicSession";
import Queue from "./Queue";
import SimilarInQueue from "./SimilarInQueue";
import { Like, Outputs, SongTimeline, SongTransport, StopButton, Volume } from "./SongControls";
import { openMusicPage } from "./musicPageRequest";

// With a window this wide there is room for the queue beside the player.
const ROOM_FOR_BOTH = 620;
const SKIP_SECONDS = 10;
const VOLUME_STEP = 0.05;

// Low and wide, as a window can be made: the cover goes beside the controls.
const LOW = "@container music (max-height: 400px) and (min-width: 480px)";
// Too low for a cover at all.
const FLAT = "@container music (max-height: 330px) and (max-width: 479.95px)";

/**
 * Stage is the cover of what plays and its controls, over a soft copy of the
 * cover. The cover is as big as the room that the controls leave, and no bigger.
 * @param {Object} props
 * @param {Object} props.song - What the cover is of: { cover, title, artist }.
 * @param {string} [props.over] - A line over the cover.
 * @param {Object} props.panel - What PlayerPanel takes.
 * @param {boolean} props.phone - The top bar lies over it.
 */
function Stage({ song, over, panel, phone }) {
  const art = coverUrl(song.cover);
  return (
    <>
      {art ? (
        <Box
          style={{ backgroundImage: `url("${art}")` }}
          sx={{ position: "absolute", inset: -60, backgroundSize: "cover", backgroundPosition: "center", filter: "blur(48px) saturate(1.5)", opacity: 0.45, pointerEvents: "none" }}
        />
      ) : null}
      <Box
        sx={{
          ...musicSx,
          ...scrollbarSx,
          position: "relative",
          flex: "1 1 auto",
          minHeight: 0,
          overflowY: "auto",
          overflowX: "hidden",
          display: "flex",
          flexDirection: "column",
          gap: 2,
          p: 2,
          ...(phone ? { pt: `${OVER_BAR + 8}px` } : null),
          [LOW]: { flexDirection: "row", alignItems: "center", gap: 2.5 },
          [FLAT]: { justifyContent: "center", "& .stage-cover": { display: "none" } },
        }}
      >
        {/* The cover is measured against this box, and never against the page. */}
        <Box
          className="stage-cover"
          data-swipe
          sx={{ flex: "1 1 0", minHeight: 96, minWidth: 0, display: "flex", flexDirection: "column", gap: 1.5, [LOW]: { flex: "0 0 36%", alignSelf: "stretch", minHeight: 0 }, "@media (pointer: coarse)": { touchAction: "none" } }}
        >
          {over ? (
            <Typography noWrap sx={{ ...labelSx, flex: "0 0 auto", textAlign: "center", color: "rgba(255, 255, 255, 0.7)", [LOW]: { display: "none" } }}>
              {over}
            </Typography>
          ) : null}
          <Box sx={{ flex: "1 1 0", minHeight: 0, containerType: "size", display: "flex", alignItems: "center", justifyContent: "center" }}>
            <Box sx={{ width: "min(100cqw, 100cqh, 440px)", "& .mu-art": { ...musicSx["& .mu-art"], borderRadius: "12px", boxShadow: "0 16px 48px rgba(0, 0, 0, 0.5)" } }}>
              <Cover cover={song.cover} info={song} />
            </Box>
          </Box>
        </Box>
        <Box sx={{ flex: "0 0 auto", width: "100%", maxWidth: 480, mx: "auto", [LOW]: { flex: "1 1 0", width: "auto", minWidth: 0 } }}>
          <PlayerPanel {...panel} />
        </Box>
      </Box>
    </>
  );
}

// The song the TV plays. This window is its remote then.
function TvStage({ status, shown, phone }) {
  const tv = useTvPlayer(status);
  return (
    <>
      <Stage
        song={{ cover: shown.info?.cover, title: shown.title, artist: shown.detail }}
        over={phone ? "" : "On the TV"}
        phone={phone}
        panel={{
          title: shown.title,
          subtitle: shown.detail,
          timeline: tv.timeline({ under: true }),
          transport: tv.transport({ large: true }),
          tools: (
            <>
              {tv.volume}
              {tv.stop}
            </>
          ),
        }}
      />
      {tv.menus}
    </>
  );
}

function Nothing({ player }) {
  return (
    <Box sx={{ position: "relative", flex: "1 1 auto", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 1, p: 3, textAlign: "center" }}>
      <LibraryMusicRoundedIcon sx={{ fontSize: 48, color: "rgba(255, 255, 255, 0.4)" }} />
      <Typography sx={{ fontSize: "1.0625rem", fontWeight: 700 }}>Nothing playing</Typography>
      <Typography sx={{ fontSize: "0.875rem", color: MUTED }}>{player.hasSongs ? "Pick something, or let us surprise you." : "Pick something from your music."}</Typography>
      <Box sx={{ display: "flex", flexWrap: "wrap", justifyContent: "center", gap: 1, mt: 1.5 }}>
        <Button variant="contained" startIcon={<LibraryMusicRoundedIcon />} onClick={() => requestModuleOpen({ type: "musicLibrary" })} sx={{ ...primaryPillSx, px: 2 }}>
          Open your music
        </Button>
        {player.hasSongs ? (
          <Button variant="outlined" startIcon={<ShuffleRoundedIcon />} onClick={player.surprise} sx={{ ...pillSx, px: 2, color: "#fff", fontWeight: 600, borderColor: "rgba(255, 255, 255, 0.25)" }}>
            Shuffle everything
          </Button>
        ) : null}
      </Box>
    </Box>
  );
}

// useQueueShown is whether the queue shows, whether that is beside the player,
// and the call that changes it. Beside the player it is there until somebody
// hides it. Over the player it is only there when it was asked for.
function useQueueShown(ref) {
  const [roomy, setRoomy] = useState(false);
  const [beside, setBeside] = useSessionState("music", "queueBeside", true);
  const [over, setOver] = useState(false);
  useEffect(() => {
    const body = ref.current.parentElement;
    const observer = new ResizeObserver(() => body.clientWidth && setRoomy(body.clientWidth >= ROOM_FOR_BOTH));
    observer.observe(body);
    return () => observer.disconnect();
  }, [ref]);
  return { shown: roomy ? beside : over, beside: roomy, show: roomy ? setBeside : setOver };
}

/**
 * The Music Player window: what plays, its controls, and the queue. The music
 * itself belongs to the session, so closing the window leaves it playing. While
 * the TV plays music, this is the TV's remote.
 */
export default function MusicPlayerModule({ module, deviceOnline }) {
  const { phone } = useContext(WindowContext);
  const { library, queue, player, now } = useMusic();
  useMusicWindow(!module.minimized, true);
  // The songs a playlist is made of.
  const [saving, setSaving] = useState(null);
  const stageRef = useRef(null);
  const queueIs = useQueueShown(stageRef);
  const { song, source } = player;

  const status = useTvStatus();
  const shown = useTvMedia(status);
  const onTv = player.tv === "music" && Boolean(shown);
  // Put away, the small remote has the controls.
  useTvHost(onTv && !module.minimized, "music");

  usePlayerKeys(stageRef, () => {
    const louder = (by) => () => setVolume(soundLevel.get().volume + by);
    if (onTv) return { toggle: now.toggle, next: () => tvPress("next"), previous: () => tvPress("previous") };
    return {
      toggle: now.toggle,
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

  const from = source?.label ? `From ${source.label}` : "";
  const queueButton = (
    <PlayerButton label={queueIs.shown ? "Hide the queue" : "Show the queue"} size={phone ? 44 : 36} active={queueIs.shown} onClick={() => queueIs.show(!queueIs.shown)}>
      <QueueMusicRoundedIcon />
    </PlayerButton>
  );

  let stage = phone ? <NothingOn /> : <Nothing player={player} />;
  if (onTv) stage = <TvStage status={status} shown={shown} phone={phone} />;
  else if (song) {
    stage = (
      <Stage
        song={song}
        over={phone ? "" : from}
        phone={phone}
        panel={{
          title: song.title,
          onTitle: openAlbum,
          subtitle: song.artist,
          onSubtitle: openArtist,
          aside: <Like player={player} size={44} />,
          timeline: <SongTimeline player={player} under />,
          transport: <SongTransport player={player} large />,
          tools: (
            <>
              <Volume player={player} />
              {player.detail ? (
                <Typography noWrap sx={{ minWidth: 0, px: 1, fontSize: "0.6875rem", color: MUTED, fontVariantNumeric: "tabular-nums", "@container music (max-width: 359.95px)": { display: "none" }, [LOW]: { display: "none" } }}>
                  {player.detail}
                </Typography>
              ) : null}
              <Box sx={{ display: "flex", flex: "0 0 auto" }}>
                <Outputs player={player} />
                {phone ? null : queueButton}
                <StopButton player={player} />
              </Box>
            </>
          ),
        }}
      />
    );
  }
  const queued = queueIs.shown && !onTv && Boolean(song);

  return (
    <>
      <Module
        module={module}
        title={phone ? (onTv ? "On the TV" : song ? from : "Player") : ""}
        online={deviceOnline || player.on}
        playback={now.on ? (now.moving ? "playing" : "paused") : undefined}
        headerActions={phone && song && !onTv ? queueButton : null}
        bodySx={{ p: 0, pt: 0, position: "relative", flexDirection: "row", containerType: "size", containerName: "music" }}
      >
        <Box
          ref={stageRef}
          sx={{ position: "relative", flex: "1 1 0", minWidth: 0, minHeight: 0, overflow: "hidden", display: "flex", flexDirection: "column", visibility: queued && !queueIs.beside ? "hidden" : "visible" }}
        >
          {stage}
        </Box>
        {queued ? (
          <Queue player={player} queue={queue} beside={queueIs.beside} under={phone ? OVER_BAR : 0} onClose={() => queueIs.show(false)} onSave={() => setSaving([song, ...queue.next.map((entry) => entry.song), ...queue.upcoming.map((entry) => entry.song)])}>
            <SimilarInQueue song={song} library={library} onOpen={openMusicPage} />
          </Queue>
        ) : null}
      </Module>
      {saving ? <PlaylistDialog songs={saving} onClose={() => setSaving(null)} onDone={(made) => notify(`${made.name} is ready.`)} /> : null}
    </>
  );
}
