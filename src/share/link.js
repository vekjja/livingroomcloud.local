// What the page asks the device for. The link's token is in the page's
// address, and is given once, for a pass. Everything else takes the pass.

const token = window.location.pathname.split("/")[2] || "";

/** The second the link starts at, from "#t=83" at its end, or 0. */
export const startAt = Number(/[#&]t=(\d{1,6})(?:&|$)/.exec(window.location.hash)?.[1]) || 0;
const KEPT = `livingroom.link.${token}`;

// A link that plays once is this browser's, so the pass outlasts the tab. A
// browser that keeps nothing asks again, and that is all.
function keep(pass, once) {
  try {
    (once ? localStorage : sessionStorage).setItem(KEPT, pass);
  } catch {
    // Not kept.
  }
}

function kept() {
  try {
    return localStorage.getItem(KEPT) || sessionStorage.getItem(KEPT) || "";
  } catch {
    return "";
  }
}

function forget() {
  try {
    localStorage.removeItem(KEPT);
    sessionStorage.removeItem(KEPT);
  } catch {
    // Nothing was kept.
  }
}

let pass = kept();

async function post(name, body) {
  const res = await fetch(`/s/api/${name}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), cache: "no-store" });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}

/**
 * openLink answers { info } with what the link is for, or { trouble }:
 * "password" when it has one, "wrong" when that was not it, "locked" after
 * too many, with how long to `wait`, "over" for a link that opens nothing,
 * and "away" when the device does not answer.
 */
export async function openLink(password = "") {
  try {
    const { status, body } = await post("open", { token, password, pass });
    if (status === 200) {
      pass = body.pass;
      keep(pass, body.once);
      return { info: body };
    }
    if (["password", "wrong", "locked"].includes(body.error)) return { trouble: body.error, wait: body.wait };
    // The relay answers 404 for a device that has no links out any more.
    if (status === 410 || status === 404) {
      forget();
      return { trouble: "over" };
    }
  } catch {
    // No answer.
  }
  return { trouble: "away" };
}

/** ended tells the device that it played to its end. */
export const ended = () => post("ended", { pass }).catch(() => {});

/** address is where something about what the link is for is. */
export function address(name, query = {}) {
  const params = new URLSearchParams({ pass });
  Object.entries(query).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== "") params.set(key, String(value));
  });
  return `/s/api/${name}?${params}`;
}

/** ask reads something about what the link is for. */
export async function ask(name) {
  const res = await fetch(address(name));
  if (!res.ok) throw new Error(`The device answered ${res.status}`);
  return res.json();
}

/**
 * whatIsWrong finds out why something did not play: "over", "busy",
 * "unplayable", or "" when the device would send it.
 */
export async function whatIsWrong() {
  try {
    const stop = new AbortController();
    const res = await fetch(address("stream"), { headers: { Range: "bytes=0-0" }, signal: stop.signal });
    stop.abort();
    if (res.status === 410 || res.status === 404) return "over";
    if (res.status === 429) return "busy";
    if (res.status === 409) return "unplayable";
    return "";
  } catch {
    return "away";
  }
}
