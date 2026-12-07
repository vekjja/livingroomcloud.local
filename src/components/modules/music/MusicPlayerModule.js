import React, { memo, useEffect, useMemo, useRef, useState } from "react";
import { Box, IconButton, Skeleton, Slider, Tooltip, Typography } from "@mui/material";
import { alpha } from "@mui/material/styles";
import CastRoundedIcon from "@mui/icons-material/CastRounded";
import LibraryMusicOutlinedIcon from "@mui/icons-material/LibraryMusicOutlined";
import MusicNoteRoundedIcon from "@mui/icons-material/MusicNoteRounded";
import PauseRoundedIcon from "@mui/icons-material/PauseRounded";
import PlayArrowRoundedIcon from "@mui/icons-material/PlayArrowRounded";
import RepeatOneRoundedIcon from "@mui/icons-material/RepeatOneRounded";
import RepeatRoundedIcon from "@mui/icons-material/RepeatRounded";
import ShuffleRoundedIcon from "@mui/icons-material/ShuffleRounded";
import SkipNextRoundedIcon from "@mui/icons-material/SkipNextRounded";
import SkipPreviousRoundedIcon from "@mui/icons-material/SkipPreviousRounded";
import StopRoundedIcon from "@mui/icons-material/StopRounded";
import TvRoundedIcon from "@mui/icons-material/TvRounded";
import VolumeDownRoundedIcon from "@mui/icons-material/VolumeDownRounded";
import VolumeOffRoundedIcon from "@mui/icons-material/VolumeOffRounded";
import VolumeUpRoundedIcon from "@mui/icons-material/VolumeUpRounded";
import Module from "../Module";
import { EmptyState, SearchField, scrollbarSx } from "../../common/controls";
import { MUTED } from "../../../theme/colors";
import { libraryLabel, listLibraryFiles } from "../../../utils/files";
import { bytesToHumanReadable, plural } from "../../../utils/format";
import { createStore } from "../../../utils/live";
import { notify } from "../../../utils/notify";
import { tvPlay, useTvHost, useTvStatus } from "../../../utils/tv";
import { TvNowPlaying } from "../../tv/TvRemote";
import { Scrubber, formatClock } from "../movie/PlayerControls";
import { useEvent } from "../../../utils/useEvent";
import { useSessionState } from "../moduleSession";
import { ArtTile, Equalizer, parseTrack, trackHue } from "./musicUi";
import { useAudio } from "./useAudio";

// The library's short name, which the server knows.
const FOLDER = "/Music";
const EXTENSIONS = [".mp3", ".wav", ".ogg", ".m4a", ".aac", ".flac"];

// "all" goes round the list. "one" plays the same song again, and "off" stops
// after the last song.
const REPEAT_NEXT = { all: "one", one: "off", off: "all" };
const REPEAT_LABEL = { all: "Repeating all songs", one: "Repeating this song", off: "Repeat is off" };

// With room, what is playing stands beside the list and not over it.
const WIDE = "@container music (min-width: 720px)";

// Whether there is a TV, and whether it plays music: "absent", "unplugged",
// "ready" or "music".
const tvState = (tv) => (tv?.available ? (tv.kind === "music" ? "music" : "ready") : tv?.installed ? "unplugged" : "absent");

const CAST_TROUBLE = {
  Unavailable: "This browser cannot cast. Try Chrome or Edge on a computer.",
  NotSupportedError: "This track cannot be cast. Try a different track.",
  InvalidStateError: "Start playing the track before casting.",
  NotAllowedError: "Casting was blocked. Check your browser permissions.",
};

// "320 kbps · 44.1 kHz", as far as the server could read it.
function encodingLabel(info) {
  const parts = [];
  if (info?.bitrate > 0) parts.push(`${Math.round(info.bitrate / 1000)} kbps`);
  if (info?.sampleRate > 0) parts.push(`${Number((info.sampleRate / 1000).toFixed(1))} kHz`);
  return parts.join(" · ");
}

function SmallButton({ label, color, large, active, children, ...button }) {
  return (
    <Tooltip title={label} disableTouchListener>
      <span>
        <IconButton
          aria-label={label}
          {...button}
          sx={{
            width: 40,
            height: 40,
            color: active ? color || "primary.main" : large ? "#fff" : "rgba(255,255,255,0.75)",
            "&:hover": { bgcolor: "rgba(255,255,255,0.08)" },
            "&.Mui-disabled": { color: "rgba(255,255,255,0.25)" },
            "& svg": { fontSize: large ? 28 : 22 },
          }}
        >
          {children}
        </IconButton>
      </span>
    </Tooltip>
  );
}

// The seek bar and the times under it: the only part that moves as a song plays.
function Clock({ time, duration, disabled, onSeek }) {
  const now = time.use();
  // Where the thumb is while it is dragged.
  const [drag, setDrag] = useState(null);
  const shown = Math.min(drag ?? now, duration);
  return (
    <Box sx={{ position: "relative" }}>
      <Scrubber
        value={shown}
        duration={duration}
        disabled={disabled || !(duration > 0)}
        onScrub={setDrag}
        onCommit={(seconds) => {
          setDrag(null);
          onSeek(seconds);
        }}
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
        <span>{formatClock(shown)}</span>
        <span>{formatClock(duration)}</span>
      </Box>
    </Box>
  );
}

// The look of the songs, for the list that holds them. There can be thousands,
// so the styles are made once here and not by each of them.
const songsSx = {
  "& .song": {
    all: "unset",
    boxSizing: "border-box",
    width: "100%",
    display: "flex",
    alignItems: "center",
    gap: "10px",
    minHeight: 52,
    padding: "6px 8px",
    marginBottom: "2px",
    borderRadius: "4.5px",
    cursor: "pointer",
    transition: "background-color 160ms ease",
    contentVisibility: "auto",
    containIntrinsicSize: "auto 52px",
    "&:hover": { backgroundColor: "rgba(255,255,255,0.05)" },
    "&:focus-visible": { outline: "2px solid", outlineColor: (theme) => theme.palette.primary.main, outlineOffset: -2 },
    "&:hover .song-cover": { opacity: 1 },
  },
  "& .song-art": { position: "relative", flex: "0 0 auto", width: 40, height: 40 },
  "& .song-cover": {
    position: "absolute",
    inset: 0,
    borderRadius: "4px",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    color: "#fff",
    backgroundColor: "rgba(0,0,0,0.6)",
    opacity: 0,
    transition: "opacity 160ms ease",
  },
  "& .song-text": { flex: "1 1 auto", minWidth: 0 },
  "& .song-text > *": { display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  "& .song-title": { fontSize: "0.9375rem", fontWeight: 600, lineHeight: 1.3 },
  "& .song-artist": { fontSize: "0.8125rem", lineHeight: 1.35, color: MUTED },
  "& .song-size": { flex: "0 0 auto", fontSize: "0.75rem", color: "rgba(255,255,255,0.45)", fontVariantNumeric: "tabular-nums" },
  "& .song.on": {
    backgroundColor: (theme) => alpha(theme.palette.primary.main, 0.1),
    "&:hover": { backgroundColor: (theme) => alpha(theme.palette.primary.main, 0.14) },
    "& .song-title, & .song-cover": { color: (theme) => theme.palette.primary.main },
    "& .song-cover": { opacity: 1 },
  },
};

const Song = memo(function Song({ song, on, moving, onPlay }) {
  const { title, artist } = song.info;
  return (
    <button
      type="button"
      className={on ? "song on" : "song"}
      aria-current={on ? "true" : undefined}
      aria-label={`Play ${title}${artist ? ` by ${artist}` : ""}`}
      onClick={() => onPlay(song)}
    >
      <span className="song-art">
        <ArtTile info={song.info} size={40} />
        <span className="song-cover">{on ? <Equalizer moving={moving} size={16} /> : <PlayArrowRoundedIcon sx={{ fontSize: 24 }} />}</span>
      </span>
      <span className="song-text">
        <span className="song-title">{title}</span>
        <span className="song-artist">{artist || "Unknown artist"}</span>
      </span>
      <span className="song-size">{bytesToHumanReadable(song.size)}</span>
    </button>
  );
});

/** The Music window: every song in the library, and a player for them. */
export default function MusicPlayerModule({ module, deviceOnline, onClose, onPlaybackChange }) {
  // The songs, or null until they have been read, so that an unread folder is
  // not reported as empty. `root` is where the folder really is.
  const [{ root, songs }, setLibrary] = useState({ root: FOLDER, songs: null });
  const [search, setSearch] = useSessionState("music", "searchQuery", "");
  const [shuffle, setShuffle] = useSessionState("music", "shuffle", false);
  const [repeat, setRepeat] = useSessionState("music", "repeat", "all");
  const [sendingToTv, setSendingToTv] = useState(false);
  const loudRef = useRef(0);
  const time = useMemo(() => createStore(0), []);

  const audio = useAudio(time, {
    // A song that reaches its end follows the repeat setting. The Next button
    // always moves on.
    onEnded: () => {
      if (repeat === "one") audio.play(track);
      else if (repeat === "off" && !shuffle && place >= songs.length - 1) audio.stop();
      else next();
    },
    onFailed: () => notify(`Could not play ${track?.name || "that song"}.`, { severity: "error" }),
  });
  const { track, duration, volume, casting } = audio;
  const playing = audio.playing && !audio.paused;

  // Every song in the library, folders included. It is read again when the
  // device comes back.
  useEffect(() => {
    if (!deviceOnline) return undefined;
    let current = true;
    const show = (library) => current && setLibrary(library);
    listLibraryFiles(FOLDER, EXTENSIONS).then(
      (found) =>
        show({
          root: found.root,
          songs: found.files.map((file) => ({
            ...file,
            info: parseTrack(file, found.root),
            text: libraryLabel(file, found.root).toLowerCase(),
          })),
        }),
      (err) => {
        console.warn("🎵 Error loading music files:", err.message);
        show({ root: FOLDER, songs: [] });
      }
    );
    return () => {
      current = false;
    };
  }, [deviceOnline]);

  useEffect(() => {
    onPlaybackChange({ isPlaying: audio.playing, isPaused: audio.paused });
  }, [audio.playing, audio.paused, onPlaybackChange]);
  useEffect(() => () => onPlaybackChange({ isPlaying: false, isPaused: false }), [onPlaybackChange]);

  const hasSongs = Boolean(songs?.length);
  const place = track && songs ? songs.findIndex((song) => song.path === track.path) : -1;
  const query = search.trim().toLowerCase();
  const found = useMemo(() => (query && songs ? songs.filter((song) => song.text.includes(query)) : songs), [songs, query]);

  const next = () => {
    if (!hasSongs) return;
    // Any other song than this one.
    const step = shuffle && songs.length > 1 ? 1 + Math.floor(Math.random() * (songs.length - 1)) : 1;
    audio.play(songs[(Math.max(place, shuffle ? 0 : -1) + step) % songs.length]);
  };

  // Previous goes back to the start of the song first, then to the song before.
  const previous = () => {
    if (time.get() > 3 && audio.playing) audio.seek(0);
    else audio.play(songs[place > 0 ? place - 1 : songs.length - 1]);
  };

  const toggle = () => {
    if (playing) audio.pause();
    else if (!track) audio.play(songs[0]);
    else if (!audio.resume()) audio.play(track);
  };

  const toggleMute = () => {
    if (volume > 0) loudRef.current = volume;
    audio.setVolume(volume > 0 ? 0 : loudRef.current || 0.7);
  };

  // The rows are only drawn again when they change, so they get a handler that
  // stays.
  const playSong = useEvent(audio.play);

  const tv = useTvStatus(tvState);
  const onTv = tv === "music";
  // A minimized player is out of sight, so the remote docked at the bottom
  // has the controls then.
  useTvHost(onTv && !module.minimized, "music");

  // Play the list on the screen plugged into the device, from the song and
  // the place it is at here, and pause it here. The TV goes on through the
  // list by itself.
  const playOnTv = async () => {
    if (playing) audio.pause();
    setSendingToTv(true);
    try {
      await tvPlay({
        kind: "music",
        paths: songs.map((song) => song.path),
        index: Math.max(0, place),
        position: audio.playing ? time.get() : 0,
        shuffle,
        repeat,
      });
    } catch (err) {
      notify(err.message, { severity: "error", title: "TV" });
    } finally {
      setSendingToTv(false);
    }
  };

  const cast = async () => {
    try {
      const state = await audio.cast();
      if (state === "connecting") notify("Cast is connecting. Please wait.");
      if (casting) notify("Already casting. Use your cast device to control playback.");
    } catch (err) {
      // Nothing was picked.
      if (err.name === "AbortError") return;
      console.error("🎵 Cast error:", err);
      notify(CAST_TROUBLE[err.name] || `Could not cast: ${err.message || "unknown error"}.`, { severity: "error" });
    }
  };

  const info = track?.info;
  const VolumeIcon = volume === 0 ? VolumeOffRoundedIcon : volume < 0.5 ? VolumeDownRoundedIcon : VolumeUpRoundedIcon;
  const detail = [casting ? "Casting" : "", encodingLabel(audio.info)].filter(Boolean).join(" · ");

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
      {info ? (
        <Box
          aria-hidden="true"
          style={{ background: `radial-gradient(120% 90% at 0% 0%, hsl(${trackHue(info)} 70% 50%), transparent 60%)` }}
          sx={{ position: "absolute", inset: 0, pointerEvents: "none", opacity: 0.22 }}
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
        {info ? (
          <ArtTile info={info} size={64} sx={{ [WIDE]: { width: 168, height: 168, fontSize: 64 } }} />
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
              "& svg": { fontSize: 30 },
              [WIDE]: { width: 168, height: 168, "& svg": { fontSize: 64 } },
            }}
          >
            <MusicNoteRoundedIcon />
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
            {info ? info.title : "Nothing playing"}
          </Typography>
          <Typography noWrap sx={{ fontSize: "0.875rem", color: MUTED }}>
            {info ? info.artist || "Unknown artist" : hasSongs ? "Pick a song to start" : "Your songs will show up here"}
          </Typography>
          {detail ? (
            <Typography noWrap sx={{ fontSize: "0.75rem", color: "rgba(255,255,255,0.45)", mt: 0.25, fontVariantNumeric: "tabular-nums" }}>
              {detail}
            </Typography>
          ) : null}
        </Box>
        {playing ? (
          <Box sx={{ color: "primary.main", display: "flex", [WIDE]: { display: "none" } }}>
            <Equalizer size={18} />
          </Box>
        ) : null}
      </Box>

      <Clock time={time} duration={duration} disabled={!track} onSeek={audio.seek} />

      <Box sx={{ position: "relative", display: "flex", alignItems: "center", justifyContent: "center", gap: 0.5 }}>
        <SmallButton label={shuffle ? "Shuffle is on" : "Shuffle"} active={shuffle} disabled={!hasSongs} onClick={() => setShuffle(!shuffle)}>
          <ShuffleRoundedIcon />
        </SmallButton>
        <SmallButton large label="Previous" disabled={!hasSongs || !track} onClick={previous}>
          <SkipPreviousRoundedIcon />
        </SmallButton>
        <Tooltip title={playing ? "Pause" : "Play"} disableTouchListener>
          <span>
            <IconButton
              aria-label={playing ? "Pause" : "Play"}
              onClick={toggle}
              disabled={!hasSongs}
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
        <SmallButton large label="Next" disabled={!hasSongs || !track} onClick={next}>
          <SkipNextRoundedIcon />
        </SmallButton>
        <SmallButton label={REPEAT_LABEL[repeat]} active={repeat !== "off"} disabled={!hasSongs} onClick={() => setRepeat(REPEAT_NEXT[repeat])}>
          {repeat === "one" ? <RepeatOneRoundedIcon /> : <RepeatRoundedIcon />}
        </SmallButton>
      </Box>

      <Box sx={{ position: "relative", display: "flex", alignItems: "center", gap: 0.5, opacity: casting ? 0.6 : 1 }}>
        {/* The volume of a cast device is set on that device. */}
        <SmallButton label={volume === 0 ? "Unmute" : "Mute"} disabled={casting} onClick={toggleMute}>
          <VolumeIcon />
        </SmallButton>
        <Slider
          aria-label="Volume"
          value={volume}
          onChange={(_, level) => audio.setVolume(level)}
          disabled={casting}
          min={0}
          max={1}
          step={0.01}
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
        <SmallButton label="Stop" disabled={!audio.playing} onClick={audio.stop}>
          <StopRoundedIcon />
        </SmallButton>
        {tv === "absent" ? null : (
          <SmallButton
            label={tv === "unplugged" ? "No TV plugged in" : "Play on the TV"}
            disabled={tv === "unplugged" || !hasSongs || sendingToTv}
            onClick={playOnTv}
          >
            <TvRoundedIcon />
          </SmallButton>
        )}
        <SmallButton label={casting ? "Casting" : "Cast to a device"} active={casting} color="success.main" disabled={!track} onClick={cast}>
          <CastRoundedIcon />
        </SmallButton>
      </Box>
    </Box>
  );

  return (
    <Module
      module={module}
      online={deviceOnline}
      playback={audio.playing ? (audio.paused ? "paused" : "playing") : undefined}
      onClose={() => onClose(module.key)}
      bodySx={{ containerType: "inline-size", containerName: "music" }}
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
        {onTv ? <TvNowPlaying /> : nowPlaying}
        <Box sx={{ flex: "1 1 auto", minWidth: 0, minHeight: 0, display: "flex", flexDirection: "column", gap: 1 }}>
          {hasSongs ? (
            <Box sx={{ display: "flex", alignItems: "center", gap: 1, flex: "0 0 auto" }}>
              <SearchField value={search} onChange={setSearch} label="Search songs" placeholder="Search songs" sx={{ flex: "1 1 auto" }} />
              <Typography sx={{ fontSize: "0.75rem", color: MUTED, whiteSpace: "nowrap", flex: "0 0 auto" }}>
                {query ? `${found.length} of ${songs.length}` : plural(songs.length, "song")}
              </Typography>
            </Box>
          ) : null}
          <Box sx={{ flex: "1 1 auto", minHeight: 0, overflowY: "auto", overflowX: "hidden", pr: 0.5, ...songsSx, ...scrollbarSx }}>
            {!songs ? (
              [0, 1, 2, 3, 4].map((key) => (
                <Box key={key} sx={{ display: "flex", alignItems: "center", gap: 1.25, px: 1, py: 0.75 }}>
                  <Skeleton variant="rounded" width={40} height={40} sx={{ borderRadius: 1.25, flex: "0 0 auto" }} />
                  <Box sx={{ flex: "1 1 auto" }}>
                    <Skeleton width="60%" />
                    <Skeleton width="35%" />
                  </Box>
                </Box>
              ))
            ) : found.length === 0 ? (
              <EmptyState
                icon={LibraryMusicOutlinedIcon}
                title={hasSongs ? "No songs match" : "No music yet"}
                detail={hasSongs ? `Nothing matches “${search.trim()}”.` : `Add songs to ${root} and they will show up here.`}
              />
            ) : (
              found.map((song) => (
                <Song
                  key={song.path}
                  song={song}
                  on={song.path === track?.path}
                  moving={playing && song.path === track?.path}
                  onPlay={playSong}
                />
              ))
            )}
          </Box>
        </Box>
      </Box>
    </Module>
  );
}
