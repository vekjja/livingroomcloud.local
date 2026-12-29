import React, { useEffect, useRef, useState } from "react";
import { Box, Button, Typography, useMediaQuery } from "@mui/material";
import AudiotrackRoundedIcon from "@mui/icons-material/AudiotrackRounded";
import ClosedCaptionRoundedIcon from "@mui/icons-material/ClosedCaptionRounded";
import FullscreenExitRoundedIcon from "@mui/icons-material/FullscreenExitRounded";
import FullscreenRoundedIcon from "@mui/icons-material/FullscreenRounded";
import PictureInPictureAltRoundedIcon from "@mui/icons-material/PictureInPictureAltRounded";
import RepeatOneRoundedIcon from "@mui/icons-material/RepeatOneRounded";
import VolumeUpRoundedIcon from "@mui/icons-material/VolumeUpRounded";
import ChoiceMenu, { playerMenu } from "../components/common/ChoiceMenu";
import { primaryPillSx } from "../components/common/controls";
import { waysFor } from "../components/modules/movie/directPlay";
import { toggleFullscreen, useFullscreen } from "../components/modules/movie/fullscreen";
import { videoSession } from "../components/modules/movie/mediaSession";
import { openRemux } from "../components/modules/movie/remuxStream";
import { createVideoPlayback } from "../components/modules/movie/videoPlayback";
import { BigPlay, PlayerError, SkipFlash, Waiting, ownClicks } from "../components/player/PictureSigns";
import { ControlBar, PlayerButton, PlayerPortal, Timeline, Transport, VolumeControl } from "../components/player/PlayerControls";
import PlayerPanel from "../components/player/PlayerPanel";
import { canPopOut } from "../components/player/pictureCard";
import { canSetVolume, setVolume, soundLevel, takeSound, toggleMute } from "../utils/sound";
import { createStore } from "../utils/live";
import { useEvent } from "../utils/useEvent";
import { readTracks } from "../utils/videoLibrary";
import { address, ask, openLink, startAt, whatIsWrong } from "./link";
import { video, whenReady } from "./media";
import { RateButton, SKIP_SECONDS, VOLUME_STEP, start, usePageKeys, useRate } from "./usePlaying";

const HIDE_CONTROLS_MS = 2500;
// The tracks are read off the disk the video comes from, so its start goes first.
const TRACKS_AFTER_MS = 3000;

const STALLED_MS = 1500;

const NO_TRACKS = { audios: [], subs: [], audio: 0, sub: -1 };

// The clock moves every second and the buffer more often, so what shows them
// is the only part drawn again for it.
function Progress({ clock, buffer, duration, ...props }) {
  return <Timeline value={Math.min(clock.use(), duration)} buffered={buffer.use()} duration={duration} disabled={!duration} {...props} />;
}

/** The player of a video. `go` is when it starts. */
export default function ShareVideo({ info, go, onReady, onTrouble, onEnded }) {
  const file = info.video;
  const [state, setState] = useState({ playing: false, over: false, stalled: false, error: "" });
  const show = (patch) => setState((was) => ({ ...was, ...patch }));
  const { playing, over, stalled, error } = state;
  const [duration, setDuration] = useState(0);
  const [clock] = useState(() => createStore(startAt));
  const [buffer] = useState(() => createStore([]));
  const [tracks, setTracks] = useState(NO_TRACKS);
  const [repeat, setRepeat] = useState(false);
  // It started without sound, as the browser would not have it otherwise.
  const [hushed, setHushed] = useState(false);
  const [menu, setMenu] = useState({ name: "speed", anchor: null });
  const [flash, setFlash] = useState(null);
  const [controlsOn, setControlsOn] = useState(false);
  const [scrubbing, setScrubbing] = useState(false);
  const [pip, setPip] = useState(false);
  const sound = soundLevel.use();
  const { rate, menu: speeds } = useRate(video);

  const stageRef = useRef(null);
  const videoRef = useRef(video);
  const playerRef = useRef(null);
  // The ways there are to play it, best first, and the stream of one that the
  // device repackages, with the sound it has.
  const waysRef = useRef([]);
  const remuxRef = useRef(null);
  const soundTrackRef = useRef(-1);
  // Whether it ever played, and whether the place is being changed.
  const playedRef = useRef(false);
  const seekingRef = useRef(false);
  const shownSecond = useRef(-1);

  const dropRemux = () => {
    remuxRef.current?.dispose();
    remuxRef.current = null;
  };

  // load has the element hold the best way that is left, at a second.
  const load = (at) => {
    const way = waysRef.current[0];
    if (!way) {
      onTrouble("unplayable");
      return;
    }
    dropRemux();
    let url = way.url;
    if (way.mode === "remux") {
      const stream = openRemux(video, {
        urlAt: (seconds) => address("repackage", { t: seconds > 0 ? seconds.toFixed(3) : "", audio: soundTrackRef.current >= 0 ? soundTrackRef.current : "" }),
        duration: way.duration,
        mime: way.mime,
        at,
        onError: (err) => remuxRef.current === stream && broke(err),
      });
      remuxRef.current = stream;
      url = stream.url;
    }
    playerRef.current.prime(url, at);
  };

  // broke is told that it stopped, or never started.
  const broke = useEvent(async (err) => {
    console.warn("🎬 The video did not play:", err?.message || err);
    if (!playedRef.current && waysRef.current.length > 1) {
      waysRef.current = waysRef.current.slice(1);
      load(startAt);
      return;
    }
    const wrong = await whatIsWrong();
    if (wrong && wrong !== "away") onTrouble(wrong);
    else if (!playedRef.current) onTrouble(wrong || "unplayable");
    else show({ playing: false, stalled: false, error: err?.message || "The video stopped." });
  });

  // What the element reports.
  const reports = {
    onBuffer: (ranges) => buffer.set(ranges),
    onTime: (time, total) => {
      const second = Math.floor(time);
      if (!seekingRef.current && second !== shownSecond.current) {
        shownSecond.current = second;
        clock.set(time);
      }
      if (total > 0 && total !== duration) setDuration(total);
    },
    onReady: ({ duration: total }) => {
      setDuration(total || 0);
      // A link that starts after the end starts at the beginning.
      if (startAt && total > 0 && startAt > total - 2 && !playedRef.current) seekTo(0);
      // Opened, but with no picture: this way only plays its sound.
      if (!video.videoWidth && waysRef.current.length > 1) broke(new Error("There is no picture"));
    },
    onEnded: () => {
      show({ playing: false, over: true });
      onEnded();
    },
    onStall: (on) => show({ stalled: on }),
    onMoving: () => {
      playedRef.current = true;
      show({ playing: true, over: false, stalled: false, error: "" });
    },
    onPlayState: (on) => show(on ? { playing: true, over: false } : { playing: false }),
    onError: (err) => broke(err),
  };
  const report = useEvent((name, ...args) => reports[name](...args));

  useEffect(() => {
    const stage = stageRef.current;
    stage.prepend(video);
    const player = createVideoPlayback(video, Object.fromEntries(Object.keys(reports).map((name) => [name, (...args) => report(name, ...args)])));
    playerRef.current = player;
    takeSound("video");
    const onPip = () => setPip(document.pictureInPictureElement === video);
    ["enterpictureinpicture", "leavepictureinpicture"].forEach((name) => video.addEventListener(name, onPip));
    let gone = false;
    const begin = async () => {
      const plain = address("stream", { v: file.size });
      if (!file.convert) {
        waysRef.current = [{ mode: "plain", url: plain }];
      } else {
        const found = readTracks(await ask("tracks"));
        if (gone) return;
        waysRef.current = waysFor(file.name, found, address("stream", { original: 1, v: file.size }));
        soundTrackRef.current = waysRef.current.find((way) => way.mode === "remux")?.audio ?? -1;
      }
      load(startAt);
      stopWaiting = whenReady(video, onReady);
    };
    let stopWaiting = () => {};
    begin().catch((err) => !gone && broke(err));
    return () => {
      gone = true;
      stopWaiting();
      dropRemux();
      player.dispose();
      ["enterpictureinpicture", "leavepictureinpicture"].forEach((name) => video.removeEventListener(name, onPip));
      video.remove();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // It has stopped to load for a while. The link may have been taken back,
  // and then there is nothing to wait for.
  useEffect(() => {
    if (!go || !stalled) return undefined;
    const timer = setTimeout(async () => {
      if ((await openLink()).trouble === "over") onTrouble("over");
    }, STALLED_MS);
    return () => clearTimeout(timer);
  }, [go, stalled, onTrouble]);

  useEffect(() => {
    playerRef.current.setVolume(sound.volume);
    playerRef.current.setMuted(sound.muted || hushed);
  }, [sound, hushed]);

  // The logo is done. With sound if the browser lets it, and without until it
  // is tapped if not.
  useEffect(() => {
    if (!go) return undefined;
    const player = playerRef.current;
    const begin = async () => {
      if ((await start(player)) !== "refused") return;
      player.setMuted(true);
      setHushed(true);
      if ((await start(player)) === "refused") show({ playing: false });
    };
    begin().catch(broke);
    const timer = setTimeout(() => {
      ask("tracks").then(
        (body) => {
          const { audios, subs } = readTracks(body);
          const mode = waysRef.current[0]?.mode;
          // A file that plays as it is has the sound that it came with.
          setTracks({ ...NO_TRACKS, subs, audios: mode === "file" ? [] : audios, audio: mode === "remux" ? Math.max(0, soundTrackRef.current) : 0 });
        },
        (err) => console.warn("🎬 Could not read the tracks:", err.message)
      );
    }, TRACKS_AFTER_MS);
    return () => clearTimeout(timer);
  }, [go, broke]);

  const unhush = () => {
    setHushed(false);
    if (sound.muted) toggleMute();
    if (video.paused) start(playerRef.current).catch(broke);
  };

  const seekTo = (seconds) => {
    seekingRef.current = true;
    clock.set(seconds);
    playerRef.current.seek(seconds).then(
      () => (seekingRef.current = false),
      () => (seekingRef.current = false)
    );
  };
  const seekBy = (delta) => {
    if (!duration) return;
    seekTo(Math.max(0, Math.min(duration, (seekingRef.current ? clock.get() : video.currentTime) + delta)));
    setFlash((last) => ({ id: (last?.id || 0) + 1, back: delta < 0 }));
  };
  const toggle = () => {
    const player = playerRef.current;
    if (hushed && !video.paused) unhush();
    else if (player.isPlaying()) player.pause();
    else if (error) {
      const at = clock.get();
      show({ error: "", stalled: true });
      load(at);
      start(player).catch(broke);
    } else start(player).catch(broke);
  };
  useEffect(() => {
    if (!over || !repeat) return;
    start(playerRef.current).catch(broke);
  }, [over, repeat, broke]);

  const chooseAudio = async (index) => {
    if (index === tracks.audio) return;
    setTracks((was) => ({ ...was, audio: index }));
    if (remuxRef.current) {
      soundTrackRef.current = index;
      remuxRef.current.reload();
      return;
    }
    const player = playerRef.current;
    const { codec } = tracks.audios.find((track) => track.index === index) || {};
    if ((codec === "aac" || codec === "mp3") && player.selectAudio(index)) return;
    show({ stalled: true });
    try {
      await player.playFrom(address("stream", { v: file.size, audio: index > 0 ? index : "" }), video.currentTime);
    } catch (err) {
      if (!err?.superseded && err?.name !== "AbortError") broke(err);
    }
  };
  const chooseSubtitle = (index) => {
    setTracks((was) => ({ ...was, sub: index }));
    const track = tracks.subs.find((item) => item.index === index);
    playerRef.current.setSubtitle(track ? address("subtitles", { index }) : "", track?.label, track?.language);
  };

  const fill = () => toggleFullscreen(stageRef.current, video);
  const hush = () => (hushed ? unhush() : toggleMute());

  const hideTimer = useRef(0);
  const holdControls = useRef(false);
  const hideLater = () => {
    clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => (holdControls.current ? hideLater() : setControlsOn(false)), HIDE_CONTROLS_MS);
  };
  const reveal = () => {
    setControlsOn(true);
    hideLater();
  };
  useEffect(() => () => clearTimeout(hideTimer.current), []);

  usePageKeys(
    {
      toggle,
      back: () => seekBy(-SKIP_SECONDS),
      forward: () => seekBy(SKIP_SECONDS),
      mute: hush,
      fullscreen: fill,
      ...(canSetVolume() ? { louder: () => setVolume(sound.volume + VOLUME_STEP), quieter: () => setVolume(sound.volume - VOLUME_STEP) } : null),
    },
    reveal
  );

  const system = useEvent((name, detail) => {
    if (name === "seekto") {
      if (Number.isFinite(detail?.seekTime)) seekTo(detail.seekTime);
    } else if (name === "seekbackward" || name === "seekforward") seekBy((name === "seekforward" ? 1 : -1) * (detail?.seekOffset || SKIP_SECONDS));
    else if ((name === "play") !== playerRef.current.isPlaying()) toggle();
  });
  useEffect(() => {
    const names = ["play", "pause", "seekto", "seekbackward", "seekforward"];
    videoSession.bind(Object.fromEntries(names.map((name) => [name, (detail) => system(name, detail)])));
    videoSession.describe({ title: info.title, subtitle: info.subtitle, artwork: info.picture ? address("picture") : "" });
    return videoSession.clear;
  }, [system, info]);
  useEffect(() => {
    videoSession.state(playing ? "playing" : "paused");
    const tell = () => videoSession.position(duration, clock.get());
    tell();
    return clock.subscribe(tell);
  }, [playing, duration, clock]);

  // One click plays and pauses, and two fill the screen, so the first waits
  // to see whether there is a second.
  const clickTimer = useRef(0);
  const tap = useRef({ touch: false, hidden: false });
  const fullscreen = useFullscreen(stageRef, videoRef);
  // On a phone held upright the picture is a strip, with the controls under it.
  const upright = useMediaQuery("(max-width: 599.95px) and (orientation: portrait)");
  const stacked = upright && !fullscreen;
  const controlsVisible = go && (controlsOn || !playing || Boolean(menu.anchor) || scrubbing);

  const onClick = () => {
    if (!go) return;
    if (tap.current.touch && tap.current.hidden && !stacked && !hushed) {
      tap.current.hidden = false;
      reveal();
      return;
    }
    if (clickTimer.current) return;
    clickTimer.current = setTimeout(() => {
      clickTimer.current = 0;
      toggle();
    }, 280);
  };
  const onDoubleClick = (event) => {
    event.preventDefault();
    clearTimeout(clickTimer.current);
    clickTimer.current = 0;
    fill();
  };

  const opens = (name) => (event) => setMenu({ name, anchor: event.currentTarget });
  const asOptions = (list) => list.map(({ index, label }) => ({ value: index, label }));
  const choice = {
    speed: speeds,
    audio: { options: asOptions(tracks.audios), value: tracks.audio, onPick: chooseAudio },
    subtitles: { options: [{ value: -1, label: "Off" }, ...asOptions(tracks.subs)], value: tracks.sub, onPick: chooseSubtitle },
  }[menu.name];

  const container = fullscreen ? stageRef.current : undefined;
  const timeline = (props) => (
    <Progress
      clock={clock}
      buffer={buffer}
      duration={duration}
      onScrub={(seconds) => {
        seekingRef.current = true;
        clock.set(seconds);
      }}
      onCommit={seekTo}
      onActive={setScrubbing}
      {...props}
    />
  );
  const transport = (props) => (
    <Transport playing={playing} again={over} onToggle={toggle} onBack={duration ? () => seekBy(-SKIP_SECONDS) : null} onForward={duration ? () => seekBy(SKIP_SECONDS) : null} {...props} />
  );
  const volume = <VolumeControl volume={sound.volume} muted={sound.muted || hushed} onVolume={(level) => (setHushed(false), setVolume(level))} onToggleMute={hush} />;
  const choices = (
    <>
      <RateButton rate={rate} onClick={opens("speed")} />
      {tracks.audios.length > 1 ? (
        <PlayerButton label="Audio" onClick={opens("audio")}>
          <AudiotrackRoundedIcon />
        </PlayerButton>
      ) : null}
      {tracks.subs.length ? (
        <PlayerButton label="Subtitles" active={tracks.sub >= 0} onClick={opens("subtitles")}>
          <ClosedCaptionRoundedIcon />
        </PlayerButton>
      ) : null}
      {info.once ? null : (
        <PlayerButton className="pc-mode" label={repeat ? "Repeating" : "Repeat"} active={repeat} onClick={() => setRepeat(!repeat)}>
          <RepeatOneRoundedIcon />
        </PlayerButton>
      )}
    </>
  );
  const screens = (
    <>
      {canPopOut ? (
        <PlayerButton
          className="pc-pip"
          label={pip ? "Back to the page" : "Picture in picture"}
          active={pip}
          onClick={() => (pip ? document.exitPictureInPicture() : video.requestPictureInPicture()).catch(() => {})}
          disabled={!duration}
        >
          <PictureInPictureAltRoundedIcon />
        </PlayerButton>
      ) : null}
      <PlayerButton label={fullscreen ? "Exit full screen" : "Full screen"} hint="F" onClick={fill}>
        {fullscreen ? <FullscreenExitRoundedIcon /> : <FullscreenRoundedIcon />}
      </PlayerButton>
    </>
  );
  const fades = { opacity: controlsVisible ? 1 : 0, transition: "opacity 200ms ease" };

  return (
    <Box component="main" sx={{ height: "100%", display: "flex", flexDirection: "column", justifyContent: "center", bgcolor: "#000", pb: stacked ? "env(safe-area-inset-bottom)" : 0 }}>
      <Box
        ref={stageRef}
        aria-label="Video player"
        onClick={onClick}
        onDoubleClick={onDoubleClick}
        onContextMenu={(event) => event.preventDefault()}
        onMouseMove={reveal}
        onMouseLeave={() => setControlsOn(false)}
        onPointerDown={(event) => {
          tap.current = { touch: event.pointerType !== "mouse", hidden: !controlsVisible };
        }}
        sx={{
          position: "relative",
          width: "100%",
          ...(stacked ? { aspectRatio: "16 / 9", flex: "0 0 auto" } : { flex: "1 1 0", minHeight: 0 }),
          containerType: "size",
          overflow: "hidden",
          cursor: go && !controlsVisible ? "none" : "pointer",
          "& > video": { position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "contain" },
        }}
      >
        {go ? (
          <>
            {error ? <PlayerError>{error}</PlayerError> : null}
            <Waiting show={Boolean(stalled && !error)} videoRef={videoRef} />
            {!playing && !stalled && !error ? <BigPlay again={over} /> : null}
            {flash ? <SkipFlash key={flash.id} back={flash.back} /> : null}
            {hushed && playing ? (
              <Box sx={{ position: "absolute", inset: 0, display: "flex", alignItems: "flex-end", justifyContent: "center", pb: "16cqh", pointerEvents: "none" }}>
                <Button
                  {...ownClicks}
                  onClick={(event) => {
                    event.stopPropagation();
                    unhush();
                  }}
                  variant="contained"
                  size="large"
                  startIcon={<VolumeUpRoundedIcon />}
                  sx={{ ...primaryPillSx, pointerEvents: "auto", px: 3, py: 1.25, boxShadow: "0 8px 28px rgba(0, 0, 0, 0.5)" }}
                >
                  Tap for sound
                </Button>
              </Box>
            ) : null}
            {stacked ? null : (
              <>
                <Box sx={{ ...fades, position: "absolute", top: 0, left: 0, right: 0, px: 2, pt: "max(12px, env(safe-area-inset-top))", pb: 5, background: "linear-gradient(rgba(0, 0, 0, 0.8), transparent)", pointerEvents: "none" }}>
                  <Typography noWrap sx={{ fontWeight: 700 }}>
                    {info.title}
                  </Typography>
                  <Typography noWrap sx={{ fontSize: "0.8125rem", color: "rgba(255, 255, 255, 0.72)" }}>
                    {info.subtitle}
                  </Typography>
                </Box>
                <Box sx={{ ...fades, position: "absolute", left: 0, right: 0, bottom: 0, px: 1.25, pt: 4, pb: "max(6px, env(safe-area-inset-bottom))", background: "linear-gradient(transparent, rgba(0, 0, 0, 0.85))", pointerEvents: "none" }}>
                  <PlayerPortal.Provider value={container || null}>
                    <Box
                      {...ownClicks}
                      onPointerEnter={(event) => {
                        holdControls.current = event.pointerType === "mouse";
                      }}
                      onPointerLeave={() => {
                        holdControls.current = false;
                      }}
                      sx={{ minWidth: 0, pointerEvents: controlsVisible ? "auto" : "none" }}
                    >
                      <ControlBar timeline={timeline()} choices={choices} transport={transport()}>
                        {volume}
                        {screens}
                      </ControlBar>
                    </Box>
                  </PlayerPortal.Provider>
                </Box>
              </>
            )}
          </>
        ) : null}
      </Box>
      {stacked && go ? (
        <Box sx={{ flex: "0 0 auto", p: 2.5 }}>
          <PlayerPanel
            title={info.title}
            subtitle={info.subtitle}
            timeline={timeline({ under: true })}
            transport={transport({ large: true })}
            tools={
              <>
                {volume}
                {choices}
                {screens}
              </>
            }
          />
        </Box>
      ) : null}
      <ChoiceMenu {...playerMenu} {...choice} container={container} anchor={menu.anchor} onClose={() => setMenu({ name: menu.name, anchor: null })} />
    </Box>
  );
}
