import React, { useEffect, useRef, useState } from "react";
import Module from "../Module";
import { resizedModule } from "../moduleConfig";
import InfoCard from "../../common/InfoCard";
import { SECTIONS } from "../../common/SectionTitle";
import { Box, Button, Checkbox, CircularProgress, FormControlLabel, ListItemIcon, Menu, MenuItem, Typography } from "@mui/material";
import AudiotrackRoundedIcon from "@mui/icons-material/AudiotrackRounded";
import AutorenewRoundedIcon from "@mui/icons-material/AutorenewRounded";
import CheckRoundedIcon from "@mui/icons-material/CheckRounded";
import ClosedCaptionRoundedIcon from "@mui/icons-material/ClosedCaptionRounded";
import ErrorOutlineRoundedIcon from "@mui/icons-material/ErrorOutlineRounded";
import Forward10RoundedIcon from "@mui/icons-material/Forward10Rounded";
import FullscreenExitRoundedIcon from "@mui/icons-material/FullscreenExitRounded";
import FullscreenRoundedIcon from "@mui/icons-material/FullscreenRounded";
import PauseRoundedIcon from "@mui/icons-material/PauseRounded";
import PictureInPictureAltRoundedIcon from "@mui/icons-material/PictureInPictureAltRounded";
import PlayArrowRoundedIcon from "@mui/icons-material/PlayArrowRounded";
import Replay10RoundedIcon from "@mui/icons-material/Replay10Rounded";
import ReplayRoundedIcon from "@mui/icons-material/ReplayRounded";
import SkipNextRoundedIcon from "@mui/icons-material/SkipNextRounded";
import SkipPreviousRoundedIcon from "@mui/icons-material/SkipPreviousRounded";
import StopRoundedIcon from "@mui/icons-material/StopRounded";
import TvRoundedIcon from "@mui/icons-material/TvRounded";
import VideoLibraryRoundedIcon from "@mui/icons-material/VideoLibraryRounded";
import { libraryLabel } from "../../../utils/files";
import {
  changesSentence,
  convertVideo,
  episodeCode,
  fetchVideoTracks,
  fetchVideos,
  keepsOriginal,
  rememberKeepOriginal,
  underRoot,
  videoRepackageUrl,
  videoStreamUrl,
  videoSubtitleUrl,
} from "../../../utils/videoLibrary";
import { createVideoPlayback } from "./videoPlayback";
import { bindMediaSession, describeMedia, setMediaPosition, setMediaState } from "./mediaSession";
import { posterSrc, stillArt } from "./libraryModel";
import { ControlButton, PlayerPortal, Scrubber, VolumeControl, formatClock } from "./PlayerControls";
import { subscribeVideoPlay, subscribeVideoPrime, takeVideoPlay } from "./videoPlayRequest";
import { markWatched, peekResume, resumeAt, resumeIsFresh, saveWatchPosition } from "../../../utils/watchProgress";
import { notify } from "../../../utils/notify";
import { setVideoOutput, tvControl, tvPlay, tvPress, useTvHost, useTvStatus, useVideoOutput } from "../../../utils/tv";
import TvStage from "../../tv/TvStage";
import { directFailed, planDirect } from "./directPlay";
import { openRemux } from "./remuxStream";
import { useIsAdmin } from "../../../utils/access";

const REFRESH_MS = 15000;
// While a video is being converted for this card, its progress is read
// this often.
const CONVERTING_MS = 3000;

function stripExtension(name) {
  return String(name || "").replace(/\.[^./]+$/, "");
}

function shelfTitle(file, root) {
  return file?.title || stripExtension(libraryLabel(file, root));
}

// The two lines over the picture: the show or movie, then the episode or year.
function titleParts(file, root) {
  const title = shelfTitle(file, root);
  const season = Number(file?.season) || 0;
  const episode = Number(file?.episode) || 0;
  if (season > 0 && episode > 0) {
    return { title, subtitle: [`S${season} · E${episode}`, file.episodeTitle].filter(Boolean).join(" · ") };
  }
  return { title, subtitle: file?.year ? String(file.year) : "" };
}

function sameShow(a, b, root) {
  if (!a || !b) return false;
  if (!(Number(a.season) > 0) || !(Number(b.season) > 0)) return false;
  return shelfTitle(a, root) === shelfTitle(b, root);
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

// mediaDescription is what the lock screen and the media keys' panel show:
// the episode with its show underneath, or the movie with its year.
function mediaDescription(file, root) {
  if (!file?.path) return null;
  const title = file.title || stripExtension(libraryLabel(file, root));
  const code = episodeCode(file);
  if (code) {
    const art = file.showPoster
      ? posterSrc(file.showPoster, file.showPosterStamp)
      : file.seasonPoster
        ? posterSrc(file.seasonPoster, file.seasonPosterStamp)
        : posterSrc(file.poster, file.posterStamp);
    return {
      title: file.episodeTitle ? `${code} · ${file.episodeTitle}` : code,
      subtitle: title,
      album: `Season ${Number(file.season) || 0}`,
      artwork: art,
    };
  }
  return {
    title,
    subtitle: file.year ? String(file.year) : "",
    album: "",
    artwork: posterSrc(file.poster, file.posterStamp),
  };
}

// The library keeps HEVC video as it is, because converting it on a
// Raspberry Pi takes hours. Chrome and Safari play it. A browser that has
// no HEVC decoder gets this instead of "format not supported".
const HEVC_HELP = "This browser can't play HEVC video. Chrome and Safari can, so try one of those!";

function canPlayHevc(tenBit) {
  const probe = document.createElement("video");
  const type = tenBit ? 'video/mp4; codecs="hvc1.2.4.L120.90"' : 'video/mp4; codecs="hvc1.1.6.L120.90"';
  return probe.canPlayType(type) !== "";
}

const SKIP_SECONDS = 10;
const VOLUME_STEP = 0.05;

// How long the "up next" card waits before it starts the next episode.
const UP_NEXT_SECONDS = 10;
const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];

const menuPaperSx = {
  minWidth: 180,
  bgcolor: "rgba(24, 24, 24, 0.96)",
  backgroundImage: "none",
  backdropFilter: "blur(12px)",
  border: "1px solid rgba(255,255,255,0.1)",
  borderRadius: 2,
  "& .MuiMenuItem-root": { fontSize: "0.875rem", minHeight: 36 },
};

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
    convert: Boolean(file.convert),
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
  const [muted, setMuted] = useState(false);
  const [error, setError] = useState("");
  const [warning, setWarning] = useState("");
  const [audios, setAudios] = useState([]);
  const [subs, setSubs] = useState([]);
  const [audioIndex, setAudioIndex] = useState(0);
  const [subIndex, setSubIndex] = useState(-1);
  const [audioMenu, setAudioMenu] = useState(null);
  const [subMenu, setSubMenu] = useState(null);
  const [speedMenu, setSpeedMenu] = useState(null);
  const [rate, setRate] = useState(1);
  const [scrubbing, setScrubbing] = useState(false);
  const [ended, setEnded] = useState(false);
  const [nextOff, setNextOff] = useState(false);
  const [nextIn, setNextIn] = useState(null);
  const [flash, setFlash] = useState(null);
  const [pip, setPip] = useState(false);
  const [sending, setSending] = useState(false);
  // A video that is in the library as it arrived plays on a TV, and has to
  // be converted before a browser can play it. The card holds such a video
  // and asks whether to convert it. Once that is done it plays. `from` is
  // its path now and `to` the one it will have.
  const [convertJob, setConvertJob] = useState(null);
  // Whether the conversion keeps the original beside the MP4, for the TV.
  const [keepOriginal, setKeepOriginal] = useState(keepsOriginal);
  // Converting changes the library, so it is an admin's to ask for.
  const isAdmin = useIsAdmin();
  // How far the conversion is: { status, progress }.
  const [convertView, setConvertView] = useState(null);
  const convertJobRef = useRef(null);
  convertJobRef.current = convertJob;
  // The screen plugged into the device, when it has one. While it plays a
  // video, this card plays nothing itself and is the TV's remote.
  const tv = useTvStatus();
  const tvMode = Boolean(tv?.available && tv.kind === "video" && tv.path);
  const tvPath = tvMode ? tv.path : "";
  // "Play on the TV" was pressed in this browser, and "Play here" has not
  // been since. Videos picked here go to the TV, also after it has stopped.
  const output = useVideoOutput();
  const castMode = output === "tv" && Boolean(tv?.available);
  // Either way the card shows the TV's side, and plays nothing itself.
  const remote = tvMode || castMode;
  const remoteRef = useRef(remote);
  remoteRef.current = remote;
  const tvModeRef = useRef(tvMode);
  tvModeRef.current = tvMode;
  const wasTvRef = useRef(false);
  const wasRemoteRef = useRef(false);
  // Where the TV was when it was last heard from, to carry on from here.
  const tvLastRef = useRef(null);
  if (tvMode) {
    tvLastRef.current = { path: tv.path, position: Number(tv.position) || 0, duration: Number(tv.duration) || 0 };
  }
  // "Play here" was pressed: when the TV lets go, the video plays in the card.
  const playHereRef = useRef(false);
  // A minimized player is out of sight, so the remote docked at the bottom
  // has the controls then.
  useTvHost(tvMode && !config?.minimized, "video");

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
  // The pointer is resting on the control bar, so the bar stays up.
  const holdControlsRef = useRef(false);
  const controlsVisibleRef = useRef(false);
  const tapRef = useRef({ touch: false, hidden: false });
  const flashSeqRef = useRef(0);
  const watchPathRef = useRef("");
  const watchTimeRef = useRef(0);
  const openedAtRef = useRef(-1);
  const restoredRef = useRef(false);
  const tracksRef = useRef({ audios: [], subs: [], audioIndex: 0, subIndex: -1 });
  const lastVideoRef = useRef(config?.lastVideo);
  lastVideoRef.current = config?.lastVideo;
  const currentRef = useRef(current);
  currentRef.current = current;
  const shownRef = useRef({});
  shownRef.current = { opening, buffering, error, isPlaying, isPaused, ended };
  // Pressing a library row starts that file in the element before the click
  // makes it the video on screen. Until then the element does not hold the
  // video the title and the clock describe, so nothing it reports is shown
  // or saved.
  const primedRef = useRef(false);
  // A video that has not been converted, played as it is: { path, plan }.
  // planning is the video whose tracks are being looked at for that, and
  // openCount tells a later choice from the one that started the look.
  const directRef = useRef(null);
  const planningRef = useRef("");
  const openCountRef = useRef(0);
  // The stream of a video the device repackages as it is watched, and the
  // sound track that stream carries.
  const remuxRef = useRef(null);
  const remuxAudioRef = useRef(-1);
  const dropRemux = () => {
    remuxRef.current?.dispose();
    remuxRef.current = null;
  };
  const primeTimerRef = useRef(0);
  const dropPrime = () => {
    primedRef.current = false;
    clearTimeout(primeTimerRef.current);
  };

  const rememberWatch = (finished) => {
    const path = watchPathRef.current;
    if (!path) return;
    if (finished) {
      // It played to its end.
      markWatched(path);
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

  const armHideControls = () => {
    clearTimeout(hideControlsRef.current);
    hideControlsRef.current = setTimeout(() => {
      if (holdControlsRef.current) {
        armHideControls();
        return;
      }
      setControlsOn(false);
    }, 2500);
  };

  // explainFailure looks at what the failed video holds. When the picture is
  // HEVC and this browser cannot decode it, the message says so.
  const explainFailure = async (path) => {
    if (!path) return;
    try {
      const tracks = await fetchVideoTracks(path);
      if (currentRef.current?.path !== path) return;
      if (tracks.video?.codec === "hevc" && !canPlayHevc(tracks.video.tenBit)) setError(HEVC_HELP);
    } catch {
      // The first message stays.
    }
  };

  const revealControls = () => {
    setControlsOn(true);
    armHideControls();
  };

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return undefined;
    const onEnter = () => setPip(true);
    const onLeave = () => setPip(false);
    video.addEventListener("enterpictureinpicture", onEnter);
    video.addEventListener("leavepictureinpicture", onLeave);
    return () => {
      video.removeEventListener("enterpictureinpicture", onEnter);
      video.removeEventListener("leavepictureinpicture", onLeave);
    };
  }, []);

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
        setEnded(true);
      },
      onStall: (stalled) => setBuffering(stalled && !primedRef.current),
      // The picture is moving. Nothing that says otherwise is true any more:
      // not a spinner, not an error, not a paused button.
      onMoving: () => {
        if (primedRef.current || !currentRef.current) return;
        const shown = shownRef.current;
        if (shown.opening) setOpening(false);
        if (shown.buffering) setBuffering(false);
        if (shown.error) setError("");
        if (shown.ended) setEnded(false);
        if (!shown.isPlaying) setIsPlaying(true);
        if (shown.isPaused) setIsPaused(false);
      },
      // Play or pause from the phone's own player or the lock screen.
      onPlayState: (on) => {
        if (primedRef.current || !currentRef.current) return;
        const shown = shownRef.current;
        if (on) {
          if (shown.ended) setEnded(false);
          if (!shown.isPlaying) setIsPlaying(true);
          if (shown.isPaused) setIsPaused(false);
          return;
        }
        if (shown.isPlaying && !shown.isPaused) {
          rememberWatch(false);
          setIsPaused(true);
        }
      },
      onReady: ({ duration: total, warning: note }) => {
        if (primedRef.current) return;
        durationRef.current = total || 0;
        setDuration(total || 0);
        setWarning(note || "");
      },
      onError: (err) => {
        console.error("🎬 Video element error:", err?.message || err);
        if (primedRef.current) return;
        // A video played as it is that the browser turned down after all:
        // it is offered for converting instead.
        const shown = currentRef.current;
        if (shown?.path && directRef.current?.path === shown.path) {
          failDirectRef.current(shown, true);
          return;
        }
        // Keep the place, so Play can pick the video up again from here.
        const failed = watchPathRef.current || currentRef.current?.path;
        rememberWatch(false);
        setError(err?.message || "Playback failed");
        setIsPlaying(false);
        setIsPaused(false);
        explainFailure(failed);
      },
    });
    playerRef.current = player;
    player.setVolume(volume);
    return () => {
      clearTimeout(tracksTimerRef.current);
      dropPrime();
      dropRemux();
      player.dispose();
      playerRef.current = null;
    };
  }, []);

  // deviceOnline is whether the server answered its last check. The video
  // comes over its own HTTP requests, and the browser plays on from what it
  // has downloaded and asks again when the network returns. A check that
  // fails for a few seconds must not end the movie, so nothing is stopped
  // here.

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
        const listed = ready.map((item) => (item.convert ? `${item.path}\t` : item.path)).join("\n");
        if (listed !== listedRef.current) {
          listedRef.current = listed;
          setMovies(ready);
        }
        followConvert(items, ready);
      } catch (err) {
        if (!cancelled) console.warn("🎬 Error loading videos:", err.message || err);
      }
    };
    load();
    const timer = setInterval(load, convertJob ? CONVERTING_MS : REFRESH_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [deviceOnline, config?.videoDir, config?.movieDir, Boolean(convertJob)]);

  const readTracks = async (path) => {
    setAudios([]);
    setSubs([]);
    setAudioIndex(0);
    setSubIndex(-1);
    tracksRef.current = { audios: [], subs: [], audioIndex: 0, subIndex: -1 };
    try {
      const tracks = await fetchVideoTracks(path);
      if (watchPathRef.current !== path) return;
      // A file played as it is has the sound it came with. A repackaged
      // one has whichever sound the device is asked for.
      const direct = directRef.current?.path === path ? directRef.current.plan : null;
      const audioAt = direct?.mode === "remux" ? Math.max(0, remuxAudioRef.current) : 0;
      setAudios(direct?.mode === "file" ? [] : tracks.audios);
      setAudioIndex(audioAt);
      setSubs(tracks.subs);
      tracksRef.current = { audios: tracks.audios, subs: tracks.subs, audioIndex: audioAt, subIndex: -1 };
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
    const opening = ++openCountRef.current;
    let direct = null;
    if (file.convert) {
      // Not converted. This browser may play it as it is; if not, the card
      // asks before anything is converted.
      planningRef.current = file.path;
      direct = await planDirect(file);
      if (planningRef.current === file.path) planningRef.current = "";
      if (opening !== openCountRef.current) return;
      if (!direct) {
        holdForConvert(file, autoplay);
        return;
      }
    }
    dropRemux();
    directRef.current = direct ? { path: file.path, plan: direct } : null;
    if (convertJobRef.current) {
      setConvertJob(null);
      setConvertView(null);
    }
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
    setEnded(false);
    setNextOff(false);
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
      let url = direct ? direct.url : videoStreamUrl(file.path, 0, file.size);
      if (direct?.mode === "remux") {
        remuxAudioRef.current = direct.audio;
        const stream = openRemux(videoRef.current, {
          urlAt: (seconds) => videoRepackageUrl(file.path, seconds, remuxAudioRef.current),
          duration: direct.duration,
          mime: direct.mime,
          at,
          onError: (err) => remuxFailedRef.current(file, stream, err),
        });
        remuxRef.current = stream;
        url = stream.url;
      }
      const pending = autoplay ? player.playFrom(url, at) : player.load(url, at);
      if (!autoplay) {
        // A phone loads nothing until play is tapped, so waiting here for
        // the first frame would hold a spinner, and block Play, for good.
        // The video is on screen and paused now; the frame follows.
        setOpening(false);
        setIsPlaying(true);
        setIsPaused(true);
      }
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
      // Opened, but with no picture: the browser plays the file and not its
      // video. That is no way to watch it.
      if (direct && videoRef.current && videoRef.current.readyState >= 1 && !videoRef.current.videoWidth) {
        failDirect(file, autoplay);
        return;
      }
      if (autoplay) {
        setIsPaused(false);
        setIsPlaying(true);
      } else if (!player.wantsPlay()) {
        // Play may have been pressed while the frame was loading, here or in
        // the phone's own full screen player. That play stands.
        player.pause();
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
      // Replaced by another file, or a pause came before the first frame.
      // Neither is a failure.
      if (err?.superseded || err?.name === "AbortError") {
        const video = videoRef.current;
        if (!primedRef.current && video && !video.error) {
          setIsPlaying(true);
          setIsPaused(video.paused);
        }
        return;
      }
      // The browser wants a tap before it plays. The video waits, paused.
      if (err?.name === "NotAllowedError") {
        setIsPlaying(true);
        setIsPaused(true);
        return;
      }
      if (direct) {
        console.warn("🎬 This browser cannot play the video as it is:", err?.message || err);
        failDirect(file, autoplay);
        return;
      }
      console.error(autoplay ? "🎬 Playback failed:" : "🎬 Could not restore the video:", err);
      setError(err?.message || "Playback failed");
      setIsPlaying(false);
      setIsPaused(false);
      explainFailure(file.path);
    } finally {
      if (seq === seqRef.current) setOpening(false);
    }
  };

  const playMovie = (file) => openMovie(file, true);
  const restoreMovie = (file) => openMovie(file, false);

  // failDirect gives up on the way this browser was playing a video that
  // has not been converted. The next way is tried; when none is left the
  // video is offered for converting.
  const failDirect = (file, picked) => {
    directFailed(file.path);
    directRef.current = null;
    dropRemux();
    openMovieRef.current(file, picked);
  };
  const failDirectRef = useRef(failDirect);
  failDirectRef.current = failDirect;

  // remuxFailed is told when a repackaged video could not be read. One the
  // device cannot repackage is offered for converting. One that only
  // stopped arriving keeps its place, and Play opens it again.
  const remuxFailed = (file, stream, err) => {
    if (remuxRef.current !== stream) return;
    console.warn("🎬 The repackaged video stopped:", err?.message || err);
    if (err?.needsConvert) {
      failDirect(file, true);
      return;
    }
    rememberWatch(false);
    dropRemux();
    seqRef.current += 1;
    setError(err?.message || "The video stopped downloading.");
    setOpening(false);
    setBuffering(false);
    setIsPlaying(false);
    setIsPaused(false);
  };
  const remuxFailedRef = useRef(remuxFailed);
  remuxFailedRef.current = remuxFailed;

  // askConvert has the device convert the video the card holds. It is
  // called when "Convert" is pressed, and never by itself.
  const askConvert = async (path) => {
    const mine = (job) => job && job.from === path;
    setConvertJob((job) => (mine(job) ? { ...job, asked: true, error: "" } : job));
    try {
      rememberKeepOriginal(keepOriginal);
      const to = await convertVideo(path, keepOriginal);
      setConvertJob((job) => (mine(job) ? { ...job, to, asked: true } : job));
    } catch (err) {
      const error = err?.message || "The video could not be queued for converting";
      setConvertJob((job) => (mine(job) ? { ...job, asked: false, error } : job));
    }
  };

  // holdForConvert puts a video on the card that this browser cannot play
  // yet, with the question whether to convert it. `picked` says the video
  // was chosen just now, and not only put back as the last one watched.
  const holdForConvert = (file, picked) => {
    releaseToTv();
    setCurrent(file);
    if (picked) {
      const snapshot = videoSnapshot(file);
      if (snapshot) onUpdate?.(moduleKey, { lastVideo: snapshot });
    }
    if (convertJobRef.current?.from !== file.path) {
      setConvertJob({ from: file.path, to: "", asked: false, error: "" });
      setConvertView(null);
    }
  };

  // followConvert reads from the library list how the conversion is going,
  // and plays the video when it is done. `items` is every video and `ready`
  // the ones this card lists.
  const followConvert = (items, ready) => {
    const job = convertJobRef.current;
    const shown = currentRef.current;
    if (!job) {
      // The video on the card turns out to be one a browser cannot play:
      // the page was opened with it, before the list was read.
      const item = shown && !remoteRef.current ? ready.find((entry) => entry.path === shown.path) : null;
      // One that is playing as it is, or being looked at for that, is not.
      const direct = directRef.current?.path === item?.path || planningRef.current === item?.path;
      if (item?.convert && !direct) holdForConvertRef.current(item, false);
      return;
    }
    const done = job.to ? items.find((item) => item.path === job.to && item.status === "ready" && !item.convert) : null;
    if (done) {
      setConvertJob(null);
      setConvertView(null);
      if (!remoteRef.current && shown?.path === job.from) playMovieRef.current(done);
      return;
    }
    const source = items.find((item) => item.path === job.from);
    if (!source) return;
    if (job.asked && job.to && source.status === "ready" && source.convert && source.error) {
      setConvertJob({ ...job, asked: false, error: source.error });
      return;
    }
    setConvertView({ status: source.status, progress: Number(source.progress) || 0 });
  };
  const holdForConvertRef = useRef(holdForConvert);
  holdForConvertRef.current = holdForConvert;

  const playMovieRef = useRef(playMovie);
  playMovieRef.current = playMovie;
  const openMovieRef = useRef(openMovie);
  openMovieRef.current = openMovie;
  const restoreMovieRef = useRef(restoreMovie);
  restoreMovieRef.current = restoreMovie;

  // castToTv plays a video on the screen plugged into the device. The other
  // episodes of a show go along, so the TV carries on with the next one by
  // itself.
  const castToTv = async (file, position) => {
    if (!file?.path) return false;
    const shelf = videoRoot(config);
    setSending(true);
    try {
      // A card that has just opened has not read the library yet.
      let shelved = movies;
      if (!shelved.length) {
        try {
          const { items } = await fetchVideos();
          shelved = items.filter((item) => underRoot(item, shelf) && item.status === "ready").sort(byShelfOrder(shelf));
        } catch {
          shelved = [];
        }
      }
      const here = shelved.find((item) => item.path === file.path) || file;
      const show = shelved.filter((item) => item.path === file.path || sameShow(item, here, shelf));
      const paths = show.some((item) => item.path === file.path) ? show.map((item) => item.path) : [file.path];
      await tvPlay({ kind: "video", paths, index: Math.max(0, paths.indexOf(file.path)), position: position > 0 ? position : 0 });
      return true;
    } catch (err) {
      notify(err?.message || "Could not play on the TV", { severity: "error", title: "TV" });
      return false;
    } finally {
      setSending(false);
    }
  };

  // A video picked while the card shows the TV's side goes to the TV, from
  // where it was left. Picking the one that is already there changes nothing.
  const pickForTv = async (file) => {
    if (!file?.path || tvLastRef.current?.path === file.path) return;
    const snapshot = videoSnapshot(file);
    if (snapshot) onUpdate?.(moduleKey, { lastVideo: snapshot });
    setCurrent(file);
    const hinted = peekResume(file.path, file);
    const at = hinted != null && resumeIsFresh(file.path) ? hinted : await resumeAt(file.path);
    castToTvRef.current(file, at);
  };
  const castToTvRef = useRef(castToTv);
  castToTvRef.current = castToTv;
  const pickForTvRef = useRef(pickForTv);
  pickForTvRef.current = pickForTv;

  // The TV took a video, from this card or from another device. Whatever
  // was playing here stops, and the element lets go of its file.
  const releaseToTv = () => {
    dropRemux();
    directRef.current = null;
    if (watchPathRef.current && !primedRef.current && playerRef.current?.isPlaying()) rememberWatch(false);
    dropPrime();
    watchPathRef.current = "";
    seqRef.current += 1;
    clearTimeout(tracksTimerRef.current);
    playerRef.current?.stop();
    setIsPlaying(false);
    setIsPaused(false);
    setOpening(false);
    setBuffering(false);
    setError("");
    setWarning("");
    setEnded(false);
    setBuffered([]);
    setDuration(0);
    durationRef.current = 0;
    if (document.fullscreenElement || document.webkitFullscreenElement) {
      const exit = document.exitFullscreen || document.webkitExitFullscreen;
      const pending = exit?.call(document);
      if (pending?.catch) pending.catch(() => {});
    }
    videoRef.current?.webkitExitFullscreen?.();
    if (document.pictureInPictureElement) document.exitPictureInPicture?.().catch(() => {});
  };

  // The TV stopped. This browser takes note of the place it got to, so the
  // video carries on from there wherever it is played next.
  useEffect(() => {
    if (tvMode === wasTvRef.current) return;
    wasTvRef.current = tvMode;
    if (tvMode) return;
    const last = tvLastRef.current;
    tvLastRef.current = null;
    if (last?.path) saveWatchPosition(last.path, last.position, last.duration);
  }, [tvMode]);

  // The card goes over to the TV's side, or comes back from it. Coming
  // back, its video is in the card again: paused, or playing when "Play
  // here" asked for that.
  useEffect(() => {
    if (remote === wasRemoteRef.current) return;
    wasRemoteRef.current = remote;
    if (remote) {
      releaseToTv();
      return;
    }
    const here = playHereRef.current;
    playHereRef.current = false;
    const file = currentRef.current;
    if (!file?.path) return;
    if (here) playMovieRef.current(file);
    else restoreMovieRef.current(file);
  }, [remote]);

  // The card names the video that is on the TV, which moves on by itself
  // from one episode to the next.
  useEffect(() => {
    if (!tvPath || currentRef.current?.path === tvPath) return;
    const file = movies.find((item) => item.path === tvPath);
    if (!file) return;
    setCurrent(file);
    const snapshot = videoSnapshot(file);
    if (snapshot) onUpdate?.(moduleKey, { lastVideo: snapshot });
  }, [tvPath, movies]);

  // "Play here": videos play in this browser again, starting with the one
  // on the TV, from the place the TV got to.
  const playHere = async () => {
    playHereRef.current = true;
    setVideoOutput("here");
    if (!tvModeRef.current) return;
    try {
      await tvControl("stop");
    } catch (err) {
      playHereRef.current = false;
      notify(err?.message || "The TV could not do that", { severity: "error", title: "TV" });
    }
  };

  useEffect(() => {
    if (!deviceOnline) return undefined;
    const play = (req) => {
      if (!req?.file) return;
      restoredRef.current = true;
      stageRef.current?.closest("[data-module-key]")?.scrollIntoView({
        behavior: "smooth",
        block: "nearest",
      });
      if (remoteRef.current) pickForTvRef.current(req.file);
      else playMovieRef.current(req.file);
    };
    const waiting = takeVideoPlay();
    if (waiting) {
      play(waiting);
    } else if (!restoredRef.current) {
      restoredRef.current = true;
      const last = lastVideoRef.current;
      // On the TV's side the card only names the video. It loads nothing.
      if (last?.path && remoteRef.current) setCurrent(last);
      else if (last?.path) restoreMovieRef.current(last);
    }
    const prime = (file) => {
      const player = playerRef.current;
      if (!player || !file?.path || file.convert || remoteRef.current) return;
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
    // A repackaged video is asked for again, from here, with the other sound.
    if (remuxRef.current && directRef.current?.path === current.path) {
      remuxAudioRef.current = index;
      tracksRef.current.audioIndex = index;
      setAudioIndex(index);
      remuxRef.current.reload();
      return;
    }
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
      player
        .play()
        .then(() => setIsPlaying(true))
        .catch((err) => {
          if (err?.name === "AbortError" || err?.name === "NotAllowedError") {
            setIsPaused(Boolean(videoRef.current?.paused));
            return;
          }
          console.error("🎬 Playback failed:", err);
          setError(err?.message || "Playback failed");
          setIsPlaying(false);
          setIsPaused(false);
        });
    }
  };

  const handleStop = () => {
    dropRemux();
    directRef.current = null;
    // Stop closes the player. Where the video was left is kept, so it is
    // still under "Continue watching".
    if (!primedRef.current) rememberWatch(false);
    dropPrime();
    watchPathRef.current = "";
    watchTimeRef.current = 0;
    onUpdate?.(moduleKey, { lastVideo: null });
    seqRef.current += 1;
    playerRef.current?.stop();
    setIsPlaying(false);
    setIsPaused(false);
    setOpening(false);
    setBuffering(false);
    setError("");
    setEnded(false);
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

  const seekBy = (delta) => {
    const total = durationRef.current;
    if (!current || !(total > 0) || primedRef.current) return;
    const target = Math.max(0, Math.min(total, watchTimeRef.current + delta));
    setCurrentTime(target);
    handleSeek(target);
    flashSeqRef.current += 1;
    setFlash({ id: flashSeqRef.current, back: delta < 0 });
  };

  const applyVolume = (value) => {
    const next = Math.max(0, Math.min(1, Number(value) || 0));
    setVolume(next);
    playerRef.current?.setVolume(next);
    if (next > 0 && muted) {
      setMuted(false);
      playerRef.current?.setMuted(false);
    }
  };

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    playerRef.current?.setMuted(next);
  };

  // sendToTv plays this video on the screen plugged into the device, from
  // where it is here. It is paused here at once, so the two do not play
  // over each other, and the card becomes the TV's remote when the TV has it.
  const sendToTv = async () => {
    if (!current?.path || sending) return;
    const player = playerRef.current;
    const path = current.path;
    const followed = watchPathRef.current === path && !primedRef.current;
    const position = followed ? watchTimeRef.current : peekResume(path, current) || 0;
    if (followed && player?.isPlaying()) {
      rememberWatch(false);
      player.pause();
      setIsPaused(true);
    }
    if (await castToTv(current, position)) setVideoOutput("tv");
  };

  // The TV is idle and videos go to it: Play sends the card's video there.
  const castCurrent = () => {
    if (!current?.path) {
      onOpenLibrary?.();
      return;
    }
    if (!sending) pickForTv(current);
  };

  // The default rate is what the element goes back to when it opens the
  // next file, so the chosen speed carries over to the next episode.
  const chooseRate = (value) => {
    setSpeedMenu(null);
    setRate(value);
    const video = videoRef.current;
    if (!video) return;
    video.defaultPlaybackRate = value;
    video.playbackRate = value;
  };

  const pipSupported = typeof document !== "undefined" && Boolean(document.pictureInPictureEnabled);
  const togglePip = () => {
    const video = videoRef.current;
    if (!video) return;
    const pending = document.pictureInPictureElement
      ? document.exitPictureInPicture?.()
      : video.requestPictureInPicture?.();
    if (pending?.catch) pending.catch((err) => console.warn("🎬 Picture in picture:", err?.message || err));
  };

  // The system's controls and the keyboard reach the newest handlers
  // through this, so they are connected once and not on every render.
  // While the TV has the video they steer the TV, and must not start it here.
  const controlsRef = useRef({});
  controlsRef.current = remote && !tvMode
    ? { play: castCurrent, pause: () => {}, step: () => {}, seekBy: () => {}, seekTo: () => {} }
    : tvMode
    ? {
        play: () => tvPress("resume"),
        pause: () => tvPress("pause"),
        step: (delta) => tvPress(delta > 0 ? "next" : "previous"),
        seekBy: (delta) => tvPress("seek", Math.max(0, (Number(tv.position) || 0) + delta)),
        seekTo: (seconds) => tvPress("seek", seconds),
      }
    : {
        play: () => {
          if (!playerRef.current?.isPlaying()) handlePlayPause();
        },
        pause: () => {
          if (playerRef.current?.isPlaying()) handlePlayPause();
        },
        step: stepMovie,
        seekBy,
        seekTo: handleSeek,
      };

  useEffect(() => {
    const open = () => Boolean(currentRef.current);
    const release = bindMediaSession({
      play: () => {
        if (open()) controlsRef.current.play();
      },
      pause: () => {
        if (open()) controlsRef.current.pause();
      },
      seekbackward: (details) => controlsRef.current.seekBy(-(details?.seekOffset || SKIP_SECONDS)),
      seekforward: (details) => controlsRef.current.seekBy(details?.seekOffset || SKIP_SECONDS),
      seekto: (details) => {
        if (open() && Number.isFinite(details?.seekTime)) controlsRef.current.seekTo(details.seekTime);
      },
      previoustrack: () => controlsRef.current.step(-1),
      nexttrack: () => controlsRef.current.step(1),
    });
    return () => {
      release();
      describeMedia(null);
      setMediaState("none");
      setMediaPosition(0, 0);
    };
  }, []);

  // The saved last video has no poster. The library's copy of it does.
  const listedFile = current ? movies.find((file) => file.path === current.path) || current : null;
  const mediaInfo = mediaDescription(listedFile, videoRoot(config));
  const mediaKey = mediaInfo ? [mediaInfo.title, mediaInfo.subtitle, mediaInfo.album, mediaInfo.artwork].join("\n") : "";
  useEffect(() => {
    describeMedia(mediaKey ? mediaInfo : null);
  }, [mediaKey]);

  useEffect(() => {
    setMediaState(isPlaying ? (isPaused ? "paused" : "playing") : "none");
  }, [isPlaying, isPaused]);

  useEffect(() => {
    setMediaPosition(isPlaying ? duration : 0, currentTime);
  }, [isPlaying, duration, currentTime]);

  // When an episode ends and the next one of the same show is on the shelf,
  // a card counts down and then plays it. A movie, or the last episode,
  // just stops.
  const root = videoRoot(config);
  const nextFile = currentIndex >= 0 && currentIndex < movies.length - 1 ? movies[currentIndex + 1] : null;
  const nextEpisode = sameShow(listedFile, nextFile, root) ? nextFile : null;
  const upNext = ended && !nextOff && !remote ? nextEpisode : null;
  const upNextRef = useRef(upNext);
  upNextRef.current = upNext;
  const upNextPath = upNext?.path || "";
  useEffect(() => {
    if (!upNextPath) return undefined;
    setNextIn(UP_NEXT_SECONDS);
    const timer = setInterval(() => setNextIn((left) => (left > 0 ? left - 1 : 0)), 1000);
    return () => {
      clearInterval(timer);
      setNextIn(null);
    };
  }, [upNextPath]);
  useEffect(() => {
    if (nextIn !== 0 || !upNextRef.current) return;
    playMovieRef.current(upNextRef.current);
  }, [nextIn]);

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
      // The native player can refuse, for one, before the video has loaded.
      const native = () => {
        try {
          video.webkitEnterFullscreen?.();
        } catch (err) {
          console.warn("🎬 Full screen:", err?.message || err);
        }
      };
      if (pending?.catch) {
        pending.catch(native);
        return;
      }
      if (!request) native();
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
    if (remote) return;
    // On a touch screen the first tap on a playing video brings the
    // controls up. The next tap pauses.
    if (tapRef.current.touch && tapRef.current.hidden && current) {
      tapRef.current = { touch: true, hidden: false };
      revealControls();
      return;
    }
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
    if (remote) return;
    clearTimeout(clickTimerRef.current);
    clickTimerRef.current = null;
    handleFullscreen();
  };

  // While the TV has the video, the same keys steer the TV.
  const handleTvKey = (event, target) => {
    const total = Number(tv?.duration) || 0;
    const skip = (delta) => {
      if (tvMode && total > 0) tvPress("seek", Math.max(0, Math.min(total, (Number(tv.position) || 0) + delta)));
    };
    // With nothing on the TV yet, Play sends the card's video there.
    const toggle = () => (tvMode ? tvPress("toggle") : castCurrent());
    switch (event.key) {
      case " ":
      case "Spacebar":
        if (target?.closest("button, a, [role='button']")) return;
        toggle();
        break;
      case "k":
      case "K":
        toggle();
        break;
      case "ArrowLeft":
      case "j":
      case "J":
        skip(-SKIP_SECONDS);
        break;
      case "ArrowRight":
      case "l":
      case "L":
        skip(SKIP_SECONDS);
        break;
      case "m":
      case "M":
        if (tvMode) tvPress("mute", !tv?.muted);
        break;
      default:
        return;
    }
    event.preventDefault();
  };

  // Space or K plays and pauses, the arrows skip and change the volume,
  // M mutes and F fills the screen. A key pressed in a slider or a text box
  // belongs to that control.
  const handleStageKey = (event) => {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest("input, textarea, select, [role='slider'], .MuiSlider-root")) return;
    if (remote) {
      handleTvKey(event, target);
      return;
    }
    switch (event.key) {
      case " ":
      case "Spacebar":
        // On a button, Space presses that button.
        if (target?.closest("button, a, [role='button']")) return;
        handlePlayPause();
        break;
      case "k":
      case "K":
        handlePlayPause();
        break;
      case "ArrowLeft":
      case "j":
      case "J":
        seekBy(-SKIP_SECONDS);
        break;
      case "ArrowRight":
      case "l":
      case "L":
        seekBy(SKIP_SECONDS);
        break;
      case "ArrowUp":
        applyVolume(volume + VOLUME_STEP);
        break;
      case "ArrowDown":
        applyVolume(volume - VOLUME_STEP);
        break;
      case "m":
      case "M":
        toggleMute();
        break;
      case "f":
      case "F":
        handleFullscreen();
        break;
      default:
        return;
    }
    event.preventDefault();
    revealControls();
  };

  const playing = isPlaying && !isPaused;
  // What the TV plays, as the library lists it.
  // What the TV plays, as the library lists it. With the TV idle, the
  // video the card would send there.
  const tvFile = tvMode
    ? movies.find((file) => file.path === tvPath) || (current?.path === tvPath ? current : null)
    : remote
    ? listedFile
    : null;
  const tvParts = !remote
    ? null
    : tvFile
    ? titleParts(tvFile, root)
    : tvMode
    ? { title: stripExtension(tvPath.split("/").pop()), subtitle: "" }
    : { title: "Nothing playing", subtitle: "Pick something from your library" };
  // An episode's own frame, or the film's poster.
  const tvStill = tvFile ? stillArt(tvFile) : null;
  const tvArt = tvStill?.path ? posterSrc(tvStill.path, tvStill.stamp) : "";
  const seekable = Boolean(current) && duration > 0;
  const menuOpen = Boolean(audioMenu || subMenu || speedMenu);
  // The controls stay up while the video is not moving, a menu is open, or
  // the bar is being dragged. While it plays they hide after a moment.
  const controlsVisible = Boolean(current) && !remote && (controlsOn || !playing || menuOpen || scrubbing);
  controlsVisibleRef.current = controlsVisible;
  const parts = current ? titleParts(listedFile || current, root) : null;
  // What the card says about the video it holds for converting.
  const converting = (() => {
    if (!convertJob) return null;
    const changes = changesSentence(listedFile?.changes || current?.changes);
    if (convertJob.error) return { busy: false, percent: 0, title: "Hmm, this one wouldn't convert", hint: convertJob.error };
    if (!convertJob.asked && !isAdmin) {
      return {
        busy: false,
        percent: 0,
        title: "This one needs converting before it plays here",
        hint: "Your TV can play it right now. An admin can convert it for browsers.",
      };
    }
    if (!convertJob.asked) {
      return {
        busy: false,
        percent: 0,
        title: "Convert this one for the browser?",
        hint: changes
          ? `Your TV can play it right now. For browsers it needs a quick touch-up: ${changes}.`
          : "Your TV can play it right now. Browsers need it converted first.",
      };
    }
    const status = convertView?.status;
    const percent = Math.round(Math.max(0, Math.min(1, convertView?.progress || 0)) * 100);
    const hint = "It'll start playing right here when it's done.";
    if (status === "converting") return { busy: true, percent, title: `Converting ${percent}%`, hint };
    if (status === "paused") return { busy: true, percent, title: "Taking a short break", hint: "Another video jumped ahead in line." };
    return { busy: true, percent: 0, title: "Waiting in line to convert", hint };
  })();
  const nextLabel = nextEpisode ? `Next: S${Number(nextEpisode.season)} · E${Number(nextEpisode.episode)}` : "Next";

  const playbackControls = (
    <Box
      data-no-dnd="true"
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onPointerEnter={(event) => {
        if (event.pointerType === "mouse") holdControlsRef.current = true;
      }}
      onPointerLeave={() => {
        holdControlsRef.current = false;
      }}
      sx={{ display: "flex", flexDirection: "column", minWidth: 0, pointerEvents: controlsVisible ? "auto" : "none" }}
    >
      <Scrubber
        value={Math.min(currentTime, duration || 0)}
        duration={duration}
        buffered={buffered}
        disabled={!seekable}
        onScrub={(value) => {
          seekingRef.current = true;
          setCurrentTime(value);
        }}
        onCommit={handleSeek}
        onActive={setScrubbing}
      />
      <Box sx={{ display: "flex", alignItems: "center", gap: 0.25, minWidth: 0, overflow: "hidden" }}>
        <ControlButton className="pc-prev" label="Previous" onClick={() => stepMovie(-1)} disabled={currentIndex <= 0}>
          <SkipPreviousRoundedIcon />
        </ControlButton>
        <ControlButton label={playing ? "Pause" : "Play"} hint="Space" onClick={handlePlayPause}>
          {playing ? <PauseRoundedIcon /> : <PlayArrowRoundedIcon />}
        </ControlButton>
        <ControlButton className="pc-next" label={nextLabel} onClick={() => stepMovie(1)} disabled={!nextFile}>
          <SkipNextRoundedIcon />
        </ControlButton>
        <ControlButton className="pc-skip" label="Back 10 seconds" hint="←" onClick={() => seekBy(-SKIP_SECONDS)} disabled={!seekable}>
          <Replay10RoundedIcon />
        </ControlButton>
        <ControlButton className="pc-skip" label="Forward 10 seconds" hint="→" onClick={() => seekBy(SKIP_SECONDS)} disabled={!seekable}>
          <Forward10RoundedIcon />
        </ControlButton>
        <VolumeControl volume={volume} muted={muted} onVolume={applyVolume} onToggleMute={toggleMute} />
        <Typography
          className="pc-time"
          sx={{
            flex: "0 0 auto",
            ml: 0.5,
            color: "#fff",
            fontSize: "0.8125rem",
            fontWeight: 600,
            fontVariantNumeric: "tabular-nums",
            whiteSpace: "nowrap",
          }}
        >
          {formatClock(currentTime)}
          <Box component="span" className="pc-total" sx={{ color: "rgba(255,255,255,0.6)", fontWeight: 500 }}>
            {" / "}
            {formatClock(duration)}
          </Box>
        </Typography>
        <Box sx={{ flex: "1 1 auto", minWidth: 0 }} />
        <ControlButton
          className="pc-speed"
          label="Playback speed"
          active={rate !== 1}
          onClick={(event) => setSpeedMenu(event.currentTarget)}
        >
          <Box component="span" sx={{ fontSize: "0.8125rem", fontWeight: 700 }}>
            {rate}×
          </Box>
        </ControlButton>
        {audios.length > 1 ? (
          <ControlButton label="Audio" onClick={(event) => setAudioMenu(event.currentTarget)}>
            <AudiotrackRoundedIcon />
          </ControlButton>
        ) : null}
        {subs.length > 0 ? (
          <ControlButton label="Subtitles" active={subIndex >= 0} onClick={(event) => setSubMenu(event.currentTarget)}>
            <ClosedCaptionRoundedIcon />
          </ControlButton>
        ) : null}
        {pipSupported ? (
          <ControlButton className="pc-pip" label={pip ? "Back to the page" : "Picture in picture"} active={pip} onClick={togglePip} disabled={!seekable}>
            <PictureInPictureAltRoundedIcon />
          </ControlButton>
        ) : null}
        {tv?.available || tv?.installed ? (
          <ControlButton
            className="pc-tv"
            label={tv.available ? "Play on the TV" : "No TV plugged in"}
            onClick={sendToTv}
            disabled={!tv.available || !current || sending}
          >
            <TvRoundedIcon />
          </ControlButton>
        ) : null}
        <ControlButton className="pc-stop" label="Stop and close" onClick={handleStop} disabled={!isPlaying}>
          <StopRoundedIcon />
        </ControlButton>
        <ControlButton label={fullscreen ? "Exit full screen" : "Full screen"} hint="F" onClick={handleFullscreen}>
          {fullscreen ? <FullscreenExitRoundedIcon /> : <FullscreenRoundedIcon />}
        </ControlButton>
      </Box>
    </Box>
  );

  const centerBadgeSx = {
    width: 72,
    height: 72,
    borderRadius: "50%",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    color: "#fff",
    bgcolor: "rgba(0,0,0,0.55)",
    backdropFilter: "blur(6px)",
    "@container (max-height: 200px)": { width: 48, height: 48, "& svg": { fontSize: 28 } },
  };
  const centerSx = {
    position: "absolute",
    inset: 0,
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    gap: 1,
    px: 2,
    textAlign: "center",
    pointerEvents: "none",
  };
  const upNextArt = upNext ? stillArt(upNext) : null;
  const tick = (on) => (
    <ListItemIcon sx={{ minWidth: 28, color: "primary.main" }}>{on ? <CheckRoundedIcon fontSize="small" /> : null}</ListItemIcon>
  );
  const menuProps = {
    container: fullscreen ? stageRef.current : undefined,
    anchorOrigin: { vertical: "top", horizontal: "center" },
    transformOrigin: { vertical: "bottom", horizontal: "center" },
    slotProps: { paper: { sx: menuPaperSx } },
  };

  return (
    <>
      <Module
        onResize={(size) => onUpdate?.(moduleKey, resizedModule(size))}
        onToggleWide={() => onUpdate?.(moduleKey, { maximized: !config?.maximized })}
        moduleConfig={config}
        online={deviceOnline || isPlaying}
        playback={
          tvMode ? (tv.paused ? "paused" : "playing") : isPlaying ? (isPaused ? "paused" : "playing") : undefined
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
            tabIndex={0}
            aria-label="Video player"
            onKeyDown={handleStageKey}
            onClick={handleStageClick}
            onDoubleClick={handleStageDoubleClick}
            onMouseEnter={revealControls}
            onMouseMove={revealControls}
            onMouseLeave={() => {
              clearTimeout(hideControlsRef.current);
              holdControlsRef.current = false;
              setControlsOn(false);
            }}
            onPointerDown={(event) => {
              tapRef.current = { touch: event.pointerType !== "mouse", hidden: !controlsVisibleRef.current };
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
              cursor: current && !controlsVisible ? "none" : "pointer",
              outline: "none",
              "&:focus-visible": { outline: "2px solid", outlineColor: "primary.main", outlineOffset: "-2px" },
              "&:fullscreen": { borderRadius: 0, outline: "none" },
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
            {!current && !opening && !remote ? (
              <Box sx={centerSx}>
                <VideoLibraryRoundedIcon sx={{ fontSize: 44, color: "rgba(255,255,255,0.45)" }} />
                <Typography sx={{ color: "#fff", fontWeight: 700 }}>Nothing playing</Typography>
                <Typography className="player-hint" sx={{ color: "rgba(255,255,255,0.6)", fontSize: "0.8125rem" }}>
                  Pick something from your library
                </Typography>
                <Box
                  sx={{
                    mt: 0.5,
                    px: 2,
                    py: 0.75,
                    borderRadius: 5,
                    bgcolor: "primary.main",
                    color: "#000",
                    fontSize: "0.875rem",
                    fontWeight: 700,
                  }}
                >
                  Open library
                </Box>
              </Box>
            ) : null}
            {convertJob && current && !remote ? (
              <Box
                data-no-dnd="true"
                onClick={(event) => event.stopPropagation()}
                onDoubleClick={(event) => event.stopPropagation()}
                sx={{ ...centerSx, pointerEvents: "auto", cursor: "default", bgcolor: "rgba(0,0,0,0.55)", zIndex: 1 }}
              >
                {converting.busy ? (
                  <CircularProgress
                    size={40}
                    thickness={4}
                    variant={converting.percent > 0 ? "determinate" : "indeterminate"}
                    value={converting.percent}
                  />
                ) : (
                  <AutorenewRoundedIcon sx={{ fontSize: 40, color: convertJob.error ? "error.main" : "primary.main" }} />
                )}
                <Typography sx={{ color: "#fff", fontWeight: 700, fontSize: "0.9375rem" }}>{converting.title}</Typography>
                <Typography className="player-hint" sx={{ color: "rgba(255,255,255,0.7)", fontSize: "0.8125rem", maxWidth: 460 }}>
                  {converting.hint}
                </Typography>
                {!convertJob.asked && isAdmin ? (
                  <FormControlLabel
                    className="player-hint"
                    sx={{ m: 0, color: "rgba(255,255,255,0.85)" }}
                    control={
                      <Checkbox
                        size="small"
                        checked={keepOriginal}
                        onChange={(event) => setKeepOriginal(event.target.checked)}
                        sx={{ color: "rgba(255,255,255,0.6)", py: 0.25 }}
                      />
                    }
                    label={<Typography sx={{ fontSize: "0.8125rem" }}>Keep the original too, for the TV</Typography>}
                  />
                ) : null}
                <Box sx={{ display: "flex", flexWrap: "wrap", justifyContent: "center", gap: 1, mt: 0.5 }}>
                  {!convertJob.asked && isAdmin ? (
                    <Button
                      size="small"
                      variant="contained"
                      onClick={() => askConvert(current.path)}
                      sx={{ textTransform: "none", fontWeight: 700, borderRadius: 5, color: "#000", boxShadow: "none" }}
                    >
                      {convertJob.error ? "Try again" : "Convert"}
                    </Button>
                  ) : null}
                  {tv?.available ? (
                    <Button
                      size="small"
                      variant="outlined"
                      startIcon={<TvRoundedIcon />}
                      onClick={sendToTv}
                      disabled={sending}
                      sx={{ textTransform: "none", borderRadius: 5, color: "#fff", borderColor: "rgba(255,255,255,0.4)" }}
                    >
                      Play on the TV
                    </Button>
                  ) : null}
                </Box>
              </Box>
            ) : null}
            {error && !opening && !remote && !convertJob ? (
              <Box sx={centerSx}>
                <ErrorOutlineRoundedIcon sx={{ fontSize: 40, color: "error.main" }} />
                <Typography sx={{ color: "#fff", fontWeight: 600, fontSize: "0.9375rem" }}>{error}</Typography>
                <Typography sx={{ color: "rgba(255,255,255,0.6)", fontSize: "0.8125rem" }}>Press play to try again</Typography>
              </Box>
            ) : null}
            {!remote && (opening || (buffering && !error)) ? (
              <Box sx={centerSx}>
                <Box sx={centerBadgeSx}>
                  <CircularProgress size={34} thickness={4} />
                </Box>
              </Box>
            ) : null}
            {current && !remote && !convertJob && !playing && !opening && !buffering && !error && !upNext ? (
              <Box sx={centerSx}>
                <Box
                  sx={{
                    ...centerBadgeSx,
                    bgcolor: "primary.main",
                    color: "#000",
                    boxShadow: "0 8px 28px rgba(0,0,0,0.5)",
                    "& svg": { fontSize: 44 },
                  }}
                >
                  {ended ? <ReplayRoundedIcon /> : <PlayArrowRoundedIcon />}
                </Box>
              </Box>
            ) : null}
            {flash ? (
              <Box
                key={flash.id}
                sx={{
                  ...centerBadgeSx,
                  position: "absolute",
                  top: "50%",
                  [flash.back ? "left" : "right"]: "14%",
                  pointerEvents: "none",
                  animation: "playerFlash 650ms ease forwards",
                  "@keyframes playerFlash": {
                    "0%": { opacity: 0, transform: "translateY(-50%) scale(0.8)" },
                    "20%": { opacity: 1, transform: "translateY(-50%) scale(1)" },
                    "100%": { opacity: 0, transform: "translateY(-50%) scale(1.08)" },
                  },
                  "& svg": { fontSize: 36 },
                }}
              >
                {flash.back ? <Replay10RoundedIcon /> : <Forward10RoundedIcon />}
              </Box>
            ) : null}
            {parts && !remote ? (
              <Box
                sx={{
                  position: "absolute",
                  top: 0,
                  left: 0,
                  right: 0,
                  px: 1.5,
                  pt: 1.25,
                  pb: 4,
                  textAlign: "left",
                  background: "linear-gradient(rgba(0,0,0,0.72), transparent)",
                  opacity: controlsVisible ? 1 : 0,
                  transition: "opacity 200ms ease",
                  pointerEvents: "none",
                  "@container (max-height: 200px)": { display: "none" },
                }}
              >
                <Typography noWrap sx={{ color: "#fff", fontSize: "1rem", fontWeight: 700, lineHeight: 1.3 }}>
                  {parts.title}
                </Typography>
                {parts.subtitle ? (
                  <Typography noWrap sx={{ color: "rgba(255,255,255,0.8)", fontSize: "0.8125rem" }}>
                    {parts.subtitle}
                  </Typography>
                ) : null}
              </Box>
            ) : null}
            {upNext ? (
              <Box
                data-no-dnd="true"
                onClick={(event) => event.stopPropagation()}
                onDoubleClick={(event) => event.stopPropagation()}
                sx={{
                  position: "absolute",
                  right: 12,
                  bottom: 84,
                  width: "min(340px, calc(100% - 24px))",
                  boxSizing: "border-box",
                  display: "flex",
                  gap: 1.25,
                  p: 1.25,
                  borderRadius: 2,
                  textAlign: "left",
                  bgcolor: "rgba(20,20,20,0.94)",
                  backdropFilter: "blur(10px)",
                  border: "1px solid rgba(255,255,255,0.12)",
                  boxShadow: "0 10px 30px rgba(0,0,0,0.5)",
                  cursor: "default",
                  "@container (max-width: 380px)": { "& .up-next-art": { display: "none" } },
                }}
              >
                {upNextArt?.path ? (
                  <Box
                    className="up-next-art"
                    component="img"
                    alt=""
                    src={posterSrc(upNextArt.path, upNextArt.stamp)}
                    sx={{ width: 112, aspectRatio: "16 / 9", objectFit: "cover", borderRadius: 1, flex: "0 0 auto", bgcolor: "#000" }}
                  />
                ) : null}
                <Box sx={{ minWidth: 0, flex: "1 1 auto" }}>
                  <Typography sx={{ fontSize: "0.6875rem", fontWeight: 700, letterSpacing: 0.6, textTransform: "uppercase", color: "primary.main" }}>
                    Up next{nextIn != null ? ` in ${nextIn}` : ""}
                  </Typography>
                  <Typography noWrap sx={{ color: "#fff", fontSize: "0.875rem", fontWeight: 600 }}>
                    {titleParts(upNext, root).subtitle}
                  </Typography>
                  <Box sx={{ display: "flex", gap: 0.75, mt: 0.75 }}>
                    <Button
                      size="small"
                      variant="contained"
                      onClick={() => playMovie(upNext)}
                      sx={{ textTransform: "none", fontWeight: 700, borderRadius: 5, color: "#000", boxShadow: "none", py: 0.25 }}
                    >
                      Play now
                    </Button>
                    <Button
                      size="small"
                      onClick={() => setNextOff(true)}
                      sx={{ textTransform: "none", borderRadius: 5, color: "rgba(255,255,255,0.8)", py: 0.25 }}
                    >
                      Cancel
                    </Button>
                  </Box>
                </Box>
              </Box>
            ) : null}
            <Box
              sx={{
                position: "absolute",
                left: 0,
                right: 0,
                bottom: 0,
                boxSizing: "border-box",
                px: 1.25,
                pt: 4,
                pb: 0.75,
                background: "linear-gradient(transparent, rgba(0,0,0,0.85))",
                opacity: controlsVisible ? 1 : 0,
                transform: controlsVisible ? "none" : "translateY(8px)",
                transition: "opacity 200ms ease, transform 200ms ease",
                pointerEvents: "none",
                "@container (max-width: 660px)": { "& .pc-volume-slider, & .pc-prev": { display: "none" } },
                "@container (max-width: 540px)": { "& .pc-pip, & .pc-total": { display: "none" } },
                "@container (max-width: 440px)": { "& .pc-speed, & .pc-skip": { display: "none" } },
                "@container (max-width: 330px)": { "& .pc-stop": { display: "none" } },
                "@container (max-width: 270px)": { "& .pc-volume, & .pc-next, & .pc-tv": { display: "none" } },
                "@container (max-width: 220px)": { "& .pc-time": { display: "none" } },
                "@container (max-height: 150px)": { pt: 1, pb: 0.25 },
              }}
            >
              {remote ? null : (
                <PlayerPortal.Provider value={fullscreen ? stageRef.current : null}>{playbackControls}</PlayerPortal.Provider>
              )}
            </Box>
            {remote ? (
              <TvStage
                status={tv}
                idle={!tvMode}
                empty={!tvMode && !current}
                title={tvParts.title}
                subtitle={tvParts.subtitle}
                art={tvArt}
                onPlay={castCurrent}
                onPlayHere={playHere}
                busy={sending}
              />
            ) : null}
          </Box>

          {warning ? (
            <Typography variant="caption" color="warning.main" sx={{ mt: 0.5 }}>
              {warning}
            </Typography>
          ) : null}

        </InfoCard>
      </Module>
      <Menu anchorEl={speedMenu} open={Boolean(speedMenu)} onClose={() => setSpeedMenu(null)} {...menuProps}>
        {SPEEDS.map((value) => (
          <MenuItem key={value} selected={value === rate} onClick={() => chooseRate(value)}>
            {tick(value === rate)}
            {value === 1 ? "Normal" : `${value}×`}
          </MenuItem>
        ))}
      </Menu>
      <Menu anchorEl={audioMenu} open={Boolean(audioMenu)} onClose={() => setAudioMenu(null)} {...menuProps}>
        {audios.map((track) => (
          <MenuItem key={track.index} selected={track.index === audioIndex} onClick={() => chooseAudio(track.index)}>
            {tick(track.index === audioIndex)}
            {track.label}
          </MenuItem>
        ))}
      </Menu>
      <Menu anchorEl={subMenu} open={Boolean(subMenu)} onClose={() => setSubMenu(null)} {...menuProps}>
        <MenuItem selected={subIndex < 0} onClick={() => chooseSubtitle(-1)}>
          {tick(subIndex < 0)}
          Off
        </MenuItem>
        {subs.map((track) => (
          <MenuItem key={track.index} selected={track.index === subIndex} onClick={() => chooseSubtitle(track.index)}>
            {tick(track.index === subIndex)}
            {track.label}
          </MenuItem>
        ))}
      </Menu>
    </>
  );
}
