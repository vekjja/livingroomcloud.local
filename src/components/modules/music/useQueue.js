import { useRef, useState } from "react";
import { shuffled } from "./musicModel";

const EMPTY = { paths: [], order: [], at: -1, source: null, next: [] };

// The order a list of `count` songs is played in, starting with the one at
// `first`. Shuffled, the rest follow in any order.
function orderFrom(count, first, mixed) {
  const all = Array.from({ length: count }, (_, index) => index);
  if (!mixed) return { order: all, at: first };
  return { order: [first, ...shuffled(all.filter((index) => index !== first))], at: 0 };
}

/**
 * useQueue decides which song follows which. A list is started from a page:
 * an album, a playlist, what a search found. It is played in its own order
 * or shuffled, and songs somebody asked to hear next go before the rest of
 * it. Songs are kept by their paths, so a list is at most a few thousand
 * short strings.
 *
 * @param {Object} audio - What useAudio returns.
 * @param {Object} time - The store of the place in the song.
 * @param {Map} byPath - The songs of the library.
 * @param {boolean} shuffle
 * @param {"all"|"one"|"off"} repeat
 */
export function useQueue(audio, time, byPath, shuffle, repeat) {
  const [queue, setQueue] = useState(EMPTY);
  // What it is now, for the calls that come between two renders.
  const now = useRef(queue);
  const set = (next) => {
    now.current = next;
    setQueue(next);
  };
  const latest = useRef(null);
  latest.current = { audio, byPath, shuffle, repeat };

  // A song that has gone from the library cannot be started.
  const start = (path) => {
    const song = latest.current.byPath.get(path);
    if (song) latest.current.audio.play(song);
    return Boolean(song);
  };

  // Starts the song at `at` of the order, or the first after it that is
  // still there.
  const startAt = (queue, at) => {
    for (let place = at; place < queue.order.length; place += 1) {
      if (start(queue.paths[queue.order[place]])) {
        set({ ...queue, at: place });
        return true;
      }
    }
    return false;
  };

  // `ended` is a song that came to its end by itself, which stops at the
  // end of the list unless the list repeats. The Next button always moves on.
  const advance = (ended) => {
    let queue = now.current;
    while (queue.next.length) {
      const [path, ...rest] = queue.next;
      queue = { ...queue, next: rest };
      set(queue);
      if (start(path)) return;
    }
    if (queue.at + 1 < queue.order.length && startAt(queue, queue.at + 1)) return;
    if (!queue.order.length || (ended && latest.current.repeat === "off")) {
      latest.current.audio.stop();
      return;
    }
    // Round again, in a new order when it is shuffled.
    const mixed = latest.current.shuffle && queue.order.length > 1;
    const first = mixed ? Math.floor(Math.random() * queue.order.length) : 0;
    if (!startAt({ ...queue, ...orderFrom(queue.paths.length, first, mixed) }, 0)) latest.current.audio.stop();
  };

  const playing = () => latest.current.audio.track?.path;
  const inList = (queue) => queue.at >= 0 && playing() === queue.paths[queue.order[queue.at]];

  return {
    /** What the list being played is: { kind, key, label }. */
    source: queue.source,
    /** The songs asked for by hand, which go first: [{ song, place }]. */
    next: queue.next.map((path, place) => ({ song: byPath.get(path), place })).filter((entry) => entry.song),
    /** The rest of the list, in the order it will be played: [{ song, place }]. */
    upcoming: queue.order
      .slice(queue.at + 1, queue.at + 101)
      .map((index, offset) => ({ song: byPath.get(queue.paths[index]), place: queue.at + 1 + offset }))
      .filter((entry) => entry.song),
    /** The whole list from the song it is at, for another player to go on with. */
    rest: () => {
      const queue = now.current;
      const from = Math.max(0, queue.at);
      return [...queue.order.slice(from), ...queue.order.slice(0, from)].map((index) => queue.paths[index]);
    },

    /** Plays `songs` from the one at `index`. Without an index it starts at the top, or anywhere when shuffled. */
    playList(songs, index, source) {
      if (!songs.length) return;
      const mixed = latest.current.shuffle;
      const first = index >= 0 ? index : mixed ? Math.floor(Math.random() * songs.length) : 0;
      set({ ...now.current, paths: songs.map((song) => song.path), ...orderFrom(songs.length, first, mixed), source });
      latest.current.audio.play(songs[first]);
    },
    skip: () => advance(false),
    ended() {
      if (latest.current.repeat === "one" && start(playing())) return;
      advance(true);
    },
    // Previous goes back to the start of the song first, then to the song
    // before. From a song that was asked for by hand it goes back to the list.
    previous() {
      const queue = now.current;
      const { audio } = latest.current;
      if (!inList(queue) && queue.at >= 0 && startAt(queue, queue.at)) return;
      if ((time.get() > 3 && audio.playing) || queue.at <= 0 || !startAt(queue, queue.at - 1)) audio.seek(0);
    },
    /** Skips ahead to a song of the list, by its place in the order. */
    jump: (place) => startAt(now.current, place),
    /** Shuffling keeps the song that plays and mixes the rest. Unshuffled, the list goes on from that song. */
    mix(mixed) {
      const queue = now.current;
      if (queue.at >= 0) set({ ...queue, ...orderFrom(queue.paths.length, queue.order[queue.at], mixed) });
    },
    /** Puts songs before or after the ones already asked for. With nothing playing, the first starts. */
    add(songs, first) {
      const paths = songs.map((song) => song.path);
      const queue = now.current;
      set({ ...queue, next: first ? [...paths, ...queue.next] : [...queue.next, ...paths] });
      if (!latest.current.audio.playing) advance(false);
    },
    remove: (place) => set({ ...now.current, next: now.current.next.filter((_, index) => index !== place) }),
    clear: () => set({ ...now.current, next: [] }),
  };
}
