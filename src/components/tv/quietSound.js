// A sound with nothing in it, played in a loop.
//
// A phone puts media controls on its lock screen only for a page that is
// playing something itself. While the TV plays, the page plays this, and the
// lock screen's buttons become the TV's remote.
//
// A browser lets a page start a sound only from a tap. So the first tap that
// is meant for the TV starts it once ("unlock"), and after that the page may
// start and stop it by itself.

const SECONDS = 30;
const RATE = 8000;

let audio = null;
let unlocked = false;
let wanted = false;
let armed = false;

// A WAV file of silence: one channel, eight bits, where 128 is no sound.
function silence() {
  const samples = SECONDS * RATE;
  const buffer = new ArrayBuffer(44 + samples);
  const view = new DataView(buffer);
  const text = (at, word) => {
    for (let i = 0; i < word.length; i += 1) view.setUint8(at + i, word.charCodeAt(i));
  };
  text(0, "RIFF");
  view.setUint32(4, 36 + samples, true);
  text(8, "WAVE");
  text(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, RATE, true);
  view.setUint32(28, RATE, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  text(36, "data");
  view.setUint32(40, samples, true);
  new Uint8Array(buffer, 44).fill(128);
  return URL.createObjectURL(new Blob([buffer], { type: "audio/wav" }));
}

function element() {
  if (audio || typeof Audio !== "function") return audio;
  audio = new Audio();
  audio.loop = true;
  audio.preload = "auto";
  audio.src = silence();
  return audio;
}

function start() {
  const sound = element();
  if (!sound) return;
  const pending = sound.play();
  if (!pending?.then) return;
  pending.then(
    () => {
      unlocked = true;
      if (!wanted) sound.pause();
    },
    () => {
      // Not from a tap. The next tap anywhere on the page starts it.
      if (wanted) arm();
    }
  );
}

function arm() {
  if (armed || typeof document === "undefined") return;
  armed = true;
  const onTap = () => {
    armed = false;
    document.removeEventListener("pointerdown", onTap, true);
    document.removeEventListener("keydown", onTap, true);
    if (wanted) start();
  };
  document.addEventListener("pointerdown", onTap, true);
  document.addEventListener("keydown", onTap, true);
}

/** unlockQuietSound is called inside a tap that is meant for the TV. */
export function unlockQuietSound() {
  if (!unlocked) start();
}

/** playQuietSound starts or stops the sound. */
export function playQuietSound(on) {
  wanted = Boolean(on);
  if (wanted) {
    start();
    return;
  }
  audio?.pause();
}
