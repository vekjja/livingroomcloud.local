// The logo that turns while something loads. It is drawn in share.html, which
// starts it turning. This speeds it up and puts it away.

const SLOW = 1.8;
const FAST = 6;
const SPIN_UP_MS = 700;
const FADE_MS = 500;
// The least time it is seen for.
const LEAST_MS = 1000;
const SLOW_LOAD_MS = 10000;

const box = document.getElementById("logo");
const coin = document.getElementById("coin");
const words = box.querySelector("p");

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// When it came into view. The page showed it before this script ran.
let since = performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? performance.now();
let slowTimer = 0;

const turning = () => coin.getAnimations()[0];

/** showLogo has it turn, from now on or as it already does. */
export function showLogo() {
  const hidden = document.documentElement.hasAttribute("data-locked") || box.classList.contains("away");
  if (hidden) since = performance.now();
  document.documentElement.removeAttribute("data-locked");
  box.classList.remove("away", "leaving");
  turning()?.updatePlaybackRate(1);
  clearTimeout(slowTimer);
  slowTimer = setTimeout(() => {
    words.textContent = "It's on its way. The couch is a long way off today.";
  }, SLOW_LOAD_MS);
}

/** hideLogo takes it away at once. */
export function hideLogo() {
  clearTimeout(slowTimer);
  words.textContent = "";
  document.documentElement.removeAttribute("data-locked");
  box.classList.add("away");
}

/** spinUp answers once it turns as fast as it goes, and has been seen for a moment. */
export async function spinUp() {
  clearTimeout(slowTimer);
  words.textContent = "";
  await sleep(Math.max(0, since + LEAST_MS - performance.now()));
  const spin = turning();
  // Somebody who has asked for less motion has a logo that is still.
  if (!spin) return;
  const start = performance.now();
  await new Promise((resolve) => {
    const step = (now) => {
      const part = Math.min(1, Math.max(0, now - start) / SPIN_UP_MS);
      spin.playbackRate = (SLOW + (FAST - SLOW) * part * part) / SLOW;
      if (part < 1) requestAnimationFrame(step);
      else resolve();
    };
    requestAnimationFrame(step);
    // A page that is out of sight draws nothing, and must not wait for that.
    setTimeout(resolve, SPIN_UP_MS * 2);
  });
}

/** fadeLogo fades it out. */
export async function fadeLogo() {
  box.classList.add("leaving");
  await sleep(FADE_MS);
  hideLogo();
}
