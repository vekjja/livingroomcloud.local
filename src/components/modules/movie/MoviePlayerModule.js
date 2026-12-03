import React, { useEffect, useRef, useState } from "react";
import Module from "../Module";
import { resizedModule } from "../moduleConfig";
import InfoCard from "../../common/InfoCard";
import { SECTIONS } from "../../common/SectionTitle";
import {
  Box,
  Typography,
  IconButton,
  Tooltip,
  CircularProgress,
  Menu,
  MenuItem,
  Slider,
} from "@mui/material";
import PlayArrowIcon from "@mui/icons-material/PlayArrow";
import PauseIcon from "@mui/icons-material/Pause";
import StopIcon from "@mui/icons-material/Stop";
import SkipNextIcon from "@mui/icons-material/SkipNext";
import SkipPreviousIcon from "@mui/icons-material/SkipPrevious";
import VolumeUpIcon from "@mui/icons-material/VolumeUp";
import FullscreenIcon from "@mui/icons-material/Fullscreen";
import AudiotrackIcon from "@mui/icons-material/Audiotrack";
import ClosedCaptionIcon from "@mui/icons-material/ClosedCaption";
import { libraryLabel } from "../../../utils/libraryFiles";
import { episodeCode, fetchVideoTracks, fetchVideos, underRoot, videoStreamUrl, videoSubtitleUrl } from "../../../utils/videoLibrary";
import { createVideoPlayback } from "./videoPlayback";
import { subscribeVideoPlay, subscribeVideoPrime, takeVideoPlay } from "./videoPlayRequest";
import { clearWatchPosition, peekResume, resumeAt, resumeIsFresh, saveWatchPosition } from "../../../utils/watchProgress";

const REFRESH_MS = 15000;

function stripExtension(name) {
  return String(name || "").replace(/\.[^./]+$/, "");
}

function movieLabel(file, root) {
  const title = file?.title || stripExtension(libraryLabel(file, root));
  const code = episodeCode(file);
  if (code) {
    return file.episodeTitle ? `${title} · ${code} ${file.episodeTitle}` : `${title} · ${code}`;
  }
  return file?.year ? `${title} (${file.year})` : title;
}

// Next and Previous follow the shelf the way the library shows it: by title,
// then season and episode. The file names do not sort that way.
function byShelfOrder(root) {
  const title = (file) => file?.title || stripExtension(libraryLabel(file, root));
  return (a, b) =>
    title(a).localeCompare(title(b)) ||
    (Number(a.season) || 0) - (Number(b.season) || 0) ||
    (Number(a.episode) || 0) - (Number(b.episode) || 0) ||
    String(a.path).localeCompare(String(b.path));
}

function bufferRail(ranges, duration) {
  if (!duration || !ranges?.length) return "none";
  const pct = (seconds) => Math.max(0, Math.min(100, (seconds / duration) * 100));
  const stops = [];
  let cursor = 0;
  [...ranges]
    .sort((a, b) => a.start - b.start)
    .forEach((range) => {
      const start = pct(range.start);
      const end = pct(range.end);
      if (end <= cursor) return;
      const from = Math.max(start, cursor);
      if (from > cursor) stops.push(`transparent ${cursor}%`, `transparent ${from}%`);
      stops.push(`rgba(255,255,255,0.55) ${from}%`, `rgba(255,255,255,0.55) ${end}%`);
      cursor = end;
    });
  if (!stops.length) return "none";
  if (cursor < 100) stops.push(`transparent ${cursor}%`, `transparent 100%`);
  return `linear-gradient(to right, ${stops.join(", ")})`;
}

function formatClock(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const whole = Math.floor(seconds);
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = whole % 60;
  const ss = String(s).padStart(2, "0");
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${ss}`;
  return `${m}:${ss}`;
}

function videoRoot(config) {
  const raw = String(config?.videoDir || config?.movieDir || "/Videos");
  const trimmed = raw.replace(/\/+$/, "") || "/Videos";
  if (/^\/(movies|movie)$/i.test(trimmed)) return "/Videos";
  return trimmed;
}

function videoSnapshot(file) {
  if (!file?.path) return null;
  return {
    path: file.path,
    name: file.name || "",
    title: file.title || "",
    year: file.year || "",
    season: Number(file.season) || 0,
    episode: Number(file.episode) || 0,
    episodeTo: Number(file.episodeTo) || 0,
    episodeTitle: file.episodeTitle || "",
  };
}

export default function MoviePlayerModule({
  config,
  front = false,
  onUpdate,
  onDelete,
  onOpenLibrary,
  deviceOnline = true,
  onVideoPlaybackChange,
}) {
  const moduleKey = config?.key;
  const [movies, setMovies] = useState([]);
  const [current, setCurrent] = useState(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [opening, setOpening] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [controlsOn, setControlsOn] = useState(false);
  const [duration, setDuration] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [buffered, setBuffered] = useState([]);
  const [volume, setVolume] = useState(0.7);
  const [error, setError] = useState("");
  const [warning, setWarning] = useState("");
  const [audios, setAudios] = useState([]);
  const [subs, setSubs] = useState([]);
  const [audioIndex, setAudioIndex] = useState(0);
  const [subIndex, setSubIndex] = useState(-1);
  const [audioMenu, setAudioMenu] = useState(null);
  const [subMenu, setSubMenu] = useState(null);

  const videoRef = useRef(null);
  const stageRef = useRef(null);
  const playerRef = useRef(null);
  const seqRef = useRef(0);
  const shownSecondRef = useRef(-1);
  const durationRef = useRef(0);
  const seekingRef = useRef(false);
  const seekGenRef = useRef(0);
  const tracksTimerRef = useRef(0);
  const listedRef = useRef(null);
  const hideControlsRef = useRef(null);
  const clickTimerRef = useRef(null);
  const watchPathRef = useRef("");
  const watchTimeRef = useRef(0);
  const openedAtRef = useRef(-1);
  const restoredRef = useRef(false);
  const tracksRef = useRef({ audios: [], subs: [], audioIndex: 0, subIndex: -1 });
  const lastVideoRef = useRef(config?.lastVideo);
  lastVideoRef.current = config?.lastVideo;
  const currentRef = useRef(current);
  currentRef.current = current;
  // Pressing a library row starts that file in the element before the click
  // makes it the video on screen. Until then the element does not hold the
  // video the title and the clock describe, so nothing it reports is shown
  // or saved.
  const primedRef = useRef(false);
  const primeTimerRef = useRef(0);
  const dropPrime = () => {
    primedRef.current = false;
    clearTimeout(primeTimerRef.current);
  };

  const rememberWatch = (finished) => {
    const path = watchPathRef.current;
    if (!path) return;
    if (finished) {
      clearWatchPosition(path);
      watchPathRef.current = "";
      return;
    }
    // A video opens a few seconds before its saved position. Until it has
    // played or been moved, saving would walk that position back each time
    // the page is loaded.
    if (openedAtRef.current >= 0) {
      if (Math.abs(watchTimeRef.current - openedAtRef.current) < 1) return;
      openedAtRef.current = -1;
    }
    saveWatchPosition(path, watchTimeRef.current, durationRef.current);
  };

  const currentIndex = current
    ? movies.findIndex((file) => file.path === current.path)
    : -1;

  useEffect(() => {
    const onChange = () => {
      const active = document.fullscreenElement || document.webkitFullscreenElement;
      const on = active === stageRef.current || active === videoRef.current;
      setFullscreen(on);
      setControlsOn(on);
      clearTimeout(hideControlsRef.current);
      if (on) hideControlsRef.current = setTimeout(() => setControlsOn(false), 2500);
    };
    const video = videoRef.current;
    const onBegin = () => {
      setFullscreen(true);
      setControlsOn(true);
    };
    const onEnd = () => setFullscreen(false);
    document.addEventListener("fullscreenchange", onChange);
    document.addEventListener("webkitfullscreenchange", onChange);
    video?.addEventListener("webkitbeginfullscreen", onBegin);
    video?.addEventListener("webkitendfullscreen", onEnd);
    return () => {
      document.removeEventListener("fullscreenchange", onChange);
      document.removeEventListener("webkitfullscreenchange", onChange);
      video?.removeEventListener("webkitbeginfullscreen", onBegin);
      video?.removeEventListener("webkitendfullscreen", onEnd);
      clearTimeout(hideControlsRef.current);
    };
  }, []);

  const revealControls = () => {
    setControlsOn(true);
    clearTimeout(hideControlsRef.current);
    hideControlsRef.current = setTimeout(() => setControlsOn(false), 2500);
  };

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return undefined;
    const player = createVideoPlayback(video, {
      onBuffer: (ranges) => {
        if (primedRef.current) return;
        setBuffered((prev) => {
          if (prev.length === ranges.length && prev.every((item, i) => item.start === ranges[i].start && item.end === ranges[i].end)) {
            return prev;
          }
          return ranges;
        });
      },
      onTime: (time, total) => {
        if (seekingRef.current || primedRef.current) return;
        const second = Math.floor(time);
        watchTimeRef.current = time;
        if (second !== shownSecondRef.current) {
          shownSecondRef.current = second;
          setCurrentTime(time);
          if (second > 0 && second % 10 === 0) rememberWatch(false);
        }
        if (total > 0 && total !== durationRef.current) {
          durationRef.current = total;
          setDuration(total);
        }
      },
      onEnded: () => {
        rememberWatch(true);
        setIsPlaying(false);
        setIsPaused(false);
      },
      onStall: (stalled) => setBuffering(stalled && !primedRef.current),
      onReady: ({ duration: total, warning: note }) => {
        if (primedRef.current) return;
        durationRef.current = total || 0;
        setDuration(total || 0);
        setWarning(note || "");
      },
      onError: (err) => {
        console.error("🎬 Video element error:", err?.message || err);
        if (primedRef.current) return;
        // Keep the place, so Play can pick the video up again from here.
        rememberWatch(false);
        setError(err?.message || "Playback failed");
        setIsPlaying(false);
        setIsPaused(false);
      },
    });
    playerRef.current = player;
    player.setVolume(volume);
    return () => {
      clearTimeout(tracksTimerRef.current);
      dropPrime();
      player.dispose();
      playerRef.current = null;
    };
  }, []);

  // deviceOnline is the control socket. The video comes over its own HTTP
  // requests, and the browser plays on from what it has downloaded and asks
  // again when the network returns. A socket that drops for a few seconds
  // must not end the movie, so nothing is stopped here.

  // Converted videos join the list as the server finishes them.
  useEffect(() => {
    if (!deviceOnline) return undefined;
    let cancelled = false;
    const root = videoRoot(config);
    const load = async () => {
      try {
        const { items } = await fetchVideos();
        if (cancelled) return;
        const ready = items
          .filter((item) => underRoot(item, root) && item.status === "ready")
          .sort(byShelfOrder(root));
        const listed = ready.map((item) => item.path).join("\n");
        if (listed !== listedRef.current) {
          listedRef.current = listed;
          setMovies(ready);
        }
      } catch (err) {
        if (!cancelled) console.warn("🎬 Error loading videos:", err.message || err);
      }
    };
    load();
    const timer = setInterval(load, REFRESH_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [deviceOnline, config?.videoDir, config?.movieDir]);

  const readTracks = async (path) => {
    setAudios([]);
    setSubs([]);
    setAudioIndex(0);
    setSubIndex(-1);
    tracksRef.current = { audios: [], subs: [], audioIndex: 0, subIndex: -1 };
    try {
      const tracks = await fetchVideoTracks(path);
      if (watchPathRef.current !== path) return;
      setAudios(tracks.audios);
      setSubs(tracks.subs);
      tracksRef.current = { audios: tracks.audios, subs: tracks.subs, audioIndex: 0, subIndex: -1 };
    } catch (err) {
      console.warn("🎬 Could not read tracks:", err?.message || err);
    }
  };

  const showSubtitle = (path, index) => {
    const track = tracksRef.current.subs.find((item) => item.index === index);
    playerRef.current?.setSubtitle(
      index < 0 || !path ? "" : videoSubtitleUrl(path, index),
      track?.label,
      track?.language
    );
  };

  const placePlayhead = (at) => {
    if (!(at > 0)) return;
    watchTimeRef.current = at;
    setCurrentTime(at);
    shownSecondRef.current = Math.floor(at);
  };

  // openMovie starts the file before any track probe. Audio and subtitle
  // menus fill in once the picture is already moving. autoplay calls play()
  // in this turn so the browser begins the download on the click.
  const openMovie = async (file, autoplay) => {
    const player = playerRef.current;
    if (!player || !file?.path) return;
    dropPrime();
    if (autoplay) {
      rememberWatch(false);
      const snapshot = videoSnapshot(file);
      if (snapshot) onUpdate?.(moduleKey, { lastVideo: snapshot });
    }
    watchPathRef.current = file.path;
    watchTimeRef.current = 0;
    const seq = ++seqRef.current;
    setCurrent(file);
    setError("");
    setWarning("");
    setOpening(true);
    setIsPlaying(false);
    setIsPaused(false);
    setCurrentTime(0);
    setBuffered([]);
    setDuration(0);
    durationRef.current = 0;
    shownSecondRef.current = -1;
    // The position in hand opens the video at once. When it is not recent,
    // the database has the last word: another device may have watched on.
    const hinted = peekResume(file.path, file);
    const fresh = hinted != null && resumeIsFresh(file.path);
    let at = hinted == null ? 0 : hinted;
    try {
      if (!autoplay && !fresh) {
        at = await resumeAt(file.path);
        if (seq !== seqRef.current) return;
      }
      if (autoplay) console.log("🎬 Playing:", file.path);
      openedAtRef.current = at;
      placePlayhead(at);
      const pending = autoplay
        ? player.playFrom(videoStreamUrl(file.path, 0, file.size), at)
        : player.load(videoStreamUrl(file.path, 0, file.size), at);
      if (autoplay && !fresh) {
        const started = at;
        const seeks = seekGenRef.current;
        resumeAt(file.path).then((serverAt) => {
          if (seq !== seqRef.current || seeks !== seekGenRef.current) return;
          if (Math.abs(serverAt - started) < 2) return;
          openedAtRef.current = serverAt;
          watchTimeRef.current = serverAt;
          setCurrentTime(serverAt);
          shownSecondRef.current = Math.floor(serverAt);
          player.seek(serverAt).catch(() => {});
        });
      }
      await pending;
      if (seq !== seqRef.current) return;
      if (autoplay) {
        setIsPaused(false);
        setIsPlaying(true);
      } else {
        player.pause();
        setIsPlaying(true);
        setIsPaused(true);
      }
      // The track list is an ffprobe of the same disk the movie is reading.
      // Give the opening pictures and the first seek that disk first.
      const tracksPath = file.path;
      clearTimeout(tracksTimerRef.current);
      tracksTimerRef.current = setTimeout(() => {
        if (seqRef.current === seq && watchPathRef.current === tracksPath) readTracks(tracksPath);
      }, 4000);
    } catch (err) {
      if (seq !== seqRef.current) return;
      console.error(autoplay ? "🎬 Playback failed:" : "🎬 Could not restore the video:", err);
      setError(err?.message || "Playback failed");
      setIsPlaying(false);
      setIsPaused(false);
    } finally {
      if (seq === seqRef.current) setOpening(false);
    }
  };

  const playMovie = (file) => openMovie(file, true);
  const restoreMovie = (file) => openMovie(file, false);

  const playMovieRef = useRef(playMovie);
  playMovieRef.current = playMovie;
  const restoreMovieRef = useRef(restoreMovie);
  restoreMovieRef.current = restoreMovie;

  useEffect(() => {
    if (!deviceOnline) return undefined;
    const play = (req) => {
      if (!req?.file) return;
      restoredRef.current = true;
      stageRef.current?.closest("[data-module-key]")?.scrollIntoView({
        behavior: "smooth",
        block: "nearest",
      });
      playMovieRef.current(req.file);
    };
    const waiting = takeVideoPlay();
    if (waiting) {
      play(waiting);
    } else if (!restoredRef.current) {
      restoredRef.current = true;
      const last = lastVideoRef.current;
      if (last?.path) restoreMovieRef.current(last);
    }
    const prime = (file) => {
      const player = playerRef.current;
      if (!player || !file?.path) return;
      const hinted = peekResume(file.path, file);
      if (!player.prime(videoStreamUrl(file.path, 0, file.size), hinted == null ? 0 : hinted)) return;
      // The element now holds the pressed file. Save where the video on
      // screen was paused, and stop following the element until the click.
      rememberWatch(false);
      watchPathRef.current = "";
      primedRef.current = true;
      clearTimeout(primeTimerRef.current);
      // A press that never became a click: put the video on screen back.
      primeTimerRef.current = setTimeout(() => {
        if (!primedRef.current) return;
        primedRef.current = false;
        const shown = currentRef.current;
        if (shown?.path) restoreMovieRef.current(shown);
        else playerRef.current?.stop();
      }, 1500);
    };
    const stopPrime = subscribeVideoPrime(prime);
    const stopPlay = subscribeVideoPlay(play);
    return () => {
      stopPrime();
      stopPlay();
    };
  }, [deviceOnline]);

  const chooseAudio = async (index) => {
    setAudioMenu(null);
    if (index === tracksRef.current.audioIndex) return;
    const player = playerRef.current;
    if (!player || !current?.path || primedRef.current) return;
    const track = tracksRef.current.audios.find((item) => item.index === index);
    const playsNatively = track?.codec === "aac" || track?.codec === "mp3";
    if (playsNatively && player.selectAudio(index)) {
      tracksRef.current.audioIndex = index;
      setAudioIndex(index);
      return;
    }
    const time = videoRef.current?.currentTime || 0;
    const playing = player.isPlaying();
    const paused = player.holding();
    const seq = ++seqRef.current;
    setOpening(true);
    setAudioIndex(index);
    tracksRef.current.audioIndex = index;
    try {
      await player.load(videoStreamUrl(current.path, index, current.size), time > 1 ? time : 0);
      if (seq !== seqRef.current) return;
      if (time > 1) {
        watchTimeRef.current = time;
        setCurrentTime(time);
        shownSecondRef.current = Math.floor(time);
      }
      showSubtitle(current.path, tracksRef.current.subIndex);
      if (playing) {
        await player.play();
        if (seq !== seqRef.current) return;
        setIsPlaying(true);
        setIsPaused(false);
      } else if (paused) {
        player.pause();
      }
    } catch (err) {
      if (seq !== seqRef.current) return;
      console.error("🎬 Could not switch audio:", err);
      setError(err?.message || "Could not switch audio");
    } finally {
      if (seq === seqRef.current) setOpening(false);
    }
  };

  const chooseSubtitle = (index) => {
    setSubMenu(null);
    tracksRef.current.subIndex = index;
    setSubIndex(index);
    showSubtitle(current?.path, index);
  };

  const handlePlayPause = () => {
    if (!current) {
      onOpenLibrary?.();
      return;
    }
    const player = playerRef.current;
    if (!player || opening) return;
    if (player.isPlaying()) {
      rememberWatch(false);
      player.pause();
      setIsPaused(true);
    } else if (watchPathRef.current !== current.path || error) {
      // The video finished, failed, or the element was handed to a pressed
      // row. Open it again so its position is followed and saved.
      playMovie(current);
    } else {
      setIsPaused(false);
      player.play().then(() => setIsPlaying(true));
    }
  };

  const handleStop = () => {
    const path = watchPathRef.current || (primedRef.current ? current?.path : "");
    dropPrime();
    watchPathRef.current = "";
    watchTimeRef.current = 0;
    clearWatchPosition(path);
    onUpdate?.(moduleKey, { lastVideo: null });
    seqRef.current += 1;
    playerRef.current?.stop();
    setIsPlaying(false);
    setIsPaused(false);
    setOpening(false);
    setBuffering(false);
    setError("");
    setCurrentTime(0);
    setBuffered([]);
    shownSecondRef.current = 0;
    setAudios([]);
    setSubs([]);
    setAudioIndex(0);
    setSubIndex(-1);
    tracksRef.current = { audios: [], subs: [], audioIndex: 0, subIndex: -1 };
    if (document.fullscreenElement || document.webkitFullscreenElement) {
      const exit = document.exitFullscreen || document.webkitExitFullscreen;
      exit?.call(document);
    }
    videoRef.current?.webkitExitFullscreen?.();
    onDelete?.(moduleKey);
  };

  const stepMovie = (delta) => {
    if (!movies.length) return;
    const next = currentIndex + delta;
    if (next < 0 || next >= movies.length) return;
    playMovie(movies[next]);
  };

  const handleSeek = (value) => {
    const player = playerRef.current;
    if (!player || !current || primedRef.current) {
      seekingRef.current = false;
      return;
    }
    seekingRef.current = true;
    const gen = ++seekGenRef.current;
    watchTimeRef.current = value;
    player.seek(value).then(() => {
      if (gen !== seekGenRef.current) return;
      seekingRef.current = false;
      setCurrentTime(value);
      shownSecondRef.current = Math.floor(value);
      openedAtRef.current = -1;
      rememberWatch(false);
    }).catch(() => {
      if (gen === seekGenRef.current) seekingRef.current = false;
    });
  };

  useEffect(() => {
    onVideoPlaybackChange?.({ isPlaying, isPaused });
  }, [isPlaying, isPaused, onVideoPlaybackChange]);

  useEffect(() => {
    const flush = () => rememberWatch(false);
    const onHide = () => {
      if (document.visibilityState === "hidden") flush();
    };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", flush);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", flush);
      clearTimeout(clickTimerRef.current);
      flush();
      onVideoPlaybackChange?.({ isPlaying: false, isPaused: false });
    };
  }, [onVideoPlaybackChange]);

  const handleFullscreen = () => {
    const stage = stageRef.current;
    const video = videoRef.current;
    if (!stage && !video) return;
    const active = document.fullscreenElement || document.webkitFullscreenElement;
    if (active || video?.webkitDisplayingFullscreen) {
      const exit = document.exitFullscreen || document.webkitExitFullscreen;
      const pending = exit?.call(document);
      if (pending?.catch) pending.catch(() => {});
      video?.webkitExitFullscreen?.();
      return;
    }
    // Phones reject fullscreen on a page element. The video's own request is
    // the one they accept, and iOS only provides the webkit method.
    const enterVideo = () => {
      if (!video) return;
      const request = video.requestFullscreen || video.webkitRequestFullscreen;
      let pending;
      try {
        pending = request?.call(video);
      } catch {
        pending = null;
      }
      if (pending?.catch) {
        pending.catch(() => video.webkitEnterFullscreen?.());
        return;
      }
      if (!request) video.webkitEnterFullscreen?.();
    };
    const request = stage?.requestFullscreen || stage?.webkitRequestFullscreen;
    let pending;
    try {
      pending = request?.call(stage);
    } catch {
      pending = null;
    }
    if (pending?.catch) {
      pending.catch(enterVideo);
      return;
    }
    if (!request) enterVideo();
  };

  const handleStageClick = () => {
    if (clickTimerRef.current) {
      clearTimeout(clickTimerRef.current);
      clickTimerRef.current = null;
      return;
    }
    clickTimerRef.current = setTimeout(() => {
      clickTimerRef.current = null;
      handlePlayPause();
    }, 280);
  };

  const handleStageDoubleClick = (event) => {
    event.preventDefault();
    event.stopPropagation();
    clearTimeout(clickTimerRef.current);
    clickTimerRef.current = null;
    handleFullscreen();
  };

  const playbackControls = (
    <Box
      data-no-dnd="true"
      onClick={(event) => event.stopPropagation()}
      sx={{
        display: "flex",
        flexDirection: "column",
        gap: 0.25,
        minWidth: 0,
        "& .MuiIconButton-root": { p: 0.75 },
        "& .MuiSvgIcon-root": { fontSize: 24 },
        "@container (max-width: 260px)": {
          "& .player-volume": { display: "none" },
          "& .MuiIconButton-root": { p: 0.25 },
          "& .MuiSvgIcon-root": { fontSize: 18 },
        },
      }}
    >
      <Box sx={{ display: "flex", alignItems: "center", gap: 0.75, minWidth: 0 }}>
        <Typography
          variant="caption"
          sx={{ flex: "0 0 auto", color: "common.white", fontSize: "0.8125rem", fontVariantNumeric: "tabular-nums" }}
        >
          {formatClock(currentTime)}
        </Typography>
        <Slider
          size="small"
          aria-label="Seek"
          min={0}
          max={duration > 0 ? duration : 0}
          step={0.1}
          value={Math.min(currentTime, duration || 0)}
          disabled={!current || duration <= 0}
          onChange={(_, value) => {
            seekingRef.current = true;
            setCurrentTime(value);
          }}
          onChangeCommitted={(_, value) => handleSeek(value)}
          sx={{
            flex: "1 1 auto",
            minWidth: 0,
            py: 0.5,
            mx: 0,
            "& .MuiSlider-rail": {
              opacity: 1,
              backgroundColor: "rgba(255,255,255,0.22)",
              backgroundImage: bufferRail(buffered, duration),
            },
          }}
        />
        <Typography
          variant="caption"
          sx={{ flex: "0 0 auto", color: "common.white", fontSize: "0.8125rem", fontVariantNumeric: "tabular-nums" }}
        >
          {formatClock(duration)}
        </Typography>
      </Box>
      <Box sx={{ display: "flex", alignItems: "center", gap: 0.25, minWidth: 0 }}>
        <Box sx={{ display: "flex", alignItems: "center", flex: "0 0 auto" }}>
          <Tooltip title="Previous">
            <span>
              <IconButton
                size="small"
                aria-label="Previous"
                onClick={() => stepMovie(-1)}
                disabled={currentIndex <= 0}
                sx={{ color: currentIndex <= 0 ? "text.disabled" : "primary.main" }}
              >
                <SkipPreviousIcon />
              </IconButton>
            </span>
          </Tooltip>
          <Tooltip title={isPlaying && !isPaused ? "Pause" : "Play"}>
            <span>
              <IconButton
                size="small"
                aria-label={isPlaying && !isPaused ? "Pause" : "Play"}
                onClick={handlePlayPause}
                sx={{ color: !current ? "text.disabled" : "primary.main" }}
              >
                {isPlaying && !isPaused ? <PauseIcon /> : <PlayArrowIcon />}
              </IconButton>
            </span>
          </Tooltip>
          <Tooltip title="Stop">
            <span>
              <IconButton
                size="small"
                aria-label="Stop"
                onClick={handleStop}
                disabled={!isPlaying}
                sx={{ color: !isPlaying ? "text.disabled" : "error.main" }}
              >
                <StopIcon />
              </IconButton>
            </span>
          </Tooltip>
          <Tooltip title="Next">
            <span>
              <IconButton
                size="small"
                aria-label="Next"
                onClick={() => stepMovie(1)}
                disabled={currentIndex < 0 || currentIndex >= movies.length - 1}
                sx={{
                  color:
                    currentIndex < 0 || currentIndex >= movies.length - 1
                      ? "text.disabled"
                      : "primary.main",
                }}
              >
                <SkipNextIcon />
              </IconButton>
            </span>
          </Tooltip>
        </Box>
        <Box
          className="player-volume"
          sx={{
            display: "flex",
            alignItems: "center",
            flex: "0 0 auto",
            width: 96,
            ml: "auto",
          }}
        >
          <VolumeUpIcon sx={{ fontSize: 18, color: "primary.main", mr: 0.5, flex: "0 0 auto" }} />
          <Slider
            size="small"
            aria-label="Volume"
            min={0}
            max={1}
            step={0.01}
            value={volume}
            onChange={(_, value) => {
              setVolume(value);
              playerRef.current?.setVolume(value);
            }}
            sx={{ width: 72, flex: "0 0 72px", py: 0.5, mx: 0 }}
          />
        </Box>
        {audios.length > 1 ? (
          <Tooltip title="Audio">
            <IconButton
              size="small"
              aria-label="Audio"
              onClick={(event) => setAudioMenu(event.currentTarget)}
              sx={{ color: "primary.main" }}
            >
              <AudiotrackIcon />
            </IconButton>
          </Tooltip>
        ) : null}
        {subs.length > 0 ? (
          <Tooltip title="Subtitles">
            <IconButton
              size="small"
              aria-label="Subtitles"
              onClick={(event) => setSubMenu(event.currentTarget)}
              sx={{ color: subIndex >= 0 ? "primary.main" : "common.white" }}
            >
              <ClosedCaptionIcon />
            </IconButton>
          </Tooltip>
        ) : null}
        <Tooltip title="Fullscreen" disableTouchListener>
          <IconButton
            size="small"
            aria-label="Fullscreen"
            onClick={handleFullscreen}
            sx={{ color: "primary.main", flex: "0 0 auto" }}
          >
            <FullscreenIcon />
          </IconButton>
        </Tooltip>
      </Box>
    </Box>
  );

  return (
    <>
      <Module
        onResize={(size) => onUpdate?.(moduleKey, resizedModule(size))}
        onToggleWide={() => onUpdate?.(moduleKey, { maximized: !config?.maximized })}
        moduleConfig={config}
        online={deviceOnline || isPlaying}
        playback={
          isPlaying ? (isPaused ? "paused" : "playing") : undefined
        }
        onDelete={() => onDelete?.(moduleKey)}
      >
        <InfoCard
          embedded
          fluid
          title={SECTIONS.movie.title}
          icon={SECTIONS.movie.icon}
        >
          <Box
            ref={stageRef}
            data-dnd-scroll="true"
            onClick={handleStageClick}
            onDoubleClick={handleStageDoubleClick}
            onMouseEnter={revealControls}
            onMouseMove={revealControls}
            onMouseLeave={() => {
              clearTimeout(hideControlsRef.current);
              setControlsOn(false);
            }}
            sx={{
              position: "relative",
              width: "100%",
              flex: "1 1 0",
              minHeight: 0,
              minWidth: 0,
              containerType: "size",
              bgcolor: "black",
              borderRadius: 1,
              overflow: "hidden",
              cursor: fullscreen && !controlsOn ? "none" : "pointer",
              "&:fullscreen": { borderRadius: 0 },
            }}
          >
            <video
              ref={videoRef}
              playsInline
              preload="metadata"
              style={{
                position: "absolute",
                inset: 0,
                width: "100%",
                height: "100%",
                objectFit: "contain",
                display: "block",
                // A hardware video plane ignores z-index. While this card is
                // behind another module, keep the frame in the page layer so
                // the selected card can cover it. Fullscreen still uses the
                // element itself, which leaves this filter behind.
                ...(front ? null : { filter: "saturate(1)" }),
              }}
            />
            {(opening || buffering || error || (!current && !opening)) && (
              <Box
                sx={{
                  position: "absolute",
                  inset: 0,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  px: 2,
                  textAlign: "center",
                  pointerEvents: "none",
                }}
              >
                {opening || (buffering && !error) ? (
                  <CircularProgress size={28} />
                ) : (
                  <Typography variant="body2" sx={{ color: error ? "error.main" : "grey.400" }}>
                    {error || "Choose a video"}
                  </Typography>
                )}
              </Box>
            )}
            <Box
              onClick={(event) => event.stopPropagation()}
              onDoubleClick={(event) => event.stopPropagation()}
              sx={{
                position: "absolute",
                left: 0,
                right: 0,
                bottom: 0,
                maxHeight: "100%",
                boxSizing: "border-box",
                overflow: "hidden",
                px: 1,
                pb: 0.5,
                background: "linear-gradient(transparent, rgba(0,0,0,0.78))",
                opacity: controlsOn ? 1 : 0,
                transition: "opacity 160ms ease",
                pointerEvents: controlsOn ? "auto" : "none",
                "@container (max-height: 150px)": {
                  "& .player-title": { display: "none" },
                  "& .MuiIconButton-root": { p: 0 },
                  "& .MuiSvgIcon-root": { fontSize: 16 },
                },
              }}
            >
              {current ? (
                <Typography
                  className="player-title"
                  variant="body2"
                  sx={{ color: "common.white", mb: 0.5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
                >
                  {movieLabel(current, videoRoot(config))}
                </Typography>
              ) : null}
              {playbackControls}
            </Box>
          </Box>

          {warning ? (
            <Typography variant="caption" color="warning.main" sx={{ mt: 0.5 }}>
              {warning}
            </Typography>
          ) : null}

        </InfoCard>
      </Module>
      <Menu anchorEl={audioMenu} open={Boolean(audioMenu)} onClose={() => setAudioMenu(null)}>
        {audios.map((track) => (
          <MenuItem key={track.index} selected={track.index === audioIndex} onClick={() => chooseAudio(track.index)}>
            {track.label}
          </MenuItem>
        ))}
      </Menu>
      <Menu anchorEl={subMenu} open={Boolean(subMenu)} onClose={() => setSubMenu(null)}>
        <MenuItem selected={subIndex < 0} onClick={() => chooseSubtitle(-1)}>
          Off
        </MenuItem>
        {subs.map((track) => (
          <MenuItem key={track.index} selected={track.index === subIndex} onClick={() => chooseSubtitle(track.index)}>
            {track.label}
          </MenuItem>
        ))}
      </Menu>
    </>
  );
}
