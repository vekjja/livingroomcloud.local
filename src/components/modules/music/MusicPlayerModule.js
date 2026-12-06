import React, { useMemo, useState, useEffect, useRef } from "react";
import Module from "../Module";
import { moduleScrollbarSx, resizedModule } from "../moduleConfig";
import InfoCard from "../../common/InfoCard";
import { SECTIONS } from "../../common/SectionTitle";
import { Box, ButtonBase, IconButton, InputBase, Skeleton, Slider, Tooltip, Typography } from "@mui/material";
import { alpha } from "@mui/material/styles";
import CastRoundedIcon from "@mui/icons-material/CastRounded";
import CloseIcon from "@mui/icons-material/Close";
import LibraryMusicOutlinedIcon from "@mui/icons-material/LibraryMusicOutlined";
import MusicNoteRoundedIcon from "@mui/icons-material/MusicNoteRounded";
import PauseRoundedIcon from "@mui/icons-material/PauseRounded";
import PlayArrowRoundedIcon from "@mui/icons-material/PlayArrowRounded";
import RepeatOneRoundedIcon from "@mui/icons-material/RepeatOneRounded";
import RepeatRoundedIcon from "@mui/icons-material/RepeatRounded";
import SearchIcon from "@mui/icons-material/Search";
import ShuffleRoundedIcon from "@mui/icons-material/ShuffleRounded";
import SkipNextRoundedIcon from "@mui/icons-material/SkipNextRounded";
import SkipPreviousRoundedIcon from "@mui/icons-material/SkipPreviousRounded";
import StopRoundedIcon from "@mui/icons-material/StopRounded";
import TvRoundedIcon from "@mui/icons-material/TvRounded";
import VolumeDownRoundedIcon from "@mui/icons-material/VolumeDownRounded";
import VolumeOffRoundedIcon from "@mui/icons-material/VolumeOffRounded";
import VolumeUpRoundedIcon from "@mui/icons-material/VolumeUpRounded";
import { fetchAudioInfo, fileUrl, libraryLabel, listLibraryFiles } from "../../../utils/files";
import { useSessionState } from "../moduleSession";
import { notify } from "../../../utils/notify";
import { tvPlay, useTvHost, useTvStatus } from "../../../utils/tv";
import { Scrubber } from "../movie/PlayerControls";
import { ArtTile, Equalizer, formatFileSize, formatTime, parseTrack, trackHue } from "./musicUi";
import { useOpenToolbarView } from "../../toolbar/toolbarView";
import { TvNowPlaying } from "../../tv/TvRemote";

const MUTED = "rgba(255, 255, 255, 0.62)";
const REPEAT_MODES = ["all", "one", "off"];

// The toolbar window and the dashboard card are separate mounts. Playback
// lives here so moving the player does not pause the song.
const musicHandoff = {
  ui: null,
  snapshot: null,
  stop: null,
  stopNotify: null,
  stopTimer: 0,
  refs: null,
};

// The song plays through one ordinary audio element that reads the file
// over HTTP. The browser does the buffering and the seeking, keeps playing
// when the phone locks, and can hand the same address to a cast device.
function musicRefs() {
  if (!musicHandoff.refs) {
    const ref = (value) => ({ current: value });
    musicHandoff.refs = {
      audio: ref(null),
      // Counts song changes, so an answer about an earlier song is dropped.
      trackSeq: ref(0),
      // The length the server read from the file. The player's own figure
      // is a guess until the whole song has loaded.
      knownDuration: ref(0),
      volume: ref(0.7),
      isSeeking: ref(false),
    };
  }
  return musicHandoff.refs;
}

export default function MusicPlayerModule({
  config,
  globalConfig,
  onUpdate,
  onDelete,
  deviceOnline = true,
  onMusicPlaybackChange,
  panel = false,
}) {
  const moduleKey = config?.key;
  const owner = useRef({}).current;
  const [musicFiles, setMusicFiles] = useState([]);
  // Where the music folder really is. The setting may only name the library.
  const [musicRoot, setMusicRoot] = useState(config?.musicDir || "/Music");
  const [currentTrack, setCurrentTrack] = useState(
    () => musicHandoff.snapshot?.currentTrack ?? null
  );
  const [currentTrackIndex, setCurrentTrackIndex] = useState(
    () => musicHandoff.snapshot?.currentTrackIndex ?? -1
  );
  const [isPlaying, setIsPlaying] = useState(
    () => !!musicHandoff.snapshot?.isPlaying
  );
  const [isPaused, setIsPaused] = useState(
    () => !!musicHandoff.snapshot?.isPaused
  );
  const [loading, setLoading] = useState(false);
  // False until the first listing comes back, so an unread folder is not reported as empty.
  const [listed, setListed] = useState(false);
  const [searchQuery, setSearchQuery] = useSessionState("music", "searchQuery", "");
  const [duration, setDuration] = useState(
    () => musicHandoff.snapshot?.duration ?? 0
  );
  const [trackMeta, setTrackMeta] = useState(
    () => musicHandoff.snapshot?.trackMeta ?? null
  );
  const [currentTime, setCurrentTime] = useState(
    () => musicHandoff.snapshot?.currentTime ?? 0
  );
  const [seekPreviewTime, setSeekPreviewTime] = useState(null);
  const [volume, setVolume] = useState(() => musicHandoff.snapshot?.volume ?? 0.7);
  const [isCasting, setIsCasting] = useState(
    () => !!musicHandoff.snapshot?.isCasting
  );
  // "all" goes round the list, which is what the player always did. "one"
  // plays the same song again, and "off" stops after the last song.
  const [shuffle, setShuffle] = useSessionState("music", "shuffle", false);
  const [repeat, setRepeat] = useSessionState("music", "repeat", "all");
  const lastVolumeRef = useRef(0.7);
  // The screen plugged into the device, when it has one.
  const tv = useTvStatus();
  const toolbarView = useOpenToolbarView();
  const [sendingToTv, setSendingToTv] = useState(false);

  const shared = musicRefs();
  const audioRef = shared.audio;
  const trackSeqRef = shared.trackSeq;
  const knownDurationRef = shared.knownDuration;
  const volumeRef = shared.volume;
  const isSeekingRef = shared.isSeeking;
  volumeRef.current = volume;

  // Supported audio file extensions
  const AUDIO_EXTENSIONS = [".mp3", ".wav", ".ogg", ".m4a", ".aac", ".flac"];

  const filteredMusicFiles = useMemo(() => {
    const q = (searchQuery || "").trim().toLowerCase();
    if (!q) return musicFiles;
    return (musicFiles || []).filter((f) =>
      libraryLabel(f, musicRoot).toLowerCase().includes(q)
    );
  }, [musicFiles, searchQuery, musicRoot]);

  const hasSearchFilter = Boolean((searchQuery || "").trim());

  // Initialize audio element. A second mount adopts the element already playing.
  useEffect(() => {
    clearTimeout(musicHandoff.stopTimer);
    if (!audioRef.current) {
      const audio = new Audio();
      audio.volume = volumeRef.current;
      audio.preload = "auto";
      audio.playsInline = true;
      audio.setAttribute("playsinline", "true");
      audio.setAttribute("webkit-playsinline", "true");

      const ui = () => musicHandoff.ui;

      // A stopped player has no source. Events that trail in after a stop
      // must not bring the old song's state back.
      const loaded = () => Boolean(audio.getAttribute("src"));

      const readDuration = () => {
        if (knownDurationRef.current > 0) return;
        const d = Number(audio.duration);
        if (Number.isFinite(d) && d > 0) ui()?.setDuration(d);
      };
      audio.addEventListener("loadedmetadata", readDuration);
      audio.addEventListener("durationchange", readDuration);

      audio.addEventListener("timeupdate", () => {
        if (isSeekingRef.current || !loaded()) return;
        const t = Number(audio.currentTime);
        if (Number.isFinite(t)) ui()?.setCurrentTime(t);
      });

      audio.addEventListener("ended", () => {
        if (loaded()) ui()?.skipNext();
      });

      audio.addEventListener("error", () => {
        if (!loaded()) return;
        console.error("🎵 Audio error:", audio.error?.message || audio.error?.code);
        ui()?.setIsPlaying(false);
        ui()?.setIsPaused(false);
        ui()?.failed();
      });

      audio.addEventListener("play", () => {
        ui()?.setIsPlaying(true);
        ui()?.setIsPaused(false);
      });

      audio.addEventListener("pause", () => {
        // The end of a song pauses the element too. That is not a pause.
        if (!loaded() || audio.ended) return;
        ui()?.setIsPaused(true);
      });

      if ("remote" in audio) {
        const handleRemoteStateChange = () => {
          const state = audio.remote.state;
          ui()?.setIsCasting(state === "connected");
          console.log("🎵 Cast state:", state);
        };

        audio.remote.addEventListener("connect", handleRemoteStateChange);
        audio.remote.addEventListener("connecting", handleRemoteStateChange);
        audio.remote.addEventListener("disconnect", handleRemoteStateChange);
      }

      audioRef.current = audio;
    }

    return () => {
      musicHandoff.stopTimer = setTimeout(() => {
        if (musicHandoff.ui?.owner !== owner) return;
        musicHandoff.ui = null;
        musicHandoff.snapshot = null;
        try {
          musicHandoff.stop?.();
        } catch {
          // ignore
        }
        musicHandoff.stopNotify?.();
      }, 0);
    };
  }, [owner]);

  // Load every song in the music library, folders included.
  const loadMusicFiles = async () => {
    setLoading(true);
    try {
      const { root, files } = await listLibraryFiles(
        config?.musicDir || "/Music",
        AUDIO_EXTENSIONS
      );
      setMusicRoot(root);
      setMusicFiles(files);
    } catch (error) {
      console.warn("🎵 Error loading music files:", error.message || error);
      setMusicFiles([]);
    } finally {
      setLoading(false);
      setListed(true);
    }
  };

  // Load the list when the server is there and when the folder changes.
  useEffect(() => {
    if (deviceOnline) loadMusicFiles();
  }, [deviceOnline, config?.musicDir]);

  const stopStream = () => {
    trackSeqRef.current += 1;
    knownDurationRef.current = 0;
    const audio = audioRef.current;
    if (!audio) return;
    try {
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
    } catch {
      // ignore
    }
  };

  // Point the player at the song and start it. This runs inside the tap
  // that chose the song, which is what lets a phone start the sound.
  const handleSelectTrack = (file, index) => {
    const audio = audioRef.current;
    if (!audio || !file) return;

    const mySeq = (trackSeqRef.current += 1);
    const size = Number(file.size) || 0;
    knownDurationRef.current = 0;
    setDuration(0);
    setTrackMeta(size ? { durationMs: 0, bitrate: 0, sampleRate: 0, size } : null);
    setCurrentTrack(file);
    setCurrentTrackIndex(index);
    setCurrentTime(0);
    setIsPlaying(true);
    setIsPaused(false);

    const filePath = file.path || `${musicRoot}/${file.name}`;
    // The size is part of the address so a replaced file is not played from
    // a copy the browser kept.
    audio.src = `${fileUrl(filePath)}${size ? `&v=${size}` : ""}`;
    const started = audio.play();
    if (started && typeof started.catch === "function") {
      started.catch((error) => {
        if (mySeq !== trackSeqRef.current || error?.name === "AbortError") return;
        if (error?.name === "NotAllowedError") {
          // The browser wants a tap first. The song is ready and waits.
          musicHandoff.ui?.setIsPaused(true);
          return;
        }
        console.error("🎵 Could not start the song:", error);
      });
    }

    // The server reads the length and encoding from the file itself, so
    // they show before the song has loaded.
    fetchAudioInfo(filePath)
      .then((info) => {
        if (mySeq !== trackSeqRef.current) return;
        const durationMs = Number(info?.durationMs) || 0;
        if (durationMs > 0) {
          knownDurationRef.current = durationMs / 1000;
          musicHandoff.ui?.setDuration(durationMs / 1000);
        }
        musicHandoff.ui?.setTrackMeta({
          durationMs,
          bitrate: Number(info?.bitrate) || 0,
          sampleRate: Number(info?.sampleRate) || 0,
          size: Number(info?.size) || size,
        });
      })
      .catch(() => {
        // The player still shows its own length.
      });
  };

  const handlePlayPause = async () => {
    if (!currentTrack && musicFiles.length > 0) {
      handleSelectTrack(musicFiles[0], 0);
      return;
    }
    if (!currentTrack) return;

    const audio = audioRef.current;
    if (!audio) return;
    if (isPlaying && !isPaused) {
      audio.pause();
      return;
    }
    if (!audio.getAttribute("src")) {
      handleSelectTrack(currentTrack, currentTrackIndex);
      return;
    }
    try {
      await audio.play();
    } catch (error) {
      console.error("🎵 Error playing audio:", error);
    }
  };

  const handleStop = () => {
    stopStream();
    setCurrentTime(0);
    setIsPlaying(false);
    setIsPaused(false);
  };

  const randomIndex = () => {
    if (musicFiles.length < 2) return 0;
    let next = currentTrackIndex;
    while (next === currentTrackIndex) next = Math.floor(Math.random() * musicFiles.length);
    return next;
  };

  // Handle skip next
  const handleSkipNext = () => {
    if (musicFiles.length === 0) return;
    const nextIndex = shuffle ? randomIndex() : (currentTrackIndex + 1) % musicFiles.length;
    handleSelectTrack(musicFiles[nextIndex], nextIndex);
  };

  // A song that reaches its end follows the repeat setting. The Next button
  // always moves on.
  const handleTrackEnded = () => {
    if (musicFiles.length === 0) return;
    if (repeat === "one" && currentTrack) {
      handleSelectTrack(currentTrack, currentTrackIndex);
      return;
    }
    if (repeat === "off" && !shuffle && currentTrackIndex >= musicFiles.length - 1) {
      handleStop();
      return;
    }
    handleSkipNext();
  };

  // Previous goes back to the start of the song first, then to the song before.
  const handleSkipPrevious = () => {
    if (musicFiles.length === 0) return;
    if (currentTime > 3 && applySeek(0)) return;
    const prevIndex =
      currentTrackIndex <= 0 ? musicFiles.length - 1 : currentTrackIndex - 1;
    handleSelectTrack(musicFiles[prevIndex], prevIndex);
  };

  const cycleRepeat = () => {
    setRepeat((mode) => REPEAT_MODES[(REPEAT_MODES.indexOf(mode) + 1) % REPEAT_MODES.length]);
  };

  const toggleMute = () => {
    if (volume > 0) {
      lastVolumeRef.current = volume;
      handleVolumeChange(null, 0);
    } else {
      handleVolumeChange(null, (lastVolumeRef.current || 0.7) * 100);
    }
  };

  // Handle volume change
  const handleVolumeChange = (event, newValue) => {
    const newVolume = newValue / 100;
    setVolume(newVolume);
    volumeRef.current = newVolume;
    if (audioRef.current) audioRef.current.volume = newVolume;

    if (isCasting) {
      console.log(
        "🎵 Note: Volume control for cast devices must be adjusted on the device itself"
      );
    }
  };

  const applySeek = (t) => {
    const audio = audioRef.current;
    if (!audio || !audio.getAttribute("src")) return false;
    const limit = knownDurationRef.current || duration || t;
    const tt = Math.max(0, Math.min(Number(t) || 0, limit));
    try {
      audio.currentTime = tt;
    } catch {
      return false;
    }
    setCurrentTime(tt);
    return true;
  };

  const handleSeekChange = (event, newValue) => {
    if (!audioRef.current) return;
    isSeekingRef.current = true;
    const t = Array.isArray(newValue) ? newValue[0] : newValue;
    const tt = Number(t);
    if (!Number.isFinite(tt)) return;
    setSeekPreviewTime(tt);
    setCurrentTime(tt);
  };

  const handleSeekCommit = (event, newValue) => {
    if (!audioRef.current) return;
    const t = Array.isArray(newValue) ? newValue[0] : newValue;
    const tt = Number(t);
    if (!Number.isFinite(tt)) return;
    applySeek(tt);
    isSeekingRef.current = false;
    setSeekPreviewTime(null);
  };

  // Play the list on the screen plugged into the device, from the song and
  // the place it is at here, and pause it here. The TV goes on through the
  // list by itself, and the remote under the dashboard controls it.
  const handlePlayOnTv = async () => {
    if (!musicFiles.length || sendingToTv) return;
    const audio = audioRef.current;
    const index = currentTrack ? Math.max(0, currentTrackIndex) : 0;
    const position = currentTrack && audio?.getAttribute("src") ? audio.currentTime || 0 : 0;
    const paths = musicFiles.map((file) => file.path || `${musicRoot}/${file.name}`);
    if (audio && !audio.paused) audio.pause();
    setSendingToTv(true);
    try {
      await tvPlay({ kind: "music", paths, index, position, shuffle: Boolean(shuffle), repeat });
    } catch (error) {
      notify(error?.message || "Could not play on the TV", { severity: "error", title: "TV" });
    } finally {
      setSendingToTv(false);
    }
  };

  // Handle cast to external device (Chromecast, etc.)
  const handleCast = async () => {
    if (!audioRef.current || !currentTrack) {
      notify("Select and play a track before casting.");
      return;
    }

    // Check if Remote Playback API is available
    if (!("remote" in audioRef.current)) {
      notify("This browser cannot cast. Try Chrome or Edge on a computer.", {
        severity: "warning",
      });
      return;
    }

    try {
      const remote = audioRef.current.remote;

      // Check if remote playback is available
      if (remote.state === "disconnected") {
        console.log("🎵 Opening cast device picker...");
        await remote.prompt();
        console.log("🎵 Cast connected successfully");
      } else if (remote.state === "connecting") {
        notify("Cast is connecting. Please wait.");
      } else if (remote.state === "connected") {
        notify("Already casting. Use your cast device to control playback.");
      }
    } catch (error) {
      console.error("🎵 Cast error:", error);

      // Provide more specific error messages
      if (error.name === "NotSupportedError") {
        notify("This track cannot be cast. Try a different track.", { severity: "error" });
      } else if (error.name === "AbortError") {
        console.log("🎵 Cast selection cancelled by user");
      } else if (error.name === "InvalidStateError") {
        notify("Start playing the track before casting.");
      } else if (error.name === "NotAllowedError") {
        notify("Casting was blocked. Check your browser permissions.", { severity: "error" });
      } else {
        notify(`Could not cast: ${error.message || "unknown error"}.`, { severity: "error" });
      }
    }
  };

  const handleDeleteModule = () => {
    console.log("🗑️ Music player module delete initiated", { moduleKey });
    handleStop();
    if (onDelete && moduleKey !== null && moduleKey !== undefined) {
      onDelete(moduleKey);
    }
  };

  // Closing the toolbar window leaves this player mounted, so the song keeps
  // going. Deleting the dashboard card stops it. Moving the player onto the
  // dashboard adopts the same audio element.
  useEffect(() => {
    musicHandoff.stopNotify = () => {
      onMusicPlaybackChange?.({ isPlaying: false, isPaused: false });
    };
  }, [onMusicPlaybackChange]);

  // Notify parent of playback state changes
  useEffect(() => {
    if (onMusicPlaybackChange) {
      onMusicPlaybackChange({ isPlaying, isPaused });
    }
  }, [isPlaying, isPaused, onMusicPlaybackChange]);

  const trackMetaLabel = (() => {
    if (!currentTrack) return "";
    const parts = [];
    if (trackMeta?.bitrate > 0) {
      parts.push(`${Math.round(trackMeta.bitrate / 1000)} kbps`);
    }
    if (trackMeta?.sampleRate > 0) {
      const khz = trackMeta.sampleRate / 1000;
      parts.push(`${Number.isInteger(khz) ? khz.toFixed(0) : khz.toFixed(1)} kHz`);
    }
    return parts.join(" · ");
  })();

  musicHandoff.ui = {
    owner,
    setDuration,
    setCurrentTime,
    setIsPlaying,
    setIsPaused,
    setTrackMeta,
    setIsCasting,
    skipNext: handleTrackEnded,
    failed: () =>
      notify(`Could not play ${currentTrack?.name || "that song"}.`, { severity: "error" }),
  };
  musicHandoff.snapshot = {
    currentTrack,
    currentTrackIndex,
    isPlaying,
    isPaused,
    duration,
    currentTime,
    volume,
    trackMeta,
    isCasting,
  };
  musicHandoff.stop = stopStream;

  const Frame = panel ? Box : Module;
  const frameProps = panel
    ? {
        sx: {
          display: "flex",
          flexDirection: "column",
          minHeight: 0,
          height: "100%",
          overflow: "hidden",
        },
      }
    : {
        onResize: (size) => onUpdate?.(moduleKey, resizedModule(size)),
        onToggleWide: () => onUpdate?.(moduleKey, { maximized: !config?.maximized }),
        moduleConfig: config,
        online: deviceOnline,
        playback: isPlaying ? (isPaused ? "paused" : "playing") : undefined,
        onDelete: handleDeleteModule,
      };

  const root = musicRoot;
  const playing = isPlaying && !isPaused;
  const hasTracks = musicFiles.length > 0;
  const musicOnTv = Boolean(tv?.available && tv.kind === "music");
  // In its own toolbar view the player is in sight while that view is open;
  // as a card, while it is not minimized or under a toolbar view.
  const inSight = panel ? toolbarView === "music" : !config?.minimized && !toolbarView;
  useTvHost(musicOnTv && inSight, "music");
  const nowInfo = currentTrack ? parseTrack(currentTrack, root) : null;
  const shownTime = isSeekingRef.current && seekPreviewTime !== null ? seekPreviewTime : currentTime;
  const quiet = volume === 0;
  const VolumeIcon = quiet ? VolumeOffRoundedIcon : volume < 0.5 ? VolumeDownRoundedIcon : VolumeUpRoundedIcon;
  const WIDE = "@container music (min-width: 720px)";

  const smallButton = (label, onClick, icon, { active = false, disabled = false, tone } = {}) => (
    <Tooltip title={label} disableTouchListener>
      <span>
        <IconButton
          aria-label={label}
          onClick={onClick}
          disabled={disabled}
          sx={{
            width: 40,
            height: 40,
            color: active ? tone || "primary.main" : "rgba(255,255,255,0.75)",
            "&:hover": { bgcolor: "rgba(255,255,255,0.08)" },
            "&.Mui-disabled": { color: "rgba(255,255,255,0.25)" },
            "& svg": { fontSize: 22 },
          }}
        >
          {icon}
        </IconButton>
      </span>
    </Tooltip>
  );

  const nowPlaying = (
    <Box
      sx={{
        position: "relative",
        overflow: "hidden",
        flex: "0 0 auto",
        boxSizing: "border-box",
        display: "flex",
        flexDirection: "column",
        gap: 1,
        p: 1.5,
        borderRadius: 2,
        bgcolor: "rgba(255,255,255,0.035)",
        border: "1px solid rgba(255,255,255,0.06)",
        [WIDE]: { width: 320, alignSelf: "stretch", justifyContent: "center", gap: 1.5, p: 2 },
      }}
    >
      {nowInfo ? (
        <Box
          aria-hidden="true"
          sx={{
            position: "absolute",
            inset: 0,
            pointerEvents: "none",
            opacity: 0.22,
            background: `radial-gradient(120% 90% at 0% 0%, hsl(${trackHue(nowInfo)} 70% 50%), transparent 60%)`,
          }}
        />
      ) : null}
      <Box
        sx={{
          position: "relative",
          display: "flex",
          alignItems: "center",
          gap: 1.5,
          minWidth: 0,
          [WIDE]: { flexDirection: "column", textAlign: "center", gap: 2 },
        }}
      >
        {nowInfo ? (
          <ArtTile info={nowInfo} size={64} sx={{ [WIDE]: { width: 168, height: 168, fontSize: 64 } }} />
        ) : (
          <Box
            sx={{
              width: 64,
              height: 64,
              flex: "0 0 auto",
              borderRadius: 2,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              bgcolor: "rgba(255,255,255,0.06)",
              color: "rgba(255,255,255,0.4)",
              [WIDE]: { width: 168, height: 168, "& svg": { fontSize: 64 } },
            }}
          >
            <MusicNoteRoundedIcon sx={{ fontSize: 30 }} />
          </Box>
        )}
        <Box sx={{ minWidth: 0, flex: "1 1 auto", [WIDE]: { width: "100%" } }}>
          <Typography
            sx={{
              fontSize: "1.0625rem",
              fontWeight: 700,
              lineHeight: 1.3,
              overflow: "hidden",
              display: "-webkit-box",
              WebkitLineClamp: 2,
              WebkitBoxOrient: "vertical",
              overflowWrap: "anywhere",
            }}
          >
            {nowInfo ? nowInfo.title : "Nothing playing"}
          </Typography>
          <Typography noWrap sx={{ fontSize: "0.875rem", color: MUTED }}>
            {nowInfo ? nowInfo.artist || "Unknown artist" : hasTracks ? "Pick a song to start" : "Your songs will show up here"}
          </Typography>
          {trackMetaLabel || isCasting ? (
            <Typography
              noWrap
              sx={{ fontSize: "0.75rem", color: "rgba(255,255,255,0.45)", mt: 0.25, fontVariantNumeric: "tabular-nums" }}
            >
              {[isCasting ? "Casting" : "", trackMetaLabel].filter(Boolean).join(" · ")}
            </Typography>
          ) : null}
        </Box>
        {playing ? (
          <Box sx={{ color: "primary.main", display: "flex", [WIDE]: { display: "none" } }}>
            <Equalizer size={18} />
          </Box>
        ) : null}
      </Box>

      <Box sx={{ position: "relative" }}>
        <Scrubber
          value={Math.min(shownTime, duration || 0)}
          duration={duration}
          disabled={!currentTrack || !(duration > 0)}
          onScrub={(value) => handleSeekChange(null, value)}
          onCommit={(value) => handleSeekCommit(null, value)}
        />
        <Box
          sx={{
            display: "flex",
            justifyContent: "space-between",
            mt: -0.25,
            fontSize: "0.75rem",
            color: MUTED,
            fontVariantNumeric: "tabular-nums",
            opacity: duration > 0 ? 1 : 0.6,
          }}
        >
          <span>{formatTime(shownTime)}</span>
          <span>{formatTime(duration)}</span>
        </Box>
      </Box>

      <Box sx={{ position: "relative", display: "flex", alignItems: "center", justifyContent: "center", gap: 0.5 }}>
        {smallButton(shuffle ? "Shuffle is on" : "Shuffle", () => setShuffle((on) => !on), <ShuffleRoundedIcon />, {
          active: shuffle,
          disabled: !hasTracks,
        })}
        {smallButton("Previous", handleSkipPrevious, <SkipPreviousRoundedIcon sx={{ fontSize: "28px !important" }} />, {
          active: true,
          tone: "#fff",
          disabled: !hasTracks || !currentTrack,
        })}
        <Tooltip title={playing ? "Pause" : "Play"} disableTouchListener>
          <span>
            <IconButton
              aria-label={playing ? "Pause" : "Play"}
              onClick={handlePlayPause}
              disabled={!hasTracks}
              sx={{
                width: 56,
                height: 56,
                mx: 0.5,
                bgcolor: "primary.main",
                color: "#000",
                boxShadow: "0 6px 18px rgba(0,0,0,0.4)",
                transition: "transform 120ms ease, background-color 160ms ease",
                "&:hover": { bgcolor: "primary.light", transform: "scale(1.05)" },
                "&:active": { transform: "scale(0.96)" },
                "&.Mui-disabled": { bgcolor: "rgba(255,255,255,0.12)", color: "rgba(255,255,255,0.3)", boxShadow: "none" },
                "& svg": { fontSize: 34 },
              }}
            >
              {playing ? <PauseRoundedIcon /> : <PlayArrowRoundedIcon />}
            </IconButton>
          </span>
        </Tooltip>
        {smallButton("Next", handleSkipNext, <SkipNextRoundedIcon sx={{ fontSize: "28px !important" }} />, {
          active: true,
          tone: "#fff",
          disabled: !hasTracks || !currentTrack,
        })}
        {smallButton(
          repeat === "one" ? "Repeating this song" : repeat === "all" ? "Repeating all songs" : "Repeat is off",
          cycleRepeat,
          repeat === "one" ? <RepeatOneRoundedIcon /> : <RepeatRoundedIcon />,
          { active: repeat !== "off", disabled: !hasTracks }
        )}
      </Box>

      <Box sx={{ position: "relative", display: "flex", alignItems: "center", gap: 0.5, opacity: isCasting ? 0.6 : 1 }}>
        {smallButton(quiet ? "Unmute" : "Mute", toggleMute, <VolumeIcon />, { disabled: isCasting })}
        <Slider
          aria-label="Volume"
          value={volume * 100}
          onChange={handleVolumeChange}
          disabled={isCasting}
          min={0}
          max={100}
          step={1}
          size="small"
          sx={{
            flex: "1 1 auto",
            minWidth: 0,
            maxWidth: 160,
            mx: 0.75,
            color: "#fff",
            "& .MuiSlider-rail": { opacity: 0.25 },
            "& .MuiSlider-thumb": {
              width: 12,
              height: 12,
              "&:hover, &.Mui-focusVisible, &.Mui-active": { boxShadow: "0 0 0 6px rgba(255,255,255,0.16)" },
            },
          }}
        />
        <Box sx={{ flex: "1 1 auto" }} />
        {smallButton("Stop", handleStop, <StopRoundedIcon />, { disabled: !isPlaying })}
        {tv?.available || tv?.installed
          ? smallButton(
              !tv.available ? "No TV plugged in" : musicOnTv ? "Playing on the TV" : "Play on the TV",
              handlePlayOnTv,
              <TvRoundedIcon />,
              { active: musicOnTv, disabled: !tv.available || !hasTracks || sendingToTv }
            )
          : null}
        {smallButton(isCasting ? "Casting" : "Cast to a device", handleCast, <CastRoundedIcon />, {
          active: isCasting,
          tone: "success.main",
          disabled: !currentTrack,
        })}
      </Box>
    </Box>
  );

  const trackList = (
    <Box sx={{ flex: "1 1 auto", minWidth: 0, minHeight: 0, display: "flex", flexDirection: "column", gap: 1 }}>
      {hasTracks ? (
        <Box sx={{ display: "flex", alignItems: "center", gap: 1, flex: "0 0 auto" }}>
          <Box
            sx={{
              display: "flex",
              alignItems: "center",
              gap: 1,
              px: 1.5,
              height: 36,
              flex: "1 1 auto",
              minWidth: 0,
              borderRadius: 5,
              bgcolor: "rgba(255,255,255,0.07)",
              border: "1px solid transparent",
              "&:focus-within": { borderColor: "primary.main", bgcolor: "rgba(255,255,255,0.1)" },
            }}
          >
            <SearchIcon sx={{ fontSize: 20, color: MUTED }} />
            <InputBase
              value={searchQuery || ""}
              onChange={(event) => setSearchQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") setSearchQuery("");
              }}
              placeholder="Search songs"
              autoComplete="off"
              inputProps={{ "aria-label": "Search songs" }}
              sx={{ flex: "1 1 auto", minWidth: 0, fontSize: "0.875rem" }}
            />
            {hasSearchFilter ? (
              <IconButton size="small" aria-label="Clear search" onClick={() => setSearchQuery("")} sx={{ mr: -0.75 }}>
                <CloseIcon fontSize="small" />
              </IconButton>
            ) : null}
          </Box>
          <Typography sx={{ fontSize: "0.75rem", color: MUTED, whiteSpace: "nowrap", flex: "0 0 auto" }}>
            {hasSearchFilter ? `${filteredMusicFiles.length} of ${musicFiles.length}` : `${musicFiles.length} ${musicFiles.length === 1 ? "song" : "songs"}`}
          </Typography>
        </Box>
      ) : null}

      {/* A finger scroll stays a scroll. A mouse drag moves the card. */}
      <Box
        data-dnd-scroll="true"
        sx={{
          flex: "1 1 auto",
          minHeight: 0,
          overflowY: "auto",
          overflowX: "hidden",
          touchAction: "pan-y",
          pr: 0.5,
          ...moduleScrollbarSx,
        }}
      >
        {loading || (!listed && deviceOnline) ? (
          <Box sx={{ display: "flex", flexDirection: "column", gap: 0.75 }}>
            {[0, 1, 2, 3, 4].map((key) => (
              <Box key={key} sx={{ display: "flex", alignItems: "center", gap: 1.25, px: 1, py: 0.75 }}>
                <Skeleton variant="rounded" width={40} height={40} sx={{ borderRadius: 1.25, flex: "0 0 auto" }} />
                <Box sx={{ flex: "1 1 auto" }}>
                  <Skeleton width="60%" />
                  <Skeleton width="35%" />
                </Box>
              </Box>
            ))}
          </Box>
        ) : !listed ? null : filteredMusicFiles.length === 0 ? (
          <Box sx={{ py: 5, px: 2, textAlign: "center", color: MUTED }}>
            <LibraryMusicOutlinedIcon sx={{ fontSize: 40, opacity: 0.6, mb: 1 }} />
            <Typography sx={{ fontWeight: 600, color: "text.primary" }}>
              {hasTracks ? "No songs match" : "No music yet"}
            </Typography>
            <Typography sx={{ fontSize: "0.875rem", mt: 0.5 }}>
              {hasTracks ? `Nothing matches “${(searchQuery || "").trim()}”.` : `Add songs to ${root} and they will show up here.`}
            </Typography>
          </Box>
        ) : (
          <Box role="list" sx={{ display: "flex", flexDirection: "column", gap: 0.25 }}>
            {filteredMusicFiles.map((file) => {
              const info = parseTrack(file, root);
              const active = currentTrack?.path === file?.path;
              return (
                <ButtonBase
                  key={file?.path || file?.name}
                  role="listitem"
                  aria-current={active ? "true" : undefined}
                  aria-label={`Play ${info.title}${info.artist ? ` by ${info.artist}` : ""}`}
                  onClick={() =>
                    handleSelectTrack(
                      file,
                      musicFiles.findIndex((f) => f?.path === file?.path)
                    )
                  }
                  sx={(theme) => ({
                    width: "100%",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "flex-start",
                    gap: 1.25,
                    px: 1,
                    py: 0.75,
                    minHeight: 52,
                    borderRadius: 1.5,
                    textAlign: "left",
                    bgcolor: active ? alpha(theme.palette.primary.main, 0.1) : "transparent",
                    transition: "background-color 160ms ease",
                    "&:hover": { bgcolor: active ? alpha(theme.palette.primary.main, 0.14) : "rgba(255,255,255,0.05)" },
                    "&:hover .row-play": { opacity: 1 },
                    "&:focus-visible": { outline: "2px solid", outlineColor: "primary.main", outlineOffset: -2 },
                  })}
                >
                  <Box sx={{ position: "relative", width: 40, height: 40, flex: "0 0 auto" }}>
                    <ArtTile info={info} size={40} />
                    <Box
                      className={active ? undefined : "row-play"}
                      sx={{
                        position: "absolute",
                        inset: 0,
                        borderRadius: 1.25,
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        bgcolor: "rgba(0,0,0,0.6)",
                        color: active ? "primary.main" : "#fff",
                        opacity: active ? 1 : 0,
                        transition: "opacity 160ms ease",
                      }}
                    >
                      {active ? <Equalizer moving={playing} size={16} /> : <PlayArrowRoundedIcon sx={{ fontSize: 24 }} />}
                    </Box>
                  </Box>
                  <Box sx={{ minWidth: 0, flex: "1 1 auto" }}>
                    <Typography noWrap sx={{ fontSize: "0.9375rem", fontWeight: 600, lineHeight: 1.3, color: active ? "primary.main" : "text.primary" }}>
                      {info.title}
                    </Typography>
                    <Typography noWrap sx={{ fontSize: "0.8125rem", color: MUTED, lineHeight: 1.35 }}>
                      {info.artist || "Unknown artist"}
                    </Typography>
                  </Box>
                  <Typography sx={{ fontSize: "0.75rem", color: "rgba(255,255,255,0.45)", flex: "0 0 auto", fontVariantNumeric: "tabular-nums" }}>
                    {formatFileSize(file.size)}
                  </Typography>
                </ButtonBase>
              );
            })}
          </Box>
        )}
      </Box>
    </Box>
  );

  return (
    <>
      <Frame {...frameProps}>
        <InfoCard
          embedded
          fluid
          title={SECTIONS.music.title}
          icon={SECTIONS.music.icon}
          hideTitle={panel}
        >
          <Box
            sx={{
              width: "100%",
              maxWidth: "100%",
              boxSizing: "border-box",
              flex: "1 1 auto",
              minHeight: 0,
              display: "flex",
              overflow: "hidden",
              textAlign: "left",
              containerType: "inline-size",
              containerName: "music",
            }}
          >
            <Box
              sx={{
                flex: "1 1 auto",
                minWidth: 0,
                minHeight: 0,
                display: "flex",
                flexDirection: "column",
                gap: 1.5,
                [WIDE]: { flexDirection: "row", gap: 2 },
              }}
            >
              {musicOnTv ? <TvNowPlaying /> : nowPlaying}
              {trackList}
            </Box>
          </Box>
        </InfoCard>
      </Frame>
    </>
  );
}
