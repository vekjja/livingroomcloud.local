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
import VolumeDownRoundedIcon from "@mui/icons-material/VolumeDownRounded";
import VolumeOffRoundedIcon from "@mui/icons-material/VolumeOffRounded";
import VolumeUpRoundedIcon from "@mui/icons-material/VolumeUpRounded";
import { buildWebSocketUrl } from "../../../utils/api";
import { libraryLabel, listLibraryFiles } from "../../../utils/libraryFiles";
import {
  canUseMse,
  createPcmPlayer,
  estimateTrack,
  mimeForName,
  primeAudioElement,
  unlockContext,
} from "./streamAudio";
import { useSessionState } from "../moduleSession";
import { notify } from "../../../utils/notify";
import { Scrubber } from "../movie/PlayerControls";
import { ArtTile, Equalizer, formatFileSize, formatTime, parseTrack, trackHue } from "./musicUi";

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

function musicRefs() {
  if (!musicHandoff.refs) {
    const ref = (value) => ({ current: value });
    musicHandoff.refs = {
      audio: ref(null),
      mediaWs: ref(null),
      mediaSource: ref(null),
      sourceBuffer: ref(null),
      objectUrl: ref(""),
      pendingChunkLen: ref(0),
      streamActive: ref(false),
      streamSeq: ref(0),
      awaiting: ref(false),
      eof: ref(false),
      discard: ref(false),
      mode: ref(""),
      timeOrigin: ref(0),
      reopenMse: ref(null),
      knownDuration: ref(0),
      fileSize: ref(0),
      sawAudio: ref(false),
      pcm: ref(null),
      audioCtx: ref(null),
      gain: ref(null),
      volume: ref(0.7),
      stopInProgress: ref(false),
      suppressAudioError: ref(false),
      isSeeking: ref(false),
      userPaused: ref(false),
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
  controlWs,
  onMusicPlaybackChange,
  panel = false,
}) {
  const moduleKey = config?.key;
  const owner = useRef({}).current;
  const [musicFiles, setMusicFiles] = useState([]);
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

  const shared = musicRefs();
  const audioRef = shared.audio;
  const mediaWsRef = shared.mediaWs;
  const mediaSourceRef = shared.mediaSource;
  const sourceBufferRef = shared.sourceBuffer;
  const objectUrlRef = shared.objectUrl;
  const pendingChunkLenRef = shared.pendingChunkLen;
  const streamActiveRef = shared.streamActive;
  const streamSeqRef = shared.streamSeq;
  const awaitingRef = shared.awaiting;
  const eofRef = shared.eof;
  const discardRef = shared.discard;
  const modeRef = shared.mode;
  const timeOriginRef = shared.timeOrigin;
  const reopenMseRef = shared.reopenMse;
  const knownDurationRef = shared.knownDuration;
  const fileSizeRef = shared.fileSize;
  const sawAudioRef = shared.sawAudio;
  const pcmRef = shared.pcm;
  const audioCtxRef = shared.audioCtx;
  const gainRef = shared.gain;
  const volumeRef = shared.volume;
  const stopInProgressRef = shared.stopInProgress;
  const suppressAudioErrorRef = shared.suppressAudioError;
  const isSeekingRef = shared.isSeeking;
  const userPausedRef = shared.userPaused;
  volumeRef.current = volume;

  // Supported audio file extensions
  const AUDIO_EXTENSIONS = [".mp3", ".wav", ".ogg", ".m4a", ".aac", ".flac"];

  const filteredMusicFiles = useMemo(() => {
    const q = (searchQuery || "").trim().toLowerCase();
    if (!q) return musicFiles;
    return (musicFiles || []).filter((f) =>
      libraryLabel(f, config?.musicDir || "/music")
        .toLowerCase()
        .includes(q)
    );
  }, [musicFiles, searchQuery, config?.musicDir]);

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

      audio.addEventListener("loadedmetadata", () => {
        if (knownDurationRef.current > 0) return;
        const d = Number(audio.duration);
        if (Number.isFinite(d) && d > 0) ui()?.setDuration(d);
      });

      audio.addEventListener("timeupdate", () => {
        if (modeRef.current === "pcm" || isSeekingRef.current) return;
        const t = timeOriginRef.current + Number(audio.currentTime);
        if (Number.isFinite(t)) ui()?.setCurrentTime(t);
        if (knownDurationRef.current > 0) return;
        let maxT = Number(audio.duration);
        if (!Number.isFinite(maxT) || maxT <= 0) {
          try {
            if (audio.seekable && audio.seekable.length > 0) {
              maxT = Number(audio.seekable.end(audio.seekable.length - 1));
            }
          } catch {
            // ignore
          }
        }
        if (Number.isFinite(maxT) && maxT > 0) ui()?.setDuration(maxT);
      });

      audio.addEventListener("ended", () => {
        if (modeRef.current === "pcm") return;
        if (discardRef.current || suppressAudioErrorRef.current) return;
        ui()?.skipNext();
      });

      audio.addEventListener("error", (e) => {
        // Rapid track switching / intentional stop can trigger transient errors.
        // The phone unlock clip also fires this and must not cancel the song.
        if (
          modeRef.current === "pcm" ||
          suppressAudioErrorRef.current ||
          stopInProgressRef.current
        ) {
          return;
        }
        console.error("🎵 Audio error:", e);
        ui()?.setIsPlaying(false);
        ui()?.setIsPaused(false);
      });

      audio.addEventListener("play", () => {
        ui()?.setIsPlaying(true);
        ui()?.setIsPaused(false);
        userPausedRef.current = false;
      });

      audio.addEventListener("pause", () => {
        // The phone path plays a tiny silent clip during the tap. That clip
        // ending is not the user pausing the song.
        if (
          modeRef.current === "pcm" ||
          stopInProgressRef.current ||
          suppressAudioErrorRef.current
        ) {
          return;
        }
        userPausedRef.current = true;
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

  // Helper to send WebSocket command and wait for response
  const sendWsCommand = async (cmd) => {
    if (!controlWs || controlWs.readyState !== WebSocket.OPEN) {
      throw new Error("WebSocket not connected");
    }

    if (typeof controlWs.sendCommand !== "function") {
      throw new Error("WebSocket sendCommand method not available");
    }

    return await controlWs.sendCommand(cmd, 10000);
  };

  // Load music files from the media library.
  const loadMusicFiles = async () => {
    if (
      !deviceOnline ||
      !controlWs ||
      controlWs.readyState !== WebSocket.OPEN
    ) {
      console.log(
        "🎵 Cannot load files: device offline or WebSocket not connected"
      );
      return;
    }

    setLoading(true);
    try {
      const musicDir = config?.musicDir || "/music";
      const audioFiles = await listLibraryFiles(
        sendWsCommand,
        musicDir,
        AUDIO_EXTENSIONS
      );
      setMusicFiles(audioFiles);
      console.log("🎵 Loaded music files");
    } catch (error) {
      console.warn("🎵 Error loading music files:", error.message || error);
      setMusicFiles([]);
    } finally {
      setLoading(false);
      setListed(true);
    }
  };

  // Load music files on mount and when config changes
  // Add a small delay to ensure server is ready after WebSocket connection
  useEffect(() => {
    if (deviceOnline && controlWs && controlWs.readyState === WebSocket.OPEN) {
      // Delay slightly to ensure server is ready
      const timer = setTimeout(() => {
        loadMusicFiles();
      }, 500);
      return () => clearTimeout(timer);
    }
  }, [deviceOnline, config?.musicDir, controlWs]);

  const ensureAudioGraph = () => {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    if (!audioCtxRef.current) {
      const ctx = new Ctx();
      const gain = ctx.createGain();
      gain.gain.value = volumeRef.current;
      gain.connect(ctx.destination);
      audioCtxRef.current = ctx;
      gainRef.current = gain;
    }
    if (gainRef.current) gainRef.current.gain.value = volumeRef.current;
    return audioCtxRef.current;
  };

  const pullChunk = () => {
    if (discardRef.current) return;
    if (modeRef.current === "mse" && !sourceBufferRef.current) return;
    const ws = mediaWsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    if (!streamActiveRef.current || awaitingRef.current || eofRef.current) return;
    awaitingRef.current = true;
    try {
      ws.send(JSON.stringify({ cmd: "media_next" }));
    } catch {
      awaitingRef.current = false;
    }
  };

  const stopStream = () => {
    suppressAudioErrorRef.current = true;
    setTimeout(() => {
      suppressAudioErrorRef.current = false;
    }, 300);
    streamActiveRef.current = false;
    awaitingRef.current = false;
    eofRef.current = false;
    discardRef.current = false;
    pendingChunkLenRef.current = 0;
    modeRef.current = "";
    timeOriginRef.current = 0;
    reopenMseRef.current = null;
    if (pcmRef.current) {
      pcmRef.current.stop();
      pcmRef.current = null;
    }
    const ws = mediaWsRef.current;
    mediaWsRef.current = null;
    if (ws) {
      const sendStop = () => {
        try {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ cmd: "media_stop" }));
          }
        } catch {
          // ignore
        }
        try {
          ws.close(1000, "stop");
        } catch {
          // ignore
        }
      };
      if (ws.readyState === WebSocket.CONNECTING) ws.onopen = sendStop;
      else sendStop();
    }
    sourceBufferRef.current = null;
    mediaSourceRef.current = null;
    if (objectUrlRef.current) {
      try {
        URL.revokeObjectURL(objectUrlRef.current);
      } catch {
        // ignore
      }
      objectUrlRef.current = "";
    }
    const audio = audioRef.current;
    if (audio) {
      stopInProgressRef.current = true;
      try {
        audio.pause();
      } catch {
        // ignore
      }
      try {
        audio.removeAttribute("src");
        audio.load();
      } catch {
        // ignore
      }
      stopInProgressRef.current = false;
    }
  };

  // Stream over /ws/media. The length comes back with media_start, and
  // playback begins as soon as the first chunks arrive.
  const handleSelectTrack = (file, index) => {
    const audio = audioRef.current;
    if (!audio || !file) return;

    const mySeq = (streamSeqRef.current += 1);
    userPausedRef.current = false;
    stopStream();
    knownDurationRef.current = 0;
    fileSizeRef.current = 0;
    sawAudioRef.current = false;
    setDuration(0);
    setTrackMeta(null);
    setCurrentTrack(file);
    setCurrentTrackIndex(index);
    setCurrentTime(0);
    setIsPlaying(true);
    setIsPaused(false);

    const musicDir = config?.musicDir || "/music";
    const filePath = file.path || `${musicDir}/${file.name}`;
    const mime = mimeForName(file.name);
    const useMse = canUseMse(mime);
    modeRef.current = useMse ? "mse" : "pcm";

    const ctx = ensureAudioGraph();
    if (ctx) unlockContext(ctx, gainRef.current);
    if (!useMse) primeAudioElement(audio);
    if (!useMse && ctx && gainRef.current) {
      pcmRef.current = createPcmPlayer({
        ctx,
        gain: gainRef.current,
        onTime: (t) => {
          if (!isSeekingRef.current) musicHandoff.ui?.setCurrentTime(t);
        },
        onStart: () => {
          musicHandoff.ui?.setIsPlaying(true);
          musicHandoff.ui?.setIsPaused(false);
        },
        onEnded: () => {
          if (mySeq !== streamSeqRef.current) return;
          musicHandoff.ui?.skipNext();
        },
        onFallback: (bytes, type) => {
          if (mySeq !== streamSeqRef.current) return;
          suppressAudioErrorRef.current = true;
          setTimeout(() => {
            suppressAudioErrorRef.current = false;
          }, 400);
          modeRef.current = "file";
          timeOriginRef.current = 0;
          const url = URL.createObjectURL(
            new Blob([bytes], { type: type || "audio/mpeg" })
          );
          if (objectUrlRef.current) {
            try {
              URL.revokeObjectURL(objectUrlRef.current);
            } catch {
              // ignore
            }
          }
          objectUrlRef.current = url;
          audio.src = url;
          const pending = audio.play();
          if (pending && typeof pending.catch === "function") {
            pending.catch((error) => {
              console.error("🎵 Phone playback failed:", error);
              musicHandoff.ui?.setIsPlaying(false);
              musicHandoff.ui?.setIsPaused(false);
            });
          }
        },
      });
    }

    const mediaWsUrl = buildWebSocketUrl(
      "/ws/media",
      globalConfig?.hostname || globalConfig?.deviceName || null
    );
    if (!mediaWsUrl) {
      console.error("🎵 Failed to build media WebSocket URL.");
      return;
    }

    streamActiveRef.current = true;
    eofRef.current = false;
    awaitingRef.current = false;
    let startReady = false;
    const armPull = () => {
      if (!startReady) return;
      if (useMse && !sourceBufferRef.current) return;
      pullChunk();
    };
    const ws = new WebSocket(mediaWsUrl);
    ws.binaryType = "arraybuffer";
    mediaWsRef.current = ws;

    const attachMse = () => {
      const MS = window.MediaSource || window.ManagedMediaSource;
      if (!MS) return;
      suppressAudioErrorRef.current = true;
      setTimeout(() => {
        suppressAudioErrorRef.current = false;
      }, 400);
      if (objectUrlRef.current) {
        try {
          URL.revokeObjectURL(objectUrlRef.current);
        } catch {
          // ignore
        }
        objectUrlRef.current = "";
      }
      sourceBufferRef.current = null;
      const ms = new MS();
      mediaSourceRef.current = ms;
      const objUrl = URL.createObjectURL(ms);
      objectUrlRef.current = objUrl;
      audio.src = objUrl;
      if (!userPausedRef.current) {
        const playPromise = audio.play();
        if (playPromise && typeof playPromise.catch === "function") {
          playPromise.catch(() => {});
        }
      }
      ms.addEventListener(
        "sourceopen",
        () => {
          if (mySeq !== streamSeqRef.current || sourceBufferRef.current) return;
          if (mediaSourceRef.current !== ms) return;
          try {
            const sb = ms.addSourceBuffer(mime);
            try {
              sb.mode = "sequence";
            } catch {
              // ignore
            }
            sourceBufferRef.current = sb;
            sb.addEventListener("updateend", () => {
              if (mySeq !== streamSeqRef.current) return;
              if (discardRef.current) return;
              if (streamActiveRef.current && !eofRef.current) pullChunk();
            });
            if (!discardRef.current) armPull();
          } catch (error) {
            console.error("🎵 addSourceBuffer failed:", error);
            stopStream();
          }
        },
        { once: true }
      );
    };
    if (useMse) {
      reopenMseRef.current = attachMse;
      attachMse();
    }

    const applyTrackInfo = (msg) => {
      const durationMs = Number(msg?.durationMs);
      const bitrate = Number(msg?.bitrate);
      const sampleRate = Number(msg?.sampleRate);
      const size = Number(msg?.size);
      fileSizeRef.current = Number.isFinite(size) ? size : 0;
      if (Number.isFinite(durationMs) && durationMs > 0) {
        knownDurationRef.current = durationMs / 1000;
        musicHandoff.ui?.setDuration(durationMs / 1000);
      }
      musicHandoff.ui?.setTrackMeta({
        durationMs: Number.isFinite(durationMs) ? durationMs : 0,
        bitrate: Number.isFinite(bitrate) ? bitrate : 0,
        sampleRate: Number.isFinite(sampleRate) ? sampleRate : 0,
        size: Number.isFinite(size) ? size : 0,
      });
    };

    ws.onopen = () => {
      if (mySeq !== streamSeqRef.current) {
        try {
          ws.close(1000, "superseded");
        } catch {
          // ignore
        }
        return;
      }
      try {
        ws.send(
          JSON.stringify({
            cmd: "media_start",
            fs: "sd",
            path: filePath,
            mime,
            chunkSize: 16384,
          })
        );
      } catch (error) {
        console.error("🎵 Failed to send media_start:", error);
      }
    };

    ws.onmessage = async (event) => {
      if (mySeq !== streamSeqRef.current) return;
      if (typeof event.data === "string") {
        let msg;
        try {
          msg = JSON.parse(event.data);
        } catch {
          return;
        }
        if (discardRef.current && msg?.ok === false) {
          console.warn("🎵 media_seek failed:", msg?.error || "unknown");
          discardRef.current = false;
          pullChunk();
          return;
        }
        if (msg?.type === "media_start") {
          if (msg?.ok === false) {
            console.error("🎵 media_start failed:", msg?.error || "unknown");
            stopStream();
            musicHandoff.ui?.setIsPlaying(false);
            musicHandoff.ui?.setIsPaused(false);
            return;
          }
          applyTrackInfo(msg);
          startReady = true;
          armPull();
          return;
        }
        if (msg?.type === "media_seek") {
          discardRef.current = false;
          awaitingRef.current = false;
          eofRef.current = false;
          streamActiveRef.current = true;
          if (modeRef.current === "mse" && !sourceBufferRef.current) return;
          pullChunk();
          return;
        }
        if (msg?.type === "media_chunk") {
          if (msg?.eof) {
            awaitingRef.current = false;
            eofRef.current = true;
            if (useMse && mediaSourceRef.current?.readyState === "open") {
              try {
                mediaSourceRef.current.endOfStream();
              } catch {
                // ignore
              }
            } else if (pcmRef.current) {
              pcmRef.current.markEof();
            }
            return;
          }
          pendingChunkLenRef.current = Number(msg?.len || 0);
        }
        return;
      }

      if (!(event.data instanceof ArrayBuffer)) return;
      const expected = pendingChunkLenRef.current;
      pendingChunkLenRef.current = 0;
      awaitingRef.current = false;
      if (!expected) return;
      if (discardRef.current) return;
      const buf = new Uint8Array(event.data).slice();
      if (!sawAudioRef.current) {
        sawAudioRef.current = true;
        if (!(knownDurationRef.current > 0)) {
          const guessed = estimateTrack(buf, fileSizeRef.current);
          if (guessed?.durationMs > 0) {
            knownDurationRef.current = guessed.durationMs / 1000;
            musicHandoff.ui?.setDuration(knownDurationRef.current);
            musicHandoff.ui?.setTrackMeta((prev) => ({
              durationMs: guessed.durationMs,
              bitrate: prev?.bitrate || guessed.bitrate,
              sampleRate: prev?.sampleRate || guessed.sampleRate,
              size: prev?.size || fileSizeRef.current,
            }));
          }
        }
      }

      if (useMse) {
        const sb = sourceBufferRef.current;
        if (!sb) return;
        const append = () => {
          try {
            if (!sb.updating) sb.appendBuffer(buf);
            else setTimeout(append, 10);
          } catch (error) {
            console.error("🎵 appendBuffer failed:", error);
          }
        };
        append();
        if (!userPausedRef.current && audio.paused) {
          try {
            await audio.play();
          } catch {
            // playback can start on the next chunk
          }
        }
        return;
      }

      if (pcmRef.current) pcmRef.current.push(buf, mime);
      pullChunk();
    };

    ws.onerror = () => {
      if (mySeq !== streamSeqRef.current || stopInProgressRef.current) return;
      console.warn("🎵 media socket error");
    };

    ws.onclose = () => {
      if (mySeq !== streamSeqRef.current || stopInProgressRef.current) return;
      if (streamActiveRef.current && !eofRef.current) {
        stopStream();
        musicHandoff.ui?.setIsPlaying(false);
        musicHandoff.ui?.setIsPaused(false);
      }
    };
  };

  const handlePlayPause = async () => {
    if (!currentTrack && musicFiles.length > 0) {
      handleSelectTrack(musicFiles[0], 0);
      return;
    }
    if (!currentTrack) return;

    const ctx = ensureAudioGraph();
    if (ctx) unlockContext(ctx, gainRef.current);

    if (modeRef.current === "pcm" && pcmRef.current) {
      if (isPlaying && !isPaused) {
        userPausedRef.current = true;
        pcmRef.current.pause();
        setIsPaused(true);
        return;
      }
      userPausedRef.current = false;
      pcmRef.current.resume();
      setIsPaused(false);
      setIsPlaying(true);
      return;
    }

    const audio = audioRef.current;
    if (!audio) return;
    if (isPlaying && !isPaused) {
      userPausedRef.current = true;
      audio.pause();
      return;
    }
    if (!streamActiveRef.current && !audio.src) {
      handleSelectTrack(currentTrack, currentTrackIndex);
      return;
    }
    userPausedRef.current = false;
    try {
      await audio.play();
    } catch (error) {
      console.error("🎵 Error playing audio:", error);
    }
  };

  const handleStop = async () => {
    stopInProgressRef.current = true;
    suppressAudioErrorRef.current = true;
    setTimeout(() => {
      suppressAudioErrorRef.current = false;
    }, 250);
    stopStream();
    setCurrentTime(0);
    setIsPlaying(false);
    setIsPaused(false);
    stopInProgressRef.current = false;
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
    if (gainRef.current) gainRef.current.gain.value = newVolume;
    if (pcmRef.current) pcmRef.current.setVolume(newVolume);

    if (isCasting) {
      console.log(
        "🎵 Note: Volume control for cast devices must be adjusted on the device itself"
      );
    }
  };

  const applySeek = (t) => {
    const limit = knownDurationRef.current || duration || t;
    const tt = Math.max(0, Math.min(Number(t) || 0, limit));
    if (modeRef.current === "file") {
      const fileAudio = audioRef.current;
      if (!fileAudio) return false;
      try {
        fileAudio.currentTime = tt;
      } catch {
        return false;
      }
      setCurrentTime(tt);
      return true;
    }
    const ws = mediaWsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    discardRef.current = true;
    awaitingRef.current = false;
    eofRef.current = false;
    streamActiveRef.current = true;
    timeOriginRef.current = tt;
    setCurrentTime(tt);
    if (modeRef.current === "pcm" && pcmRef.current) {
      pcmRef.current.seek(tt);
    } else if (modeRef.current === "mse" && reopenMseRef.current) {
      reopenMseRef.current();
    }
    try {
      ws.send(JSON.stringify({ cmd: "media_seek", ms: Math.round(tt * 1000) }));
    } catch {
      discardRef.current = false;
      return false;
    }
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

  const root = config?.musicDir || "/music";
  const playing = isPlaying && !isPaused;
  const hasTracks = musicFiles.length > 0;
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
              {nowPlaying}
              {trackList}
            </Box>
          </Box>
        </InfoCard>
      </Frame>
    </>
  );
}
