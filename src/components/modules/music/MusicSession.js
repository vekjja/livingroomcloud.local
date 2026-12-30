// The music that plays belongs to the dashboard and not to a window, so a song
// carries on when the music player is closed. Its card shows it, and on a
// phone a row over the tabs does while another app is in view. The same card
// and row are the remote while the TV plays the music.

import React, { Suspense, createContext, lazy, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { createStore, useLive } from "../../../utils/live";
import { coverUrl, likeSong, liveKept, liveSongs, notePlayed } from "../../../utils/musicLibrary";
import { notify } from "../../../utils/notify";
import { setVolume, soundPlayer, takeSound, toggleMute } from "../../../utils/sound";
import { tvControl, tvNow as whatTvHas, tvPlay, useTvStatus } from "../../../utils/tv";
import { useEvent } from "../../../utils/useEvent";
import { requestModuleClose, requestModuleReplace } from "../moduleFocus";
import { useSessionState } from "../moduleSession";
import { musicSession } from "../movie/mediaSession";
import { readKept, readSongs, shuffled, whatFollows } from "./musicModel";
import { useAudio } from "./useAudio";
import { useQueue } from "./useQueue";

// "off" goes on with the next album or artist when a list is through. "all"
// plays the list again, and "one" the same song.
const REPEAT_NEXT = { off: "all", all: "one", one: "off" };

// The TV is given what follows along with a list, as it plays on by itself.
// This many songs are enough for a day.
const TV_SONGS = 300;

const EVERYTHING = { kind: "songs", key: "all", label: "All songs" };

// Whether there is a TV, and whether it plays music: "absent", "unplugged",
// "ready" or "music".
const tvState = (tv) => (tv?.available ? (tv.kind === "music" ? "music" : "ready") : tv?.installed ? "unplugged" : "absent");

// The song the TV plays, with "+" before it while it is not held, or "" when
// the TV plays no music.
const tvSong = (tv) => (tv?.available && tv.kind === "music" && tv.path ? `${tv.paused ? "-" : "+"}${tv.path}` : "");

// What this browser's own picker, AirPlay, says when it does not open.
const CAST_TROUBLE = {
  Unavailable: "This browser has no AirPlay.",
  NotSupportedError: "AirPlay cannot take this song. Try another one.",
  InvalidStateError: "Start the song first, then pick where it plays.",
  NotAllowedError: "AirPlay was blocked. Check your browser's permissions.",
};

// "320 kbps · 44.1 kHz", as far as the server could read it.
function encodingLabel(info) {
  const parts = [];
  if (info?.bitrate > 0) parts.push(`${Math.round(info.bitrate / 1000)} kbps`);
  if (info?.sampleRate > 0) parts.push(`${Number((info.sampleRate / 1000).toFixed(1))} kHz`);
  return parts.join(" · ");
}

// The small player is drawn with the pieces of the Music window, which are
// only fetched once there is music.
const MusicMini = lazy(() => import("../media").then((code) => ({ default: code.MusicMini })));

const MusicContext = createContext(null);

/** useMusic is the library, what plays, and the calls that change it. */
export const useMusic = () => useContext(MusicContext);

/**
 * useMusicWindow tells the session that a window with the music is in view,
 * and whether it is the player. The small player stays away while that is.
 */
export function useMusicWindow(inView, isPlayer) {
  const { attend } = useMusic();
  useEffect(() => (inView ? attend(isPlayer) : undefined), [attend, inView, isPlayer]);
}

/**
 * MusicProvider keeps the music going for everything inside it.
 * @param {Object} props
 * @param {boolean} props.deviceOnline
 * @param {(state: {isPlaying: boolean, isPaused: boolean}) => void} props.onPlaybackChange
 */
export function MusicProvider({ deviceOnline, onPlaybackChange, children }) {
  // What the device lists, or null until it has answered.
  const [listed, setListed] = useState(null);
  const [failed, setFailed] = useState(false);
  const [keptRaw, setKeptRaw] = useState(null);
  const [shuffle, setShuffle] = useSessionState("music", "shuffle", false);
  const [repeat, setRepeat] = useSessionState("music", "repeat", "off");
  const [sendingToTv, setSendingToTv] = useState(false);
  // Hearts that were pressed and are on their way to the device, by path.
  const [wishes, setWishes] = useState({});
  // How many windows are in view that show the music, and how many of them are
  // the player.
  const [windows, setWindows] = useState({ all: 0, players: 0 });
  const time = useMemo(() => createStore(0), []);

  const attend = useCallback((isPlayer) => {
    const count = (by) => setWindows((now) => ({ all: now.all + by, players: now.players + (isPlayer ? by : 0) }));
    count(1);
    return () => count(-1);
  }, []);

  const audio = useAudio(time, {
    onEnded: () => queue.ended(),
    onFailed: () => notify(`Could not play ${audio.track?.title || "that song"}.`, { severity: "error" }),
  });

  const tv = useTvStatus(tvState);
  const onTv = tv === "music";

  // The library is kept current while somebody looks at it, and while a
  // song plays, here or on the TV, which the queue and the player's card
  // need it for. A first reading of a big folder takes a while, and shows
  // as it goes.
  const wanted = deviceOnline && (windows.all > 0 || audio.playing || onTv);
  const reading = !listed?.looked || listed.reading;
  useLive(liveSongs, {
    every: reading ? 2000 : 15000,
    enabled: wanted,
    onData: (answer) => {
      setListed(answer);
      setFailed(false);
    },
    onError: (err) => {
      console.warn("🎵 Error loading the music:", err.message);
      setFailed(true);
    },
  });
  useLive(liveKept, { every: 10000, enabled: wanted, onData: setKeptRaw });

  const library = useMemo(() => readSongs(listed), [listed]);
  const kept = useMemo(() => readKept(keptRaw, library), [keptRaw, library]);
  const liked = useMemo(() => {
    const paths = new Set(kept.likedPaths);
    Object.entries(wishes).forEach(([path, on]) => (on ? paths.add(path) : paths.delete(path)));
    return paths;
  }, [kept, wishes]);

  const follow = (source, last) => whatFollows(library, kept, source, last);
  const queue = useQueue(audio, time, library.byPath, shuffle, repeat, follow);
  const { duration, casting } = audio;
  const playing = audio.playing && !audio.paused;
  // The song as the library has it now, which knows more than when it was started.
  const song = audio.track ? library.byPath.get(audio.track.path) || audio.track : null;

  useEffect(() => {
    onPlaybackChange({ isPlaying: audio.playing, isPaused: audio.paused });
  }, [audio.playing, audio.paused, onPlaybackChange]);

  // A video that starts ends the music, and music that starts ends the video.
  // The window goes too, as there is one player at a time.
  const end = useEvent(() => {
    audio.stop();
    requestModuleClose({ type: "musicPlayer" });
  });
  useEffect(() => (audio.playing ? soundPlayer("music", end) : undefined), [audio.playing, end]);
  useEffect(() => {
    if (!playing) return;
    takeSound("music");
    requestModuleReplace({ type: "musicPlayer" });
  }, [playing]);

  // A song counts as played once it has been on for a little while, so
  // skipping through a list leaves no trace.
  const heard = audio.playing ? audio.track?.path : "";
  useEffect(() => {
    if (!heard) return undefined;
    const timer = setTimeout(() => notePlayed(heard), 10000);
    return () => clearTimeout(timer);
  }, [heard]);

  const toggle = () => {
    if (playing) audio.pause();
    else if (!audio.track) queue.playList(library.songs, -1, EVERYTHING);
    else if (!audio.resume()) audio.play(audio.track);
  };

  const toggleLike = useEvent((target) => {
    const { path } = target;
    const on = !liked.has(path);
    setWishes((now) => ({ ...now, [path]: on }));
    likeSong(path, on)
      .catch((err) => notify(err.message, { severity: "error" }))
      .finally(() =>
        setWishes((now) => {
          const rest = { ...now };
          delete rest[path];
          return rest;
        })
      );
  });

  const tvNow = useTvStatus(tvSong);
  // What the list the TV was given is: { kind, key, label }. tvSent is the
  // list itself when this browser gave it, without the ones that follow it:
  // { paths, source }.
  const [tvSource, setTvSource] = useState(null);
  const tvSent = useRef(null);

  // Plays songs on the screen plugged into the device, and holds what plays
  // here. The TV goes on through the list by itself. `list` is the paths of
  // the list that was asked for, where the request has more after them, and
  // `source` what that list is. A request with a `device` goes to that
  // device of the network, and "tv" is the TV. One without goes where the
  // music plays already.
  const sendToTv = async (request, list = request.paths, source = null) => {
    if (playing) audio.pause();
    setSendingToTv(true);
    try {
      await tvPlay({ kind: "music", index: 0, position: 0, shuffle: false, repeat, ...request });
      tvSent.current = { paths: list, source };
      // It goes on there. What was held here is not in the way any more.
      audio.stop();
      requestModuleReplace({ type: "musicPlayer" });
    } catch (err) {
      notify(err.message, { severity: "error", title: request.device && request.device !== "tv" ? "Casting" : "TV" });
    } finally {
      setSendingToTv(false);
    }
  };
  // A list for the TV with the ones that follow it. They are mixed here and
  // not there, so that a shuffled album is over before the next one starts.
  const withRest = (paths, source, mixed) => {
    const out = [...paths];
    let from = source;
    while (repeat === "off" && out.length < TV_SONGS) {
      const next = follow(from, library.byPath.get(out[out.length - 1]));
      const songs = (next?.songs || []).map((entry) => entry.path);
      if (!songs.some((path) => !out.includes(path))) break;
      out.push(...(mixed ? shuffled(songs) : songs));
      from = next.source;
    }
    return out;
  };
  // What plays goes on there, from the song and the place it is at: on the
  // TV, or on the device of the network with that id. Music that is already
  // somewhere else moves from there.
  const playOn = (device) => {
    const there = whatTvHas();
    if (onTv && there?.path) {
      const sent = tvSent.current?.paths || [];
      const from = sent.indexOf(there.path);
      const paths = from >= 0 ? sent.slice(from) : [there.path];
      return sendToTv({ paths, position: Number(there.position) || 0, device }, paths, tvSent.current?.source || null);
    }
    const rest = queue.rest();
    setTvSource(queue.source);
    if (!rest.length) return sendToTv({ paths: library.songs.map((entry) => entry.path), shuffle, device }, undefined, queue.source);
    const same = audio.playing && rest[0] === song?.path;
    const position = same ? time.get() : 0;
    if (repeat !== "off") return sendToTv({ paths: rest, position, device }, rest, queue.source);
    const left = queue.left();
    return sendToTv({ paths: withRest(left, queue.source, shuffle), position, device }, left, queue.source);
  };
  const playOnTv = () => playOn("tv");

  // What the TV plays goes on here instead, from the song and the place it is
  // at: in the list the TV was given, when this browser gave it and the TV
  // is still in it, and else in the song's album. The song starts in the tap
  // itself, which is what lets a phone start the sound, and the TV is told
  // to stop after that.
  const playHere = () => {
    const has = whatTvHas();
    if (!has?.available || has.kind !== "music") return;
    const at = library.byPath.get(has.path);
    if (at) {
      const sent = (tvSent.current?.paths || []).map((path) => library.byPath.get(path)).filter(Boolean);
      const album = library.byAlbum.get(at.albumKey);
      const [songs, source] = sent.includes(at)
        ? [sent, tvSent.current.source]
        : album?.songs.includes(at)
        ? [album.songs, { kind: "album", key: album.key, label: album.title }]
        : [[at], null];
      queue.playList(songs, songs.indexOf(at), source, Number(has.position) || 0);
    }
    setSendingToTv(true);
    tvControl("stop")
      .catch((err) => notify(err.message, { severity: "error", title: "TV" }))
      .finally(() => setSendingToTv(false));
  };

  // play starts a list of songs: here, or on the TV while the TV plays
  // music, so that what is picked next goes where the music is. Without an
  // index it starts at the top, or anywhere when shuffled. `mixed` turns
  // shuffle on for it.
  const play = useEvent((songs, index, source, mixed = false) => {
    if (!songs.length) return;
    const random = mixed || shuffle;
    if (mixed) setShuffle(true);
    const first = index >= 0 ? index : random ? Math.floor(Math.random() * songs.length) : 0;
    if (onTv) {
      setTvSource(source);
      const paths = songs.map((entry) => entry.path);
      if (repeat !== "off") sendToTv({ paths, index: first, shuffle: random }, paths, source);
      else if (random) sendToTv({ paths: withRest([paths[first], ...shuffled(paths.filter((_, at) => at !== first))], source, true) }, paths, source);
      else sendToTv({ paths: withRest(paths, source, false), index: first }, paths, source);
      return;
    }
    queue.playList(songs, first, source);
    if (mixed) queue.mix(true);
  });

  // What plays, wherever it plays: its path, whether it is moving, what
  // list it is from, and the call that holds it or lets it go on.
  const now = onTv
    ? { path: tvNow.slice(1), moving: tvNow.startsWith("+"), on: true, source: tvSource, toggle: () => tvControl("toggle").catch(() => {}) }
    : { path: song?.path || "", moving: playing, on: audio.playing, source: queue.source, toggle };

  // This browser's own picker: AirPlay, on an iPhone and in Safari.
  const cast = async () => {
    try {
      await audio.cast();
    } catch (err) {
      // Nothing was picked.
      if (err.name === "AbortError") return;
      console.error("🎵 AirPlay error:", err);
      notify(CAST_TROUBLE[err.name] || "AirPlay did not open.", { severity: "error" });
    }
  };

  const player = {
    song,
    playing,
    // A song is on, playing or held. After Stop none is.
    on: audio.playing,
    hasSongs: library.songs.length > 0,
    duration,
    time,
    casting,
    shuffle,
    repeat,
    tv,
    // A press on the TV's button is on its way, there or back.
    sendingToTv,
    liked: Boolean(song && liked.has(song.path)),
    source: queue.source,
    detail: [casting ? "Casting" : "", encodingLabel(audio.info)].filter(Boolean).join(" · "),
    toggle,
    skip: queue.skip,
    previous: queue.previous,
    seek: audio.seek,
    stop: audio.stop,
    setVolume,
    toggleMute,
    toggleShuffle: () => {
      setShuffle(!shuffle);
      queue.mix(!shuffle);
    },
    cycleRepeat: () => setRepeat(REPEAT_NEXT[repeat]),
    toggleLike: () => song && toggleLike(song),
    playOnTv,
    playOn,
    playHere,
    cast,
    // This browser's own picker, where it is AirPlay: { label, pick }.
    ownCast: audio.own(),
  };

  // The lock screen, a headset's buttons and the keyboard's media keys show
  // the song and work the player.
  const keys = useEvent((action, detail) => {
    if (action === "play" || action === "pause") toggle();
    else if (action === "nexttrack") queue.skip();
    else if (action === "previoustrack") queue.previous();
    else if (action === "seekto") audio.seek(detail.seekTime);
    else if (action === "stop") audio.stop();
  });
  const chosen = Boolean(audio.track);
  useEffect(() => {
    if (!chosen) return undefined;
    const handlers = {};
    ["play", "pause", "nexttrack", "previoustrack", "seekto", "stop"].forEach((action) => {
      handlers[action] = (detail) => keys(action, detail);
    });
    musicSession.bind(handlers);
    return musicSession.clear;
  }, [chosen, keys]);
  useEffect(() => {
    if (song) musicSession.describe({ title: song.title, subtitle: song.artist, album: song.album || "", artwork: coverUrl(song.cover) });
  }, [song]);
  useEffect(() => {
    if (!chosen) return;
    musicSession.state(audio.playing ? (audio.paused ? "paused" : "playing") : "none");
    musicSession.position(audio.playing ? duration : 0, time.get());
  }, [chosen, audio.playing, audio.paused, duration, time]);

  const music = {
    listed,
    failed,
    library,
    kept,
    // The liked songs and the playlists have been read.
    keptRead: Boolean(keptRaw),
    liked,
    queue,
    player,
    toggleLike,
    play,
    now,
    sendToTv,
    attend,
  };
  return <MusicContext.Provider value={music}>{children}</MusicContext.Provider>;
}

/**
 * musicPlayerApp is whether the player app is open for the music: "none",
 * "shown", or "hidden" while it is put away. The app is the music's card,
 * which MusicDockGate draws.
 */
export const musicPlayerApp = createStore("none");

/**
 * MusicDockGate is where the music's card goes, and its row on a phone.
 * Nothing is there until a song is on, here or on the TV, or the player app
 * is open.
 */
export function MusicDockGate() {
  const { player } = useMusic();
  const app = musicPlayerApp.use();
  if (!player.on && player.tv !== "music" && app !== "shown") return null;
  return (
    <Suspense fallback={null}>
      <MusicMini />
    </Suspense>
  );
}
