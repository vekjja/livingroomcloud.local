import { useEffect, useRef, useState } from "react";
import { fetchAudioInfo, fileUrl } from "../../../utils/files";
import { ownCast } from "../../../utils/cast";
import { soundLevel } from "../../../utils/sound";

const SILENT = { track: null, playing: false, paused: false, duration: 0, info: null };

/**
 * useAudio plays songs through one ordinary audio element that reads the file
 * over HTTP. The browser does the buffering and the seeking, keeps playing
 * when the phone locks, and can hand the same address to a cast device. The
 * song stops when the component goes.
 *
 * It answers with the state of the player and the calls that change it.
 * `playing` says a song is on, and `paused` that it is held. `time` is a
 * store, so that only what shows the clock renders as it runs.
 */
export function useAudio(time, { onEnded, onFailed }) {
  const [state, setState] = useState(SILENT);
  const [casting, setCasting] = useState(false);
  const audioRef = useRef(null);
  const change = (next) => setState((now) => ({ ...now, ...next }));
  const handlers = useRef(null);
  handlers.current = { onEnded, onFailed };
  // Where the length that shows is from. The element's is a guess at first,
  // and the server's is a better one, from the start of the file. Once the
  // whole song has loaded, the element knows.
  const lengthFrom = useRef("");
  // Counts songs, so an answer about an earlier one is dropped.
  const turn = useRef(0);
  // Where a song that goes on from another player starts, until it has.
  const startAt = useRef(0);

  useEffect(() => {
    const audio = new Audio();
    audioRef.current = audio;
    const hear = () => {
      const { volume, muted } = soundLevel.get();
      audio.volume = volume;
      audio.muted = muted;
    };
    hear();
    const unhear = soundLevel.subscribe(hear);
    audio.preload = "auto";
    audio.playsInline = true;

    // A stopped player has no source. Events that trail in after a stop must
    // not bring the old song's state back.
    const on = (name, listener) =>
      audio.addEventListener(name, () => {
        if (audio.getAttribute("src")) listener();
      });
    const readDuration = () => {
      const { duration, buffered } = audio;
      if (!(duration > 0) || !Number.isFinite(duration) || lengthFrom.current === "song") return;
      const whole = buffered.length === 1 && buffered.start(0) < 0.5 && buffered.end(0) > duration - 0.5;
      if (!whole && lengthFrom.current === "server") return;
      if (whole) lengthFrom.current = "song";
      change({ duration });
    };
    ["loadedmetadata", "durationchange", "progress", "suspend"].forEach((name) => on(name, readDuration));
    // A browser that did not take the place before it knew the song takes it now.
    on("loadedmetadata", () => {
      const from = startAt.current;
      startAt.current = 0;
      if (from > 0 && Math.abs(audio.currentTime - from) > 1) audio.currentTime = from;
    });
    on("timeupdate", () => time.set(audio.currentTime));
    on("play", () => change({ playing: true, paused: false }));
    // The end of a song pauses the element too. That is not a pause.
    on("pause", () => !audio.ended && change({ paused: true }));
    on("ended", () => handlers.current.onEnded());
    on("error", () => {
      console.error("🎵 Audio error:", audio.error?.message || audio.error?.code);
      change({ playing: false, paused: false });
      handlers.current.onFailed();
    });
    if (audio.remote) {
      const follow = () => setCasting(audio.remote.state === "connected");
      ["connect", "connecting", "disconnect"].forEach((name) => audio.remote.addEventListener(name, follow));
    }

    return () => {
      turn.current += 1;
      unhear();
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
    };
  }, [time]);

  const loaded = () => Boolean(audioRef.current?.getAttribute("src"));

  return {
    ...state,
    casting,

    // This runs inside the tap that chose the song, which is what lets a
    // phone start the sound. `from` is where in the song it starts, in
    // seconds, for one that goes on from another player.
    play(track, from = 0) {
      turn.current += 1;
      const mine = turn.current;
      const current = () => mine === turn.current;
      lengthFrom.current = "";
      startAt.current = from;
      time.set(from);
      setState({ ...SILENT, track, playing: true });
      // The size is part of the address so a replaced file is not played
      // from a copy the browser kept.
      audioRef.current.src = `${fileUrl(track.path)}${track.size ? `&v=${track.size}` : ""}`;
      if (from > 0) audioRef.current.currentTime = from;
      audioRef.current.play().catch((err) => {
        if (!current() || err?.name === "AbortError") return;
        // The browser wants a tap first. The song is ready and waits.
        if (err?.name === "NotAllowedError") change({ paused: true });
        else console.error("🎵 Could not start the song:", err);
      });
      // The server reads the length and encoding from the file itself, so
      // they show before the song has loaded. Without its answer the player
      // still shows its own length.
      fetchAudioInfo(track.path).then(
        (info) => {
          if (!current()) return;
          change({ info });
          if (!(info.durationMs > 0) || lengthFrom.current === "song") return;
          lengthFrom.current = "server";
          change({ duration: info.durationMs / 1000 });
        },
        () => {}
      );
    },
    pause: () => audioRef.current.pause(),
    /** resume answers false when there is no song to go on with. */
    resume() {
      if (!loaded()) return false;
      audioRef.current.play().catch((err) => console.error("🎵 Error playing audio:", err));
      return true;
    },
    // The song stays picked, to be started again.
    stop() {
      turn.current += 1;
      audioRef.current.pause();
      audioRef.current.removeAttribute("src");
      audioRef.current.load();
      time.set(0);
      change({ playing: false, paused: false });
    },
    /** forget stops, and does not keep the song. */
    forget() {
      this.stop();
      setState(SILENT);
    },
    seek(seconds) {
      if (!loaded()) return;
      const target = Math.max(0, Math.min(seconds, state.duration || seconds));
      audioRef.current.currentTime = target;
      time.set(target);
    },
    /** own is this browser's own picker, where it is AirPlay, or null. */
    own: () => ownCast(audioRef.current),
    /** cast asks which device to play on. It throws when this browser cannot. */
    async cast() {
      const { remote } = audioRef.current;
      if (!remote) throw Object.assign(new Error(), { name: "Unavailable" });
      if (remote.state === "disconnected") await remote.prompt();
      return remote.state;
    },
  };
}
