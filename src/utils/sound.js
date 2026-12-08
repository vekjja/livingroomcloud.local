// One player sounds at a time in a browser: a video that starts stops the
// music, and music that starts holds the video. Each player says how to
// quiet it, and takes the sound when it starts.

const players = new Map();

/**
 * soundPlayer makes a player known for as long as it has something on.
 * `quiet` stops or holds it. Returns a function that takes it away again.
 */
export function soundPlayer(name, quiet) {
  players.set(name, quiet);
  return () => {
    if (players.get(name) === quiet) players.delete(name);
  };
}

/** takeSound quiets every player but the one called `name`, which is starting. */
export function takeSound(name) {
  players.forEach((quiet, other) => {
    if (other !== name) quiet();
  });
}
