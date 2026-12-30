import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Box } from "@mui/material";
import AudiotrackRoundedIcon from "@mui/icons-material/AudiotrackRounded";
import ClosedCaptionRoundedIcon from "@mui/icons-material/ClosedCaptionRounded";
import FullscreenExitRoundedIcon from "@mui/icons-material/FullscreenExitRounded";
import FullscreenRoundedIcon from "@mui/icons-material/FullscreenRounded";
import IosShareRoundedIcon from "@mui/icons-material/IosShareRounded";
import PictureInPictureAltRoundedIcon from "@mui/icons-material/PictureInPictureAltRounded";
import SkipNextRoundedIcon from "@mui/icons-material/SkipNextRounded";
import SpeedRoundedIcon from "@mui/icons-material/SpeedRounded";
import StopRoundedIcon from "@mui/icons-material/StopRounded";
import VideoLibraryRoundedIcon from "@mui/icons-material/VideoLibraryRounded";
import { requestModuleOpen } from "../moduleFocus";
import { WindowContext } from "../windowContext";
import CastMenu, { castButton } from "../../cast/CastMenu";
import ChoiceMenu, { playerMenu } from "../../common/ChoiceMenu";
import { scrollbarSx } from "../../common/controls";
import MiniPlayer, { PlayedLine, PlayerDock } from "../../player/MiniPlayer";
import NothingOn from "../../player/NothingOn";
import { BigPlay, PlayerError, SkipFlash, Waiting, ownClicks } from "../../player/PictureSigns";
import PlayerCard, { PanelHead } from "../../player/PlayerCard";
import { ControlBar, PlayButton, PlayerButton, PlayerPortal, Timeline, Transport, TvSwitch, VolumeControl, tvSwitch } from "../../player/PlayerControls";
import { shareVideo } from "../../share/ShareButton";
import { tellPosition } from "../../../utils/shares";
import { canPopOut } from "../../player/pictureCard";
import { useDocked } from "../../player/useDocked";
import { usePlayerKeys } from "../../player/usePlayerKeys";
import TvRow, { OnTv } from "../../tv/TvRow";
import TvScreen from "../../tv/TvScreen";
import { useTvPlayer } from "../../tv/useTvPlayer";
import { useCanDownload, useIsAdmin } from "../../../utils/access";
import { castId, castName, ownCast, whereOn } from "../../../utils/cast";
import { createStore, useLive } from "../../../utils/live";
import { notify } from "../../../utils/notify";
import { canSetVolume, setVolume, soundLevel, soundPlayer, takeSound, toggleMute, useSoundOwner } from "../../../utils/sound";
import {
  lastTvVideo,
  onTv,
  remoteOut,
  setVideoOutput,
  tvControl,
  tvNow,
  tvPlace,
  tvPlay,
  tvPress,
  useTvHost,
  useTvStatus,
  useVideoOutput,
} from "../../../utils/tv";
import { useEvent } from "../../../utils/useEvent";
import {
  convertVideo,
  convertedPath,
  fetchVideoTracks,
  inLine,
  liveVideos,
  rememberKeepOriginal,
  videoRepackageUrl,
  videoStreamUrl,
  videoSubtitleUrl,
} from "../../../utils/videoLibrary";
import { markWatched, peekResume, resumeAt, resumeIsFresh, saveWatchPosition } from "../../../utils/watchProgress";
import { Art, librarySx } from "./LibraryCards";
import { ConvertPanel, TitleStrip, UpNext, WatchNext } from "./PlayerScreens";
import { SuggestionGrid, useSimilar } from "./SuggestionRows";
import { directFailed, planDirect } from "./directPlay";
import { leaveFullscreen, toggleFullscreen, useFullscreen } from "./fullscreen";
import { groupLibrary, inShelfOrder, isEpisode, libraryTitle, mediaDescription, sameShow, shortCode, stillArt, stillThumb, stripExtension, titleParts } from "./libraryModel";
import { openLibraryPage } from "./libraryPageRequest";
import { videoSession } from "./mediaSession";
import { openRemux } from "./remuxStream";
import { createVideoPlayback } from "./videoPlayback";
import { subscribeVideoPlay, subscribeVideoPrime, takeVideoPlay } from "./videoPlayRequest";

const REFRESH_MS = 15000;
// While a video is being converted for this window, its progress is read
// this often.
const CONVERTING_MS = 3000;
const SKIP_SECONDS = 10;
const VOLUME_STEP = 0.05;
const HIDE_CONTROLS_MS = 2500;
const NEAR_END = 0.8;
const NO_FILES = [];

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2].map((value) => ({ value, label: value === 1 ? "Normal" : `${value}×` }));


// The library keeps HEVC video as it is, because converting it on a
// Raspberry Pi takes hours. Chrome and Safari play it. A browser that has
// no HEVC decoder gets this instead of "format not supported".
const HEVC_HELP = "This browser can't play HEVC video. Chrome and Safari can, so try one of those!";

// The <video> is made once, for as long as the player is open, and moved to
// wherever it shows: the picture of the card, the small place beside the
// name in a card with no room for the picture, or the row over a phone's
// tabs. Each place making its own would leave the film playing in the old
// one, where nobody can see it.
function makeVideo() {
  const video = document.createElement("video");
  video.playsInline = true;
  video.setAttribute("playsinline", "");
  video.preload = "metadata";
  return video;
}

function canPlayHevc(tenBit) {
  const type = tenBit ? 'video/mp4; codecs="hvc1.2.4.L120.90"' : 'video/mp4; codecs="hvc1.1.6.L120.90"';
  return document.createElement("video").canPlayType(type) !== "";
}

// What the window remembers of its video, to put it back on the next visit.
// That is before the library has been read, so it has its own name.
const snapshot = (file) => ({
  path: file.path,
  name: file.name || "",
  title: file.title || "",
  year: file.year || "",
  season: Number(file.season) || 0,
  episode: Number(file.episode) || 0,
  episodeTo: Number(file.episodeTo) || 0,
  episodeTitle: file.episodeTitle || "",
  convert: Boolean(file.convert),
});

// Whether a video's conversion was already asked for, and what it will be
// called once that is done.
const askedFor = (file) => (inLine(file) ? { asked: true, to: convertedPath(file.path) } : { asked: false, to: "" });

// What the player is doing. isPlaying says that a video is open, and isPaused
// that it is held. nextOff is the next episode having been turned down.
// nearEnd is when it is time to find out what could follow.
const IDLE = { isPlaying: false, isPaused: false, opening: false, buffering: false, ended: false, nearEnd: false, nextOff: false, error: "" };
const NO_TRACKS = { audios: [], subs: [], audio: 0, sub: -1 };

// useFields is an object of state that is changed a few fields at a time. The
// ref has the change at once, for handlers that run before the next render.
function useFields(initial) {
  const [state, setState] = useState(initial);
  const ref = useRef(initial);
  const change = useEvent((patch) => {
    const now = ref.current;
    if (Object.keys(patch).every((name) => Object.is(patch[name], now[name]))) return;
    ref.current = { ...now, ...patch };
    setState(ref.current);
  });
  return [state, change, ref];
}

const sameRanges = (a, b) => a.length === b.length && a.every((range, i) => range.start === b[i].start && range.end === b[i].end);

// The clock moves every second and the buffer more often, so what shows them
// is the only part drawn again for it.
// How far the film is, along the top of the row over a phone's tabs.
function Played({ clock, duration }) {
  const now = clock.use();
  return <PlayedLine share={duration > 0 ? now / duration : 0} />;
}

// What the TV's pieces are made of before the TV has answered.
const NO_TV = {};

const openPlayer = () => requestModuleOpen({ type: "moviePlayer" });

function Progress({ clock, buffer, duration, ...props }) {
  return <Timeline value={Math.min(clock.use(), duration)} buffered={buffer.use()} duration={duration} disabled={!duration} {...props} />;
}

/**
 * The video player: a card that plays videos in this browser, or is the
 * remote of the TV while that has one.
 */
export default function MoviePlayerModule({ module, deviceOnline, onUpdate, onClose, onOpenLibrary, onPlaybackChange }) {
  const desk = useContext(WindowContext);
  // Converting changes the library, so it is an admin's to ask for.
  const canConvert = useCanDownload();
  const isAdmin = useIsAdmin();
  const [files, setFiles] = useState(NO_FILES);
  const movies = useMemo(() => inShelfOrder(files), [files]);
  const library = useMemo(() => groupLibrary(files), [files]);
  const [current, setCurrent] = useState(null);
  const [state, show, stateRef] = useFields(IDLE);
  const [tracks, setTracks, tracksRef] = useFields(NO_TRACKS);
  const sound = soundLevel.use();
  const [duration, setDuration] = useState(0);
  const [clock] = useState(() => createStore(0));
  const [buffer] = useState(() => createStore([]));
  const [controlsOn, setControlsOn] = useState(false);
  const [scrubbing, setScrubbing] = useState(false);
  // The menu that is open, and the button it opens from.
  const [menu, setMenu] = useState({ name: "speed", anchor: null });
  const [rate, setRate] = useState(1);
  const [flash, setFlash] = useState(null);
  const [pip, setPip] = useState(false);
  const [sending, setSending] = useState(false);
  // A video that is in the library as it arrived plays on a TV, and may have
  // to be converted before a browser can play it. The player holds such a
  // video and asks whether to convert it. Once that is done it plays. `from`
  // is its path now and `to` the one it will have, and `status` and
  // `progress` say how far it is.
  const [job, setJobState] = useState(null);
  const jobRef = useRef(null);
  const setJob = (next) => {
    jobRef.current = next;
    setJobState(next);
  };

  // The screen plugged into the device, when it has one. While it plays a
  // video, this window plays nothing itself and is the TV's remote.
  const tvAvailable = useTvStatus((tv) => Boolean(tv?.available));
  // Whether a TV is plugged in, whatever plays where.
  const tvPlugged = useTvStatus(tvPlace);
  const tvPath = useTvStatus(onTv);
  const tvMode = Boolean(tvPath);
  // A device of the network has the video: a Chromecast, or a TV of its
  // own. The window is its remote just as it is the TV's.
  const castOn = useTvStatus(castName);
  const castDevice = useTvStatus(castId);
  const whereLabel = useTvStatus(whereOn);
  // The button the list of devices opens from, while it is open.
  const [castAnchor, setCastAnchor] = useState(null);
  // "Play on the TV" was pressed in this browser, and "Play here" has not
  // been since. Videos picked here go to the TV, also after it has stopped.
  // Either way the window shows the TV's side.
  const remote = useVideoOutput() === "tv" ? tvAvailable : tvMode;
  // A player that is put away is out of sight, so the TV's own remote has
  // the controls then. On a phone it has the row over the tabs instead.
  useTvHost(tvMode && (desk.phone || !module.minimized), "video");
  const tvStatus = useTvStatus();
  const tvControls = useTvPlayer(tvStatus || NO_TV);
  // What plays in this browser, which comes before what the TV plays.
  const soundOwner = useSoundOwner();
  // Whether the card has room for the picture. Without, the film is small
  // beside the name.
  const [tall, setTall] = useState(true);
  // Popped out as the TV's remote, its window's buttons are the TV's too.
  const [cardOut, setCardOut] = useState(false);

  const videoRef = useRef(null);
  if (!videoRef.current) videoRef.current = makeVideo();
  // The card's place for the video takes it in.
  const holdVideo = useCallback((slot) => {
    if (slot && videoRef.current.parentNode !== slot) slot.appendChild(videoRef.current);
  }, []);
  const stageRef = useRef(null);
  const cardRef = useRef(null);
  const playerRef = useRef(null);
  // What is true now, for what the <video> and the device report later.
  const nowRef = useRef(null);
  nowRef.current = { current, remote };

  // Each video that is opened, and each change of its sound, has a number. An
  // answer for an earlier one is dropped. openCount is the same for choosing
  // one, which can take a look at its tracks before it is opened.
  const seqRef = useRef(0);
  const openCountRef = useRef(0);
  const durationRef = useRef(0);
  const shownSecondRef = useRef(-1);
  const seekingRef = useRef(false);
  const seekGenRef = useRef(0);
  const tracksTimerRef = useRef(0);
  // The video whose place is being followed and saved, and that place.
  const watchPathRef = useRef("");
  const watchTimeRef = useRef(0);
  const openedAtRef = useRef(-1);
  // The video of the last visit has been put back, or another was picked.
  const restoredRef = useRef(false);
  // Whether there is one has been looked at. Until then a window that has
  // just opened does not say that nothing is playing.
  const [looked, setLooked] = useState(false);
  // "Play here" was pressed: when the TV lets go, the video plays here.
  const playHereRef = useRef(false);

  // The controls hide after a moment, but not while the pointer rests on them.
  const hideTimerRef = useRef(0);
  const holdControlsRef = useRef(false);
  const controlsVisibleRef = useRef(false);
  const clickTimerRef = useRef(0);
  const tapRef = useRef({ touch: false, hidden: false });

  // Pressing a library card starts that file in the element before the click
  // makes it the video on screen. Until then the element does not hold the
  // video the title and the clock describe, so nothing it reports is shown
  // or saved.
  const primedRef = useRef(false);
  const primeTimerRef = useRef(0);
  const dropPrime = () => {
    primedRef.current = false;
    clearTimeout(primeTimerRef.current);
  };

  // A video that has not been converted, played as it is: { path, plan }.
  // planning is the video whose tracks are being looked at for that.
  const directRef = useRef(null);
  const planningRef = useRef("");
  // The stream of a video the device repackages as it is watched, and the
  // sound track that stream carries.
  const remuxRef = useRef(null);
  const remuxAudioRef = useRef(-1);
  const dropRemux = () => {
    remuxRef.current?.dispose();
    remuxRef.current = null;
  };

  const setLength = (seconds) => {
    durationRef.current = seconds;
    setDuration(seconds);
  };

  // placeAt puts the clock at a time that playback did not bring it to.
  const placeAt = (seconds) => {
    watchTimeRef.current = seconds;
    shownSecondRef.current = Math.floor(seconds);
    clock.set(seconds);
  };

  const remember = (file) => onUpdate(module.key, { lastVideo: file ? snapshot(file) : null });

  // saveWatch records where the video is, or that it played to its end.
  const saveWatch = (finished) => {
    const path = watchPathRef.current;
    if (!path) return;
    if (finished) {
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

  // failed shows why a video does not play. When its picture is HEVC and this
  // browser cannot decode that, the message says so.
  const failed = async (err, path) => {
    show({ error: err?.message || "Playback failed", isPlaying: false, isPaused: false });
    if (!path) return;
    try {
      const { video } = await fetchVideoTracks(path);
      if (nowRef.current.current?.path !== path) return;
      if (video?.codec === "hevc" && !canPlayHevc(video.tenBit)) show({ error: HEVC_HELP });
    } catch {
      // The first message stays.
    }
  };

  // What the <video> element reports.
  const reports = {
    onBuffer: (ranges) => {
      if (!primedRef.current && !sameRanges(ranges, buffer.get())) buffer.set(ranges);
    },
    onTime: (time, total) => {
      if (seekingRef.current || primedRef.current || planningRef.current) return;
      const second = Math.floor(time);
      watchTimeRef.current = time;
      if (second !== shownSecondRef.current) {
        shownSecondRef.current = second;
        clock.set(time);
        if (second > 0 && second % 10 === 0) saveWatch();
      }
      if (total > 0 && total !== durationRef.current) setLength(total);
      if (total > 0 && time > total * NEAR_END) show({ nearEnd: true });
    },
    onEnded: () => {
      saveWatch(true);
      show({ isPlaying: false, isPaused: false, ended: true });
    },
    onStall: (stalled) => show({ buffering: stalled && !primedRef.current }),
    // The picture is moving. Nothing that says otherwise is true any more:
    // not a spinner, not an error, not a paused button.
    onMoving: () => {
      if (primedRef.current || !nowRef.current.current) return;
      show({ isPlaying: true, isPaused: false, opening: false, buffering: false, ended: false, error: "" });
    },
    // Play or pause from the phone's own player or the lock screen.
    onPlayState: (on) => {
      if (primedRef.current || !nowRef.current.current) return;
      if (on) {
        show({ isPlaying: true, isPaused: false, ended: false });
      } else if (stateRef.current.isPlaying && !stateRef.current.isPaused) {
        saveWatch();
        show({ isPaused: true });
      }
    },
    onReady: ({ duration: total }) => {
      if (!primedRef.current) setLength(total || 0);
    },
    onError: (err) => {
      console.error("🎬 Video element error:", err?.message || err);
      if (primedRef.current) return;
      // A video played as it is that the browser turned down after all:
      // it is offered for converting instead.
      const shown = nowRef.current.current;
      if (shown && directRef.current?.path === shown.path) {
        failDirect(shown, true);
        return;
      }
      // Keep the place, so Play can pick the video up again from here.
      const path = watchPathRef.current || shown?.path;
      saveWatch();
      failed(err, path);
    },
  };
  const report = useEvent((name, ...args) => reports[name](...args));

  useEffect(() => {
    const video = videoRef.current;
    const hooks = Object.fromEntries(Object.keys(reports).map((name) => [name, (...args) => report(name, ...args)]));
    const player = createVideoPlayback(video, hooks);
    playerRef.current = player;
    const hear = () => {
      const { volume, muted } = soundLevel.get();
      player.setVolume(volume);
      player.setMuted(muted);
    };
    hear();
    const unhear = soundLevel.subscribe(hear);
    const onEnter = () => setPip(true);
    const onLeave = () => setPip(false);
    video.addEventListener("enterpictureinpicture", onEnter);
    video.addEventListener("leavepictureinpicture", onLeave);
    return () => {
      video.removeEventListener("enterpictureinpicture", onEnter);
      video.removeEventListener("leavepictureinpicture", onLeave);
      unhear();
      clearTimeout(tracksTimerRef.current);
      clearTimeout(clickTimerRef.current);
      clearTimeout(hideTimerRef.current);
      dropPrime();
      dropRemux();
      player.dispose();
      playerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // deviceOnline is whether the server answered its last check. The video
  // comes over its own HTTP requests, and the browser plays on from what it
  // has downloaded and asks again when the network returns. A check that
  // fails for a few seconds must not end the movie, so nothing is stopped
  // here.

  const readTracks = async (path) => {
    try {
      const { audios, subs } = await fetchVideoTracks(path);
      if (watchPathRef.current !== path) return;
      // A file played as it is has the sound it came with. A repackaged
      // one has whichever sound the device is asked for.
      const mode = directRef.current?.path === path ? directRef.current.plan.mode : "";
      setTracks({
        audios: mode === "file" ? [] : audios,
        audio: mode === "remux" ? Math.max(0, remuxAudioRef.current) : 0,
        subs,
      });
    } catch (err) {
      console.warn("🎬 Could not read tracks:", err?.message || err);
    }
  };

  const showSubtitle = (path, index) => {
    const track = tracksRef.current.subs.find((item) => item.index === index);
    playerRef.current?.setSubtitle(track ? videoSubtitleUrl(path, index) : "", track?.label, track?.language);
  };

  // announce has the window name a video that is on its way, with nothing of
  // the one before it left.
  const announce = (file) => {
    setCurrent(file);
    show({ ...IDLE, opening: true });
    placeAt(0);
    buffer.set([]);
    setLength(0);
    // The last video's subtitles are not this one's.
    setTracks(NO_TRACKS);
    playerRef.current?.setSubtitle("");
  };

  // openVideo starts the file before any track probe. Audio and subtitle
  // menus fill in once the picture is already moving. autoplay calls play()
  // in this turn so the browser begins the download on the click. Without it
  // the video is put on the screen, paused where it was left.
  const openVideo = useEvent(async (file, autoplay) => {
    const player = playerRef.current;
    if (!player || !file?.path) return;
    const choice = ++openCountRef.current;
    let direct = null;
    planningRef.current = file.convert ? file.path : "";
    if (file.convert) {
      // Not converted. This browser may play it as it is; if not, the player
      // asks before anything is converted. The device takes a moment to look
      // at a file it has not looked at before, and the window says meanwhile
      // which video is coming. The one that was on is held, with its place
      // saved. One that is asked about already stays as it is.
      if (jobRef.current?.from !== file.path) {
        if (autoplay) saveWatch();
        watchPathRef.current = "";
        if (jobRef.current) setJob(null);
        announce(file);
        player.pause();
      }
      direct = await planDirect(file);
      if (planningRef.current === file.path) planningRef.current = "";
      // Another was picked meanwhile, or the player was stopped or closed.
      if (choice !== openCountRef.current || playerRef.current !== player) return;
      if (!direct) {
        holdForConvert(file, autoplay);
        return;
      }
    }
    dropRemux();
    directRef.current = direct ? { path: file.path, plan: direct } : null;
    if (jobRef.current) setJob(null);
    dropPrime();
    if (autoplay) {
      saveWatch();
      remember(file);
    }
    const seq = ++seqRef.current;
    const replaced = () => seq !== seqRef.current;
    announce(file);
    watchPathRef.current = file.path;
    // The position in hand opens the video at once. When it is not recent,
    // the database has the last word: another device may have watched on.
    const hinted = peekResume(file.path, file);
    const fresh = hinted != null && resumeIsFresh(file.path);
    let at = hinted || 0;
    try {
      if (!autoplay && !fresh) {
        at = await resumeAt(file.path);
        if (replaced()) return;
      }
      if (autoplay) console.log("🎬 Playing:", file.path);
      openedAtRef.current = at;
      placeAt(at);
      let url = direct ? direct.url : videoStreamUrl(file.path, 0, file.size);
      if (direct?.mode === "remux") {
        remuxAudioRef.current = direct.audio;
        const stream = openRemux(videoRef.current, {
          urlAt: (seconds) => videoRepackageUrl(file.path, seconds, remuxAudioRef.current),
          duration: direct.duration,
          mime: direct.mime,
          at,
          onError: (err) => remuxFailed(file, stream, err),
        });
        remuxRef.current = stream;
        url = stream.url;
      }
      const pending = autoplay ? player.playFrom(url, at) : player.load(url, at);
      if (!autoplay) {
        // A phone loads nothing until play is tapped, so waiting here for
        // the first frame would hold a spinner, and block Play, for good.
        // The video is on screen and paused now; the frame follows.
        show({ opening: false, isPlaying: true, isPaused: true });
      } else if (!fresh) {
        const seeks = seekGenRef.current;
        resumeAt(file.path).then((saved) => {
          if (replaced() || seeks !== seekGenRef.current || Math.abs(saved - at) < 2) return;
          openedAtRef.current = saved;
          placeAt(saved);
          player.seek(saved).catch(() => {});
        });
      }
      await pending;
      if (replaced()) return;
      // Opened, but with no picture: the browser plays the file and not its
      // video. That is no way to watch it.
      if (direct && videoRef.current?.readyState >= 1 && !videoRef.current.videoWidth) {
        failDirect(file, autoplay);
        return;
      }
      if (autoplay) {
        show({ isPlaying: true, isPaused: false });
      } else if (!player.wantsPlay()) {
        // Play may have been pressed while the frame was loading, here or in
        // the phone's own full screen player. That play stands.
        player.pause();
      }
      // The track list is an ffprobe of the same disk the movie is reading.
      // Give the opening pictures and the first seek that disk first.
      clearTimeout(tracksTimerRef.current);
      tracksTimerRef.current = setTimeout(() => {
        if (!replaced() && watchPathRef.current === file.path) readTracks(file.path);
      }, 4000);
    } catch (err) {
      if (replaced()) return;
      // Replaced by another file, or a pause came before the first frame.
      // Neither is a failure.
      if (err?.superseded || err?.name === "AbortError") {
        const video = videoRef.current;
        if (!primedRef.current && video && !video.error) show({ isPlaying: true, isPaused: video.paused });
        return;
      }
      // The browser wants a tap before it plays. The video waits, paused.
      if (err?.name === "NotAllowedError") {
        show({ isPlaying: true, isPaused: true });
        return;
      }
      if (direct) {
        console.warn("🎬 This browser cannot play the video as it is:", err?.message || err);
        failDirect(file, autoplay);
        return;
      }
      console.error(autoplay ? "🎬 Playback failed:" : "🎬 Could not restore the video:", err);
      failed(err, file.path);
    } finally {
      if (!replaced()) show({ opening: false });
    }
  });

  const playVideo = useEvent((file) => openVideo(file, true));

  // failDirect gives up on the way this browser was playing a video that
  // has not been converted. The next way is tried; when none is left the
  // video is offered for converting.
  const failDirect = (file, picked) => {
    directFailed(file.path);
    directRef.current = null;
    dropRemux();
    openVideo(file, picked);
  };

  // remuxFailed is told when a repackaged video could not be read. One the
  // device cannot repackage is offered for converting. One that only
  // stopped arriving keeps its place, and Play opens it again.
  const remuxFailed = useEvent((file, stream, err) => {
    if (remuxRef.current !== stream) return;
    console.warn("🎬 The repackaged video stopped:", err?.message || err);
    if (err?.needsConvert) {
      failDirect(file, true);
      return;
    }
    saveWatch();
    dropRemux();
    seqRef.current += 1;
    show({ ...IDLE, error: err?.message || "The video stopped downloading." });
  });

  // letGo empties the player: the element lets go of its file, and nothing
  // is followed or saved any more, or still on its way. `save` records the
  // place first.
  const letGo = (save) => {
    openCountRef.current += 1;
    dropRemux();
    directRef.current = null;
    if (save && !primedRef.current) saveWatch();
    dropPrime();
    watchPathRef.current = "";
    seqRef.current += 1;
    clearTimeout(tracksTimerRef.current);
    playerRef.current?.stop();
    show(IDLE);
    setFlash(null);
    buffer.set([]);
    setLength(0);
    leaveFullscreen(videoRef.current);
    if (document.pictureInPictureElement) document.exitPictureInPicture?.().catch(() => {});
  };

  // For the TV, or for a conversion. Only a video that is playing has its
  // place saved: a paused one was saved when it was paused, and the TV may
  // have moved on since.
  const release = () => letGo(playerRef.current?.isPlaying());

  // holdForConvert shows a video that this browser cannot play yet, with the
  // question whether to convert it. `picked` says the video was chosen just
  // now, and not only put back as the last one watched.
  const holdForConvert = (file, picked) => {
    release();
    setCurrent(file);
    if (picked) remember(file);
    if (jobRef.current?.from !== file.path) setJob({ from: file.path, error: "", status: "", progress: 0, ...askedFor(file) });
  };

  // askConvert has the device convert the video. It is called when "Convert"
  // is pressed, and never by itself.
  const askConvert = async (keepOriginal) => {
    const path = current.path;
    const change = (patch) => {
      if (jobRef.current?.from === path) setJob({ ...jobRef.current, ...patch });
    };
    change({ asked: true, error: "" });
    try {
      rememberKeepOriginal(keepOriginal);
      change({ to: await convertVideo(path, keepOriginal) });
    } catch (err) {
      change({ asked: false, error: err?.message || "The video could not be queued for converting" });
    }
  };

  // followConvert reads from the library list how the conversion is going,
  // and plays the video when it is done.
  const followConvert = ({ items, ready }) => {
    const held = jobRef.current;
    const shown = nowRef.current.current;
    if (!held) {
      // The video on screen turns out to be one a browser cannot play: the
      // page was opened with it, before the list was read. One that is
      // playing as it is, or being looked at for that, is not.
      if (!shown || nowRef.current.remote || [directRef.current?.path, planningRef.current].includes(shown.path)) return;
      const item = ready.find((entry) => entry.path === shown.path);
      if (item?.convert) holdForConvert(item, false);
      return;
    }
    const done = held.to && ready.find((item) => item.path === held.to && !item.convert);
    if (done) {
      setJob(null);
      if (!nowRef.current.remote && shown?.path === held.from) playVideo(done);
      return;
    }
    const source = items.find((item) => item.path === held.from);
    if (!source) return;
    if (held.asked && held.to && source.status === "ready" && source.convert && source.error) {
      setJob({ ...held, asked: false, error: source.error });
      return;
    }
    // Somebody else may have asked for it, or for its whole season.
    const asking = held.asked ? null : askedFor(source);
    const progress = Number(source.progress) || 0;
    if (asking?.asked || source.status !== held.status || progress !== held.progress) {
      setJob({ ...held, ...asking, status: source.status, progress });
    }
  };

  useLive(liveVideos, {
    every: job ? CONVERTING_MS : REFRESH_MS,
    enabled: deviceOnline,
    onData: (list) => {
      setFiles(list.ready);
      followConvert(list);
    },
    onError: (err) => console.warn("🎬 Error loading videos:", err.message),
  });

  // castToTv plays a video on the screen plugged into the device. The other
  // episodes of a show go along, so the TV carries on with the next one by
  // itself. With `device` it goes to that device of the network, and "tv" is
  // the TV. Without, it goes where a video plays already.
  const castToTv = async (file, position, device) => {
    setSending(true);
    try {
      // A window that has just opened has not read the library yet.
      const shelf = movies.length ? movies : await liveVideos.get().then(({ ready }) => inShelfOrder(ready), () => NO_FILES);
      const here = shelf.find((item) => item.path === file.path);
      const paths = here ? shelf.filter((item) => item === here || sameShow(item, here)).map((item) => item.path) : [file.path];
      await tvPlay({ kind: "video", paths, index: paths.indexOf(file.path), position: Math.max(0, position), ...(device ? { device } : null) });
      return true;
    } catch (err) {
      notify(err?.message || "Could not play on the TV", { severity: "error", title: device && device !== "tv" ? "Casting" : "TV" });
      return false;
    } finally {
      setSending(false);
    }
  };

  // A video picked while the window shows the TV's side goes to the TV, from
  // where it was left. Picking the one that is already there changes nothing.
  const pickForTv = useEvent(async (file) => {
    if (tvPath === file.path) return;
    remember(file);
    setCurrent(file);
    const hinted = peekResume(file.path, file);
    castToTv(file, hinted != null && resumeIsFresh(file.path) ? hinted : await resumeAt(file.path));
  });

  // The TV stopped. This browser takes note of the place it got to, so the
  // video carries on from there wherever it is played next.
  const wasTvRef = useRef(false);
  useEffect(() => {
    const last = wasTvRef.current && !tvMode ? lastTvVideo() : null;
    wasTvRef.current = tvMode;
    if (last) saveWatchPosition(last.path, last.position, last.duration);
  }, [tvMode]);

  // The window goes over to the TV's side, or comes back from it. Whatever
  // was playing here stops when the TV takes a video, from this window or
  // from another device. Coming back, the video is here again: paused, or
  // playing when "Play here" asked for that.
  const wasRemoteRef = useRef(false);
  useEffect(() => {
    if (remote === wasRemoteRef.current) return;
    wasRemoteRef.current = remote;
    if (remote) {
      release();
      return;
    }
    const play = playHereRef.current;
    playHereRef.current = false;
    if (current) openVideo(current, play);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remote]);

  // The window names the video that is on the TV, which moves on by itself
  // from one episode to the next.
  useEffect(() => {
    if (!tvPath || current?.path === tvPath) return;
    const file = movies.find((item) => item.path === tvPath);
    if (!file) return;
    setCurrent(file);
    remember(file);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tvPath, movies]);

  // "Play here": videos play in this browser again, starting with the one
  // on the TV, from the place the TV got to.
  const playHere = async () => {
    playHereRef.current = true;
    setVideoOutput("here");
    if (!tvMode) return;
    try {
      await tvControl("stop");
    } catch (err) {
      playHereRef.current = false;
      notify(err?.message || "The TV could not do that", { severity: "error", title: "TV" });
    }
  };

  // A video was picked, in the library.
  const playPicked = useEvent(({ file }) => {
    restoredRef.current = true;
    if (remote) pickForTv(file);
    else playVideo(file);
  });

  // The mouse went down on a card: its file starts moving before the click.
  const prime = useEvent((file) => {
    const player = playerRef.current;
    if (!player || file.convert || remote) return;
    if (!player.prime(videoStreamUrl(file.path, 0, file.size), peekResume(file.path, file) || 0)) return;
    // The element now holds the pressed file. Save where the video on
    // screen was paused, and stop following the element until the click.
    saveWatch();
    watchPathRef.current = "";
    primedRef.current = true;
    clearTimeout(primeTimerRef.current);
    // A press that never became a click: put the video on screen back.
    primeTimerRef.current = setTimeout(() => {
      if (!primedRef.current) return;
      primedRef.current = false;
      const shown = nowRef.current.current;
      if (shown) openVideo(shown, false);
      else playerRef.current?.stop();
    }, 1500);
  });

  useEffect(() => {
    setLooked(true);
    if (!deviceOnline) return undefined;
    const waiting = takeVideoPlay();
    const last = module.lastVideo;
    if (waiting) {
      playPicked(waiting);
    } else if (!restoredRef.current) {
      restoredRef.current = true;
      // On the TV's side the window only names the video. It loads nothing.
      if (last?.path && nowRef.current.remote) setCurrent(last);
      else if (last?.path) openVideo(last, false);
    }
    const stopPrime = subscribeVideoPrime(prime);
    const stopPlay = subscribeVideoPlay(playPicked);
    return () => {
      stopPrime();
      stopPlay();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deviceOnline]);

  const chooseAudio = async (index) => {
    const player = playerRef.current;
    if (index === tracks.audio || !player || !current || primedRef.current) return;
    setTracks({ audio: index });
    // A repackaged video is asked for again, from here, with the other sound.
    if (remuxRef.current && directRef.current?.path === current.path) {
      remuxAudioRef.current = index;
      remuxRef.current.reload();
      return;
    }
    const { codec } = tracks.audios.find((item) => item.index === index) || {};
    if ((codec === "aac" || codec === "mp3") && player.selectAudio(index)) return;
    const time = videoRef.current.currentTime || 0;
    const playing = player.isPlaying();
    const paused = player.holding();
    const seq = ++seqRef.current;
    const replaced = () => seq !== seqRef.current;
    show({ opening: true });
    try {
      await player.load(videoStreamUrl(current.path, index, current.size), time > 1 ? time : 0);
      if (replaced()) return;
      if (time > 1) placeAt(time);
      showSubtitle(current.path, tracksRef.current.sub);
      if (playing) {
        await player.play();
        if (!replaced()) show({ isPlaying: true, isPaused: false });
      } else if (paused) {
        player.pause();
      }
    } catch (err) {
      if (replaced()) return;
      console.error("🎬 Could not switch audio:", err);
      show({ error: err?.message || "Could not switch audio" });
    } finally {
      if (!replaced()) show({ opening: false });
    }
  };

  const chooseSubtitle = (index) => {
    setTracks({ sub: index });
    showSubtitle(current?.path, index);
  };

  // The default rate is what the element goes back to when it opens the
  // next file, so the chosen speed carries over to the next episode.
  const chooseRate = (value) => {
    setRate(value);
    videoRef.current.defaultPlaybackRate = value;
    videoRef.current.playbackRate = value;
  };

  const hold = () => {
    saveWatch();
    playerRef.current.pause();
    show({ isPaused: true });
  };

  const playPause = () => {
    const player = playerRef.current;
    if (!current) {
      onOpenLibrary();
    } else if (!player || stateRef.current.opening) {
      // It starts by itself.
    } else if (player.isPlaying()) {
      hold();
    } else if (watchPathRef.current !== current.path || stateRef.current.error) {
      // The video finished, failed, or the element was handed to a pressed
      // card. Open it again so its position is followed and saved.
      playVideo(current);
    } else {
      show({ isPaused: false });
      player.play().then(
        () => show({ isPlaying: true }),
        (err) => {
          if (err?.name === "AbortError" || err?.name === "NotAllowedError") {
            show({ isPaused: Boolean(videoRef.current?.paused) });
            return;
          }
          console.error("🎬 Playback failed:", err);
          show({ error: err?.message || "Playback failed", isPlaying: false, isPaused: false });
        }
      );
    }
  };

  // Stop closes the player. Where the video was left is kept, so it is still
  // under "Continue watching".
  const stop = () => {
    letGo(true);
    remember(null);
    onClose(module.key);
  };

  const place = current ? movies.findIndex((file) => file.path === current.path) : -1;
  const nextFile = place >= 0 ? movies[place + 1] : undefined;

  const step = (delta) => {
    const file = movies[place + delta];
    if (file) playVideo(file);
  };

  const seekTo = (seconds) => {
    const player = playerRef.current;
    if (!player || !current || primedRef.current) {
      seekingRef.current = false;
      return;
    }
    seekingRef.current = true;
    const gen = ++seekGenRef.current;
    watchTimeRef.current = seconds;
    player.seek(seconds).then(
      () => {
        if (gen !== seekGenRef.current) return;
        seekingRef.current = false;
        placeAt(seconds);
        openedAtRef.current = -1;
        saveWatch();
      },
      () => {
        if (gen === seekGenRef.current) seekingRef.current = false;
      }
    );
  };

  const seekBy = (delta) => {
    const total = durationRef.current;
    if (!current || !total || primedRef.current) return;
    const target = Math.max(0, Math.min(total, watchTimeRef.current + delta));
    clock.set(target);
    seekTo(target);
    setFlash((last) => ({ id: (last?.id || 0) + 1, back: delta < 0 }));
  };

  const togglePip = () => {
    const asked = document.pictureInPictureElement ? document.exitPictureInPicture() : videoRef.current.requestPictureInPicture();
    asked.catch((err) => console.warn("🎬 Picture in picture:", err?.message || err));
  };

  // sendTo plays this video somewhere else, from where it is: on the screen
  // plugged into the device ("tv"), or on a device of the network. It is
  // paused here at once, so the two do not play over each other, and the
  // window becomes the remote when the other place has it. A video that is
  // already somewhere else moves on from where it is there.
  const sendTo = async (device) => {
    if (!current || sending) return;
    const followed = watchPathRef.current === current.path && !primedRef.current;
    const position = tvMode ? Number(tvNow()?.position) || 0 : followed ? watchTimeRef.current : peekResume(current.path, current) || 0;
    if (!tvMode && followed && playerRef.current?.isPlaying()) hold();
    if (!(await castToTv(current, position, device))) return;
    // The TV keeps getting the videos that are picked next. A device of the
    // network has this one and its show, and after that they play here.
    setVideoOutput(device === "tv" ? "tv" : "here");
  };
  const sendToTv = () => sendTo("tv");

  // The TV is idle and videos go to it: Play sends this video there.
  const castCurrent = () => {
    if (!current) onOpenLibrary();
    else if (!sending) pickForTv(current);
  };

  const tvSkip = (delta) => {
    const { position, duration: total } = tvNow() || {};
    if (total > 0) tvPress("seek", Math.max(0, Math.min(total, (Number(position) || 0) + delta)));
  };

  // What the keyboard and the system's controls do. While the TV has the
  // video they steer the TV, and must not start it here.
  let controls;
  if (tvMode) {
    controls = {
      play: () => tvPress("resume"),
      pause: () => tvPress("pause"),
      toggle: () => tvPress("toggle"),
      step: (delta) => tvPress(delta > 0 ? "next" : "previous"),
      seekTo: (seconds) => tvPress("seek", seconds),
      seekBy: tvSkip,
      mute: () => tvPress("mute", !tvNow()?.muted),
    };
  } else if (remote) {
    controls = { play: castCurrent, toggle: castCurrent };
  } else {
    controls = {
      play: () => playerRef.current?.isPlaying() || playPause(),
      pause: () => playerRef.current?.isPlaying() && playPause(),
      toggle: playPause,
      step,
      seekTo,
      seekBy,
      ...(canSetVolume() ? { louder: () => setVolume(sound.volume + VOLUME_STEP), quieter: () => setVolume(sound.volume - VOLUME_STEP) } : null),
      mute: toggleMute,
      fullscreen: () => toggleFullscreen(stageRef.current, videoRef.current),
    };
  }
  controls.back = controls.seekBy && (() => controls.seekBy(-SKIP_SECONDS));
  controls.forward = controls.seekBy && (() => controls.seekBy(SKIP_SECONDS));
  controls.next = controls.step && (() => controls.step(1));
  controls.previous = controls.step && (() => controls.step(-1));

  const system = useEvent((name, value) => {
    if (current || tvMode) controls[name]?.(value);
  });
  useEffect(() => {
    videoSession.bind({
      play: () => system("play"),
      pause: () => system("pause"),
      seekbackward: (details) => system("seekBy", -(details?.seekOffset || SKIP_SECONDS)),
      seekforward: (details) => system("seekBy", details?.seekOffset || SKIP_SECONDS),
      seekto: (details) => Number.isFinite(details?.seekTime) && system("seekTo", details.seekTime),
      previoustrack: () => system("step", -1),
      nexttrack: () => system("step", 1),
    });
    return videoSession.clear;
  }, [system]);

  // The last video that was saved has no poster. The library's copy does.
  const listed = movies[place] || current;
  const media = mediaDescription(listed);
  const mediaText = JSON.stringify(media);
  useEffect(() => {
    videoSession.describe(JSON.parse(mediaText));
  }, [mediaText]);

  const { isPlaying, isPaused, opening, buffering, ended, error } = state;
  useEffect(() => {
    videoSession.state(isPlaying ? (isPaused ? "paused" : "playing") : "none");
    onPlaybackChange({ isPlaying, isPaused });
  }, [isPlaying, isPaused, onPlaybackChange]);

  // Music that starts ends the video, and a video that starts ends the music.
  // The place is saved, so the video is among what can be continued. A window
  // that is in view stays, for the music.
  const end = useEvent(() => {
    letGo(true);
    if (module.minimized || desk.phone) onClose(module.key);
  });
  useEffect(() => (isPlaying ? soundPlayer("video", end) : undefined), [isPlaying, end]);
  const sounding = isPlaying && !isPaused;
  useEffect(() => {
    if (sounding) takeSound("video");
  }, [sounding]);

  useEffect(() => {
    const tell = () => videoSession.position(isPlaying ? duration : 0, clock.get());
    tell();
    return clock.subscribe(tell);
  }, [isPlaying, duration, clock]);

  // The place is saved when the page is left or the window is closed.
  const leave = useEvent(() => saveWatch());
  useEffect(() => {
    const onHide = () => document.visibilityState === "hidden" && leave();
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", leave);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", leave);
      leave();
      onPlaybackChange({ isPlaying: false, isPaused: false });
    };
  }, [leave, onPlaybackChange]);

  const playing = isPlaying && !isPaused;
  // The controls stay up while the video is not moving, a menu is open, or
  // the bar is being dragged. While it plays they hide after a moment.
  const controlsVisible = Boolean(current) && !remote && (controlsOn || !playing || Boolean(menu.anchor) || scrubbing);
  controlsVisibleRef.current = controlsVisible;

  const hideLater = () => {
    clearTimeout(hideTimerRef.current);
    hideTimerRef.current = setTimeout(() => (holdControlsRef.current ? hideLater() : setControlsOn(false)), HIDE_CONTROLS_MS);
  };
  const revealControls = () => {
    setControlsOn(true);
    hideLater();
  };
  const hideControls = () => {
    clearTimeout(hideTimerRef.current);
    holdControlsRef.current = false;
    setControlsOn(false);
  };

  const fullscreen = useFullscreen(stageRef, videoRef);
  useEffect(() => {
    if (fullscreen) revealControls();
    else hideControls();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fullscreen]);

  // One click plays and pauses, and two fill the screen, so the first waits
  // to see whether there is a second.
  const onStageClick = () => {
    if (remote) return;
    // On a touch screen the first tap on a playing video brings the
    // controls up. The next tap pauses.
    if (tapRef.current.touch && tapRef.current.hidden && current) {
      tapRef.current.hidden = false;
      revealControls();
      return;
    }
    if (clickTimerRef.current) {
      clearTimeout(clickTimerRef.current);
      clickTimerRef.current = 0;
      return;
    }
    clickTimerRef.current = setTimeout(() => {
      clickTimerRef.current = 0;
      controls.toggle();
    }, 280);
  };
  const onStageDoubleClick = (event) => {
    event.preventDefault();
    event.stopPropagation();
    clearTimeout(clickTimerRef.current);
    clickTimerRef.current = 0;
    controls.fullscreen?.();
  };

  usePlayerKeys(
    cardRef,
    () => controls,
    () => !remote && revealControls()
  );

  // When an episode ends and the next one of the same show is on the shelf,
  // a card counts down and then plays it. A movie, or the last episode,
  // just stops.
  const nextEpisode = sameShow(listed, nextFile) ? nextFile : null;
  const upNext = ended && !state.nextOff && !remote ? nextEpisode : null;

  // What to watch after it: in the card's panel, and over the picture once
  // it has come to its end.
  const through = ended && !upNext && !remote;
  const about = useMemo(() => {
    if (!listed) return null;
    const title = libraryTitle(listed);
    return isEpisode(listed) ? { kind: "show", title, year: listed.year || 0 } : { kind: "movie", title, year: listed.year || 0, imdb: listed.imdbId || "" };
  }, [listed]);
  const similar = useSimilar(!module.minimized || state.nearEnd || through ? about : null, library);

  const seekable = Boolean(current) && duration > 0;
  const container = fullscreen ? stageRef.current : undefined;
  const opens = (name) => (event) => setMenu({ name, anchor: event.currentTarget });
  const asOptions = (list) => list.map(({ index, label }) => ({ value: index, label }));
  const choice = {
    speed: { options: SPEEDS, value: rate, onPick: chooseRate },
    audio: { options: asOptions(tracks.audios), value: tracks.audio, onPick: chooseAudio },
    subtitles: { options: [{ value: -1, label: "Off" }, ...asOptions(tracks.subs)], value: tracks.sub, onPick: chooseSubtitle },
  }[menu.name];

  // What the TV plays, as the library lists it. With the TV idle, the video
  // that would be sent there.
  const tvFile = tvMode ? movies.find((item) => item.path === tvPath) || (current?.path === tvPath ? current : null) : listed;
  const tvParts = tvFile
    ? titleParts(tvFile)
    : tvMode
    ? { title: stripExtension(tvPath.split("/").pop()), subtitle: "" }
    : { title: "Nothing playing", subtitle: "Pick something from your library" };

  // The pieces of the controls: the card's rows, and the bar over the
  // picture while it fills the screen.
  const timeline = (props) => (
    <Progress
      clock={clock}
      buffer={buffer}
      duration={seekable ? duration : 0}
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
    <Transport
      playing={playing}
      again={ended}
      // With nothing on, Play goes to the videos to pick one.
      onToggle={current ? playPause : onOpenLibrary}
      onPrevious={place > 0 ? () => step(-1) : null}
      onNext={nextFile ? () => step(1) : null}
      nextLabel={nextEpisode ? `Next: ${shortCode(nextEpisode)}` : "Next"}
      onBack={seekable ? controls.back : null}
      onForward={seekable ? controls.forward : null}
      {...props}
    />
  );
  const choices = (
    <>
      <PlayerButton className="pc-speed" label="Playback speed" active={rate !== 1} onClick={opens("speed")}>
        <Box component="span" sx={{ fontSize: "0.8125rem", fontWeight: 700 }}>
          {rate}×
        </Box>
      </PlayerButton>
      {tracks.audios.length > 1 ? (
        <PlayerButton className="pc-choice" label="Audio" onClick={opens("audio")}>
          <AudiotrackRoundedIcon />
        </PlayerButton>
      ) : null}
      {tracks.subs.length ? (
        <PlayerButton className="pc-choice" label="Subtitles" active={tracks.sub >= 0} onClick={opens("subtitles")}>
          <ClosedCaptionRoundedIcon />
        </PlayerButton>
      ) : null}
    </>
  );
  // The button for the TV is the same one, there and back, in the same place
  // as the music's, and so is its line in the menu.
  const toTv = {
    tv: tvPlugged,
    // While a device of the network has the video, the way back is in its
    // list, and this button moves the video to the TV.
    on: remote && !castOn,
    back: "Watch here instead",
    disabled: sending || (!remote && !current),
    onSend: sendToTv,
    onBack: playHere,
  };
  const tvButton = <TvSwitch {...toTv} />;
  // The list of what else there is to play on: the devices of the network,
  // and on an iPhone its own AirPlay.
  const toCast = { ...castButton(castOn), disabled: sending || (!current && !castOn), onClick: (event) => setCastAnchor(event.currentTarget) };
  const castSwitch = (
    <PlayerButton className="pc-tv" label={toCast.label} active={toCast.active} aria-haspopup="menu" disabled={toCast.disabled} onClick={toCast.onClick}>
      <toCast.icon />
    </PlayerButton>
  );
  // A video that is repackaged as it plays is not one AirPlay can take.
  const airPlay = !remote && current ? ownCast(videoRef.current) : null;
  const fullscreenButton = (
    <PlayerButton label={fullscreen ? "Exit full screen" : "Full screen"} hint="F" onClick={controls.fullscreen} disabled={!current}>
      {fullscreen ? <FullscreenExitRoundedIcon /> : <FullscreenRoundedIcon />}
    </PlayerButton>
  );
  const volume = <VolumeControl {...sound} onVolume={setVolume} onToggleMute={toggleMute} />;
  const stopButton = (size) => (
    <PlayerButton className="pc-stop" label="Stop and close" size={size} onClick={stop}>
      <StopRoundedIcon />
    </PlayerButton>
  );

  // The bar over the picture, while it fills the screen and the card's own
  // rows are out of sight.
  const bar = (
    <Box
      {...ownClicks}
      onPointerEnter={(event) => {
        holdControlsRef.current = event.pointerType === "mouse";
      }}
      onPointerLeave={() => {
        holdControlsRef.current = false;
      }}
      sx={{ minWidth: 0, pointerEvents: controlsVisible ? "auto" : "none" }}
    >
      <ControlBar timeline={timeline()} choices={choices} transport={transport()}>
        {volume}
        {canPopOut ? (
          <PlayerButton className="pc-pip" label={pip ? "Back to the page" : "Picture in picture"} active={pip} onClick={togglePip} disabled={!seekable}>
            <PictureInPictureAltRoundedIcon />
          </PlayerButton>
        ) : null}
        {fullscreenButton}
      </ControlBar>
    </Box>
  );

  // The name leads to the page in the library: the show, and the episode.
  const parts = listed ? titleParts(listed) : { title: "Nothing playing", subtitle: "Put something on, and it's right here." };
  const openTitle = () => openLibraryPage(isEpisode(listed) ? { title: libraryTitle(listed) } : { file: listed });

  // Dragged out of the page, the film itself goes into picture-in-picture. It
  // is back in the card when that is put away and opened again.
  const poppedRef = useRef(false);
  const popOut = () =>
    videoRef.current.requestPictureInPicture().then(() => {
      poppedRef.current = true;
    });
  useEffect(() => {
    if (module.minimized || !poppedRef.current) return;
    poppedRef.current = false;
    if (document.pictureInPictureElement === videoRef.current) document.exitPictureInPicture().catch(() => {});
  }, [module.minimized]);

  // The card has the keyboard when it opens, so that Space plays and pauses.
  useEffect(() => {
    if (!module.minimized) cardRef.current?.focus({ preventScroll: true });
  }, [module.minimized]);

  // While a video plays here, the TV's remote leaves the controls to this card.
  useDocked("video", Boolean(isPlaying && !remote));

  // One card shows at a time. With nothing on here, this one makes way for
  // the music's while the TV plays music, which that card is the remote of.
  const madeWay = !desk.phone && !isPlaying && !tvMode && Boolean(tvStatus?.available) && tvStatus.kind === "music";

  const remoteIsOut = cardOut && remote;
  useEffect(() => {
    if (!remoteIsOut) return undefined;
    remoteOut.set(true);
    return () => remoteOut.set(false);
  }, [remoteIsOut]);

  // On a phone, while another app is in view, what plays has a row over the
  // tabs: the film itself, small, or what the TV has.
  const inRow = desk.phone && Boolean(module.minimized);
  // A film that was popped out is in its own window, and needs no row.
  const rowHere = inRow && isPlaying && !remote && !pip;
  const rowTv = inRow && tvMode && !soundOwner && Boolean(tvStatus?.available);
  // Where the film is drawn. It is in one of the three at any time, and in
  // the card's picture whenever it is not here to be seen.
  const where = rowHere ? "row" : !current || remote || desk.phone || tall || fullscreen ? "picture" : "art";
  const small = { flex: "0 0 auto", width: 78, height: 44, borderRadius: "6px", overflow: "hidden", bgcolor: "#000" };
  const smallVideo = <Box ref={holdVideo} sx={{ ...small, "& > video": { display: "block", width: "100%", height: "100%", objectFit: "cover" } }} />;

  // What lies over the picture while the video is here and not on the TV.
  const nextOffered = through && similar.here.length + similar.away.length > 0;
  const nothing = looked && !current && !opening;
  const still = current && !playing && !opening && !buffering && !error && !upNext;
  const overlays = (
    <>
      {nothing ? <NothingOn /> : null}
      {job && current ? (
        <ConvertPanel
          job={job}
          changes={listed.changes || current.changes}
          onConvert={canConvert ? askConvert : undefined}
          onTv={tvPlugged === "ready" ? sendToTv : undefined}
          sending={sending}
        />
      ) : null}
      {error && !opening && !job ? <PlayerError>{error}</PlayerError> : null}
      <Waiting show={Boolean(opening || (buffering && !error))} videoRef={videoRef} />
      {still && !job && !nextOffered ? <BigPlay again={ended} /> : null}
      {flash ? <SkipFlash key={flash.id} back={flash.back} /> : null}
      {current && fullscreen ? <TitleStrip file={listed} visible={controlsVisible} /> : null}
      {nextOffered ? <WatchNext {...similar} onOpen={openLibraryPage} onPlay={playVideo} /> : null}
      {upNext ? <UpNext key={upNext.path} file={upNext} onPlay={playVideo} onCancel={() => show({ nextOff: true })} /> : null}
      {fullscreen ? (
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
          }}
        >
          <PlayerPortal.Provider value={container || null}>{bar}</PlayerPortal.Provider>
        </Box>
      ) : null}
    </>
  );

  // The picture's place in the card. The video is always in it, so that it
  // plays on while the card is put away, and it is what fills the screen.
  const picture = (
    <Box
      ref={stageRef}
      aria-label="Video player"
      onClick={onStageClick}
      onDoubleClick={onStageDoubleClick}
      onMouseEnter={revealControls}
      onMouseMove={revealControls}
      onMouseLeave={hideControls}
      onPointerDown={(event) => {
        tapRef.current = { touch: event.pointerType !== "mouse", hidden: !controlsVisibleRef.current };
      }}
      sx={{
        position: "absolute",
        inset: 0,
        containerType: "size",
        // With nothing on it is a part of the card, and not a dark screen.
        bgcolor: nothing && !remote ? "transparent" : "black",
        overflow: "hidden",
        cursor: fullscreen && current && !controlsVisible ? "none" : "inherit",
        outline: "none",
        "&:fullscreen": { cursor: current && !controlsVisible ? "none" : "default" },
      }}
    >
      <Box ref={where === "picture" ? holdVideo : undefined} sx={{ position: "absolute", inset: 0, "& > video": { display: "block", width: "100%", height: "100%", objectFit: "contain" } }} />
      {!remote ? overlays : looked ? (
        <TvScreen idle={!tvMode} empty={!tvMode && !current} title={tvParts.title} subtitle={tvParts.subtitle} art={tvFile ? stillArt(tvFile) : ""} onPlay={castCurrent} busy={sending} />
      ) : null}
    </Box>
  );

  // Beside the name in a card with no room for the picture: the film itself
  // while it is here, and a still of it while the TV has it.
  const stillOf = (file) => (
    <Box sx={{ ...librarySx, flex: "0 0 auto", width: 78, "& .lib-art": { ...librarySx["& .lib-art"], height: 44, aspectRatio: "auto", borderRadius: "6px", boxShadow: "none" } }}>
      <Art src={file ? stillThumb(file) : ""} />
    </Box>
  );
  const filmBeside = where === "art";
  const art = filmBeside ? smallVideo : stillOf(remote ? tvFile : listed);
  const row = rowTv ? (
    <TvRow status={tvStatus} title={tvParts.title} subtitle={tvParts.subtitle} art={stillOf(tvFile)} onOpen={openPlayer} />
  ) : rowHere ? (
    <PlayerDock label="Video player">
      <MiniPlayer line={<Played clock={clock} duration={duration} />} art={smallVideo} title={parts.title} subtitle={parts.subtitle} openLabel="Open the player" onOpen={openPlayer}>
        <PlayButton playing={playing} again={ended} onClick={playPause} />
        <PlayerButton label={nextEpisode ? `Next: ${shortCode(nextEpisode)}` : "Next"} size={38} disabled={!nextFile} onClick={() => step(1)}>
          <SkipNextRoundedIcon />
        </PlayerButton>
      </MiniPlayer>
    </PlayerDock>
  ) : null;
  const panel = about
    ? {
        label: "More like this",
        icon: VideoLibraryRoundedIcon,
        render: ({ close }) => (
          <>
            <PanelHead title="More like this" onClose={close} />
            <Box sx={{ ...librarySx, ...scrollbarSx, flex: "1 1 auto", minHeight: 0, overflowY: "auto", px: 1.5, pb: 1.5 }}>
              <SuggestionGrid {...similar} onOpen={openLibraryPage} onPlay={playVideo} />
            </Box>
          </>
        ),
      }
    : undefined;

  // Sharing is an admin's. The link can start at the moment that plays,
  // here or on the TV.
  const position = useEvent(() => {
    if (tvMode) return tvFile ? { path: tvFile.path, seconds: tvControls.share * (Number(tvFile.duration) || 0) } : null;
    return current ? { path: listed.path, seconds: clock.get() } : null;
  });
  // A link made on the video's page in the library starts where it plays too.
  useEffect(() => tellPosition("video", position), [position]);
  const shareHere = isAdmin && current ? () => shareVideo(listed, () => position()?.seconds) : undefined;
  const shareOnTv = isAdmin && tvFile ? () => shareVideo(tvFile, tvMode ? () => position()?.seconds : undefined) : undefined;

  // The card's rows: the video's own, or the TV's while the TV has the video.
  const rows = remote
    ? {
        title: tvParts.title,
        subtitle: tvMode ? <OnTv detail={tvParts.subtitle} /> : tvParts.subtitle,
        stop: tvMode ? tvControls.stop : null,
        timeline: tvMode ? tvControls.timeline() : null,
        transport: tvMode ? tvControls.transport() : <PlayButton onClick={castCurrent} disabled={sending} aria-label={current ? "Play on the TV" : "Open library"} />,
        left: (
          <>
            {tvControls.audio}
            {tvControls.subtitles}
            {tvControls.resolution}
          </>
        ),
        right: (
          <>
            {tvMode ? tvControls.volume : null}
            {castSwitch}
            {tvButton}
          </>
        ),
        // A video is shared from here too while the TV has it, as a song is.
        onShare: shareOnTv,
        actions: [shareOnTv && { label: "Share a link", icon: IosShareRoundedIcon, onClick: shareOnTv }, toCast, tvSwitch(toTv), ...(tvMode ? tvControls.actions : [])],
      }
    : {
        title: parts.title,
        subtitle: parts.subtitle,
        stop: current ? stopButton(32) : null,
        timeline: timeline(),
        transport: transport(),
        left: choices,
        right: (
          <>
            {volume}
            {castSwitch}
            {tvButton}
            {fullscreenButton}
          </>
        ),
        onShare: shareHere,
        actions: [
          { label: rate === 1 ? "Playback speed" : `Playback speed: ${rate}×`, icon: SpeedRoundedIcon, active: rate !== 1, disabled: !current, onClick: opens("speed") },
          tracks.audios.length > 1 && { label: "Audio", icon: AudiotrackRoundedIcon, onClick: opens("audio") },
          tracks.subs.length > 0 && { label: "Subtitles", icon: ClosedCaptionRoundedIcon, active: tracks.sub >= 0, onClick: opens("subtitles") },
          shareHere && { label: "Share a link", icon: IosShareRoundedIcon, onClick: shareHere },
          toCast,
          tvSwitch(toTv),
          canPopOut && { label: pip ? "Back to the card" : "Picture in picture", icon: PictureInPictureAltRoundedIcon, active: pip, disabled: !seekable, onClick: togglePip },
          { label: "Full screen", icon: FullscreenRoundedIcon, disabled: !current, onClick: controls.fullscreen },
          current && { label: "Stop and close", icon: StopRoundedIcon, onClick: stop },
        ],
      };

  return (
    <>
      <PlayerCard
        kind={remote ? "tv" : "video"}
        label={remote ? "TV remote" : "Video player"}
        page={desk.phone}
        hidden={Boolean(module.minimized) || madeWay}
        cardRef={cardRef}
        filling={fullscreen}
        empty={nothing && !remote}
        onClose={stop}
        onPopOut={!remote && current ? popOut : undefined}
        card={remote ? { title: tvParts.title, subtitle: [whereLabel, tvParts.subtitle].filter(Boolean).join(" · "), art: tvFile ? stillArt(tvFile) : "", progress: () => tvControls.share } : undefined}
        onOut={setCardOut}
        onShape={setTall}
        art={art}
        artLabel="Open the full player"
        onArt={filmBeside ? "grow" : undefined}
        titleLabel="Open its page in the library"
        onTitle={listed ? openTitle : undefined}
        picture={picture}
        panel={panel}
        {...rows}
      />
      {row}
      {remote ? tvControls.menus : null}
      <CastMenu
        anchor={castAnchor}
        kind="video"
        playing={castDevice}
        back="Watch here instead"
        onBack={playHere}
        own={airPlay && { ...airPlay, pick: () => airPlay.pick().catch((err) => err?.name === "AbortError" || notify("AirPlay did not open. Start the video first, then try again.", { severity: "error" })) }}
        disabled={!current || sending}
        onPick={sendTo}
        onClose={() => setCastAnchor(null)}
      />
      <ChoiceMenu
        {...playerMenu}
        {...choice}
        container={container}
        anchor={menu.anchor}
        onClose={() => setMenu({ name: menu.name, anchor: null })}
      />
    </>
  );
}
