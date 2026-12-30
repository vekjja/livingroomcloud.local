import React, { useEffect, useState } from "react";
import { Box } from "@mui/material";
import MusicNoteRoundedIcon from "@mui/icons-material/MusicNoteRounded";
import RepeatOneRoundedIcon from "@mui/icons-material/RepeatOneRounded";
import ChoiceMenu, { playerMenu } from "../components/common/ChoiceMenu";
import { musicSession } from "../components/modules/movie/mediaSession";
import PlayerPanel from "../components/player/PlayerPanel";
import { PlayerButton, Timeline, Transport, VolumeControl } from "../components/player/PlayerControls";
import { canSetVolume, setVolume, soundLevel, takeSound, toggleMute } from "../utils/sound";
import { useEvent } from "../utils/useEvent";
import { address, startAt, whatIsWrong } from "./link";
import { audio, whenReady } from "./media";
import { RateButton, SKIP_SECONDS, VOLUME_STEP, start, usePageKeys, useRate } from "./usePlaying";

/** The player of a song. `go` is when it starts. */
export default function ShareSong({ info, go, onReady, onTrouble, onEnded }) {
  const { song, title, subtitle } = info;
  const art = info.picture ? address("picture") : "";
  const [playing, setPlaying] = useState(false);
  const [over, setOver] = useState(false);
  const [time, setTime] = useState(0);
  const [drag, setDrag] = useState(null);
  const [duration, setDuration] = useState(song.duration || 0);
  const [repeat, setRepeat] = useState(false);
  const [anchor, setAnchor] = useState(null);
  const sound = soundLevel.use();
  const { rate, menu } = useRate(audio);

  const heard = useEvent((event) => {
    switch (event.type) {
      case "timeupdate":
        return setTime(audio.currentTime);
      case "durationchange":
        return audio.duration > 0 && Number.isFinite(audio.duration) && setDuration(audio.duration);
      case "play":
        setOver(false);
        return setPlaying(true);
      case "pause":
        return setPlaying(false);
      case "ended":
        setPlaying(false);
        setOver(true);
        return onEnded();
      case "error":
        return audio.getAttribute("src") && whatIsWrong().then((wrong) => onTrouble(wrong || "unplayable"));
      default:
        return undefined;
    }
  });

  useEffect(() => {
    const events = ["timeupdate", "durationchange", "play", "pause", "ended", "error"];
    events.forEach((name) => audio.addEventListener(name, heard));
    audio.src = address("stream", { v: song.size });
    audio.load();
    takeSound("music");
    // A link may start partway in. A song is as long as it says only once
    // it has been opened, and a start after its end is the beginning.
    const begin = () => {
      if (!startAt || (audio.duration > 0 && startAt > audio.duration - 2)) return;
      audio.currentTime = startAt;
      setTime(startAt);
    };
    audio.addEventListener("loadedmetadata", begin, { once: true });
    const stop = whenReady(audio, onReady);
    return () => {
      stop();
      audio.removeEventListener("loadedmetadata", begin);
      events.forEach((name) => audio.removeEventListener(name, heard));
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
    };
  }, [song.size, heard, onReady]);

  useEffect(() => {
    audio.volume = sound.volume;
    audio.muted = sound.muted;
  }, [sound]);
  useEffect(() => {
    audio.loop = repeat;
  }, [repeat]);

  // Refused, it waits under its play button.
  useEffect(() => {
    if (go) start(audio).catch((err) => console.error("🎵 Could not start the song:", err));
  }, [go]);

  const toggle = () => (audio.paused ? start(audio).catch(() => {}) : audio.pause());
  const seek = (seconds) => {
    const to = Math.max(0, Math.min(seconds, duration || seconds));
    audio.currentTime = to;
    setTime(to);
  };
  const seekBy = (seconds) => seek(audio.currentTime + seconds);

  usePageKeys({
    toggle,
    back: () => seekBy(-SKIP_SECONDS),
    forward: () => seekBy(SKIP_SECONDS),
    mute: toggleMute,
    ...(canSetVolume() ? { louder: () => setVolume(sound.volume + VOLUME_STEP), quieter: () => setVolume(sound.volume - VOLUME_STEP) } : null),
  });

  const system = useEvent((name, detail) => {
    if (name === "seekto") seek(detail.seekTime);
    else if (name === "seekbackward" || name === "seekforward") seekBy((name === "seekforward" ? 1 : -1) * (detail?.seekOffset || SKIP_SECONDS));
    else toggle();
  });
  useEffect(() => {
    const names = ["play", "pause", "seekto", "seekbackward", "seekforward"];
    musicSession.bind(Object.fromEntries(names.map((name) => [name, (detail) => system(name, detail)])));
    musicSession.describe({ title, subtitle, album: song.album || "", artwork: art });
    return musicSession.clear;
  }, [system, title, subtitle, song.album, art]);
  useEffect(() => {
    musicSession.state(playing ? "playing" : "paused");
    musicSession.position(duration, audio.currentTime);
  }, [playing, duration]);

  return (
    <Box component="main" sx={{ position: "relative", height: "100%", overflow: "hidden", display: "flex", alignItems: "center", justifyContent: "center" }}>
      {art ? (
        <Box
          style={{ backgroundImage: `url("${art}")` }}
          sx={{ position: "absolute", inset: -60, backgroundSize: "cover", backgroundPosition: "center", filter: "blur(48px) saturate(1.5)", opacity: 0.45 }}
        />
      ) : null}
      <Box
        sx={{
          position: "relative",
          boxSizing: "border-box",
          width: "100%",
          maxWidth: 440,
          maxHeight: "100%",
          overflowY: "auto",
          px: 3,
          py: "max(24px, env(safe-area-inset-bottom))",
          display: "flex",
          flexDirection: "column",
          gap: 3,
          "@media (max-height: 520px) and (orientation: landscape)": { maxWidth: 760, flexDirection: "row", alignItems: "center", "& > *": { flex: "1 1 0", minWidth: 0 } },
        }}
      >
        <Box
          sx={{
            alignSelf: "center",
            width: "min(100%, 52vh)",
            aspectRatio: "1",
            borderRadius: "14px",
            overflow: "hidden",
            display: "grid",
            placeItems: "center",
            bgcolor: "rgba(255, 255, 255, 0.07)",
            color: "rgba(255, 255, 255, 0.35)",
            boxShadow: "0 16px 48px rgba(0, 0, 0, 0.5)",
          }}
        >
          {art ? <Box component="img" src={art} alt="" sx={{ width: "100%", height: "100%", objectFit: "cover" }} /> : <MusicNoteRoundedIcon sx={{ fontSize: 96 }} />}
        </Box>
        <PlayerPanel
          title={title}
          subtitle={subtitle}
          timeline={
            <Timeline
              under
              value={Math.min(drag ?? time, duration || 0)}
              duration={duration}
              disabled={!(duration > 0)}
              onScrub={setDrag}
              onCommit={(seconds) => {
                setDrag(null);
                seek(seconds);
              }}
            />
          }
          transport={<Transport large playing={playing} again={over} onToggle={toggle} onBack={() => seekBy(-SKIP_SECONDS)} onForward={() => seekBy(SKIP_SECONDS)} />}
          tools={
            <>
              <VolumeControl {...sound} onVolume={setVolume} onToggleMute={toggleMute} />
              <Box sx={{ display: "flex" }}>
                <RateButton rate={rate} onClick={(event) => setAnchor(event.currentTarget)} />
                {info.once ? null : (
                  <PlayerButton label={repeat ? "Repeating" : "Repeat"} active={repeat} onClick={() => setRepeat(!repeat)}>
                    <RepeatOneRoundedIcon />
                  </PlayerButton>
                )}
              </Box>
            </>
          }
        />
      </Box>
      <ChoiceMenu {...playerMenu} {...menu} anchor={anchor} onClose={() => setAnchor(null)} />
    </Box>
  );
}
