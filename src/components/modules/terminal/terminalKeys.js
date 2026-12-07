// What the keys of a terminal send, for the ones a phone's keyboard does not
// have, and the gestures that stand in for some of them.

const ESC = "\x1b";

// The letter each of these keys ends its sequence with.
const CURSOR = { up: "A", down: "B", right: "C", left: "D", home: "H", end: "F" };
const PLAIN = { esc: ESC, tab: "\t", pageUp: `${ESC}[5~`, pageDown: `${ESC}[6~` };

/**
 * keySequence is what a named key sends. A program such as an editor can ask
 * for the cursor keys in another form, which `term.modes` knows. With Ctrl
 * or Alt held they say so in the form xterm made for it.
 */
export function keySequence(name, term, { ctrl = false, alt = false } = {}) {
  if (PLAIN[name]) return (alt ? ESC : "") + PLAIN[name];
  const letter = CURSOR[name];
  if (!letter) return "";
  const held = 1 + (alt ? 2 : 0) + (ctrl ? 4 : 0);
  if (held > 1) return `${ESC}[1;${held}${letter}`;
  return `${ESC}${term?.modes.applicationCursorKeysMode ? "O" : "["}${letter}`;
}

/**
 * withModifiers is what one typed character becomes with Ctrl or Alt held:
 * Ctrl+C is the character 3, and Alt puts an Escape in front.
 */
export function withModifiers(text, { ctrl = false, alt = false }) {
  if (text.length !== 1 || (!ctrl && !alt)) return text;
  let out = text;
  if (ctrl) {
    const code = text.toUpperCase().charCodeAt(0);
    if (text === " ") out = "\x00";
    else if (code === 63) out = "\x7f";
    else if (code >= 64 && code <= 95) out = String.fromCharCode(code & 31);
  }
  return (alt ? ESC : "") + out;
}

const distance = (a, b) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);

/**
 * attachGestures gives a terminal what a finger can do on it:
 *   - a drag up or down goes through what was printed,
 *   - a drag left or right moves the cursor, a character at a time,
 *   - a pinch changes the size of the text.
 * A tap is left alone, so it still brings the keyboard up.
 * @param {HTMLElement} element
 * @param {Object} on
 * @param {() => {width: number, height: number}} on.cell - The size of one character.
 * @param {(lines: number) => void} on.scroll - Negative is toward what is older.
 * @param {(steps: number) => void} on.sideways - Negative is to the left.
 * @param {(scale: number, done: boolean) => void} on.pinch - How far apart the
 *   fingers are now, as a share of how far they were at first.
 * @returns a function that takes the gestures away again.
 */
export function attachGestures(element, on) {
  // What one finger is doing: nothing yet, or going along one axis.
  let drag = null;
  // How far apart two fingers were at first, and how far they have got.
  let pinch = 0;
  let scale = 1;

  const start = (event) => {
    if (event.touches.length === 2) {
      drag = null;
      pinch = distance(event.touches[0], event.touches[1]);
      scale = 1;
      return;
    }
    const [touch] = event.touches;
    drag = event.touches.length === 1 ? { x: touch.clientX, y: touch.clientY, axis: "", left: 0 } : null;
  };

  const move = (event) => {
    if (pinch && event.touches.length === 2) {
      if (event.cancelable) event.preventDefault();
      event.stopPropagation();
      scale = distance(event.touches[0], event.touches[1]) / pinch;
      on.pinch(scale, false);
      return;
    }
    if (!drag || event.touches.length !== 1) return;
    const [touch] = event.touches;
    const dx = touch.clientX - drag.x;
    const dy = touch.clientY - drag.y;
    if (!drag.axis) {
      // A finger that has hardly moved may still be a tap.
      if (Math.hypot(dx, dy) < 10) return;
      drag.axis = Math.abs(dy) >= Math.abs(dx) ? "y" : "x";
      drag.x = touch.clientX;
      drag.y = touch.clientY;
      return;
    }
    // The terminal does this, and not the page or the terminal's own scrolling.
    if (event.cancelable) event.preventDefault();
    event.stopPropagation();
    const cell = on.cell();
    if (drag.axis === "y") {
      const lines = Math.trunc((drag.y - touch.clientY) / cell.height);
      if (!lines) return;
      drag.y -= lines * cell.height;
      on.scroll(lines);
    } else {
      // Twice a character's width for each step, so that the cursor does
      // not run away from the finger.
      const steps = Math.trunc((touch.clientX - drag.x) / (cell.width * 2));
      if (!steps) return;
      drag.x += steps * cell.width * 2;
      on.sideways(steps);
    }
  };

  const end = (event) => {
    if (pinch && event.touches.length < 2) {
      pinch = 0;
      on.pinch(scale, true);
    }
    // After a drag, the lift of the finger is not a tap on the terminal.
    if (drag?.axis && event.cancelable) event.preventDefault();
    drag = null;
  };

  const options = { capture: true, passive: false };
  element.addEventListener("touchstart", start, options);
  element.addEventListener("touchmove", move, options);
  element.addEventListener("touchend", end, options);
  element.addEventListener("touchcancel", end, options);
  return () => {
    element.removeEventListener("touchstart", start, options);
    element.removeEventListener("touchmove", move, options);
    element.removeEventListener("touchend", end, options);
    element.removeEventListener("touchcancel", end, options);
  };
}

/** copyText puts text on the clipboard, also on a page a browser does not offer its clipboard to. */
export async function copyText(text) {
  if (!text) return false;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // No clipboard on a plain http page. The old way still works there.
  }
  const holder = document.createElement("textarea");
  holder.value = text;
  holder.setAttribute("readonly", "");
  holder.style.cssText = "position: fixed; top: 0; left: 0; opacity: 0;";
  document.body.appendChild(holder);
  holder.select();
  let copied = false;
  try {
    copied = document.execCommand("copy");
  } catch {
    copied = false;
  }
  holder.remove();
  return copied;
}
