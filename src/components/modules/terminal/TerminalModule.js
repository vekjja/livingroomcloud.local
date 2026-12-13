import React, { useContext, useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import "./terminalFont.css";
import {
  Box,
  Button,
  Divider,
  IconButton,
  ListItemIcon,
  Menu,
  MenuItem,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import { alpha, lighten, useTheme } from "@mui/material/styles";
import AddRoundedIcon from "@mui/icons-material/AddRounded";
import ClearAllRoundedIcon from "@mui/icons-material/ClearAllRounded";
import ContentCopyRoundedIcon from "@mui/icons-material/ContentCopyRounded";
import ContentPasteRoundedIcon from "@mui/icons-material/ContentPasteRounded";
import FitScreenRoundedIcon from "@mui/icons-material/FitScreenRounded";
import HelpOutlineRoundedIcon from "@mui/icons-material/HelpOutlineRounded";
import HomeRoundedIcon from "@mui/icons-material/HomeRounded";
import KeyboardRoundedIcon from "@mui/icons-material/KeyboardRounded";
import LockRoundedIcon from "@mui/icons-material/LockRounded";
import MoreVertRoundedIcon from "@mui/icons-material/MoreVertRounded";
import PowerSettingsNewRoundedIcon from "@mui/icons-material/PowerSettingsNewRounded";
import RemoveRoundedIcon from "@mui/icons-material/RemoveRounded";
import RestartAltRoundedIcon from "@mui/icons-material/RestartAltRounded";
import ScreenshotMonitorRoundedIcon from "@mui/icons-material/ScreenshotMonitorRounded";
import Module from "../Module";
import { WindowContext } from "../windowContext";
import { requestModuleOpen } from "../moduleFocus";
import { rememberSession } from "../moduleSession";
import { EmptyState, labelSx, pillSx, primaryPillSx } from "../../common/controls";
import Prompt from "../../common/Prompt";
import { MONO, MUTED } from "../../../theme/colors";
import { copyText } from "../../../utils/clipboard";
import { notify } from "../../../utils/notify";
import { safeGetItem, safeSetItem } from "../../../utils/storage";
import { forgetTerminalPass, hasTerminalPass, openTerminal, terminalStatus } from "../../../utils/terminal";
import { useEvent } from "../../../utils/useEvent";
import KeyBar from "./KeyBar";
import TerminalLock from "./TerminalLock";
import { attachGestures, keySequence, withModifiers } from "./terminalKeys";

const BACKGROUND = "#0b0c0f";
// The terminal's own font, which has the icons that prompts and programs draw
// with, and what stands in for it until it has arrived.
const FONT_NAME = "FiraMono Nerd Font Mono";
const PLAIN_FONT = 'ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace';
const TERMINAL_FONT = `"${FONT_NAME}", ${PLAIN_FONT}`;
const FONT_KEY = "livingroom.terminal.fontSize";
const KEYS_KEY = "livingroom.terminal.keys";
// The least is small enough for 80 columns across a phone, which is what a
// program such as btop asks for before it will draw.
const FONT_SIZES = { least: 6, most: 26 };
const ROOMY = { cols: 80, rows: 24 };
// How long to wait before each new try at a connection that dropped.
const RETRY_MS = [600, 1500, 3000, 5000, 8000];

// A finger and not a mouse: no keys of its own, so the extra ones show.
const touch = typeof window !== "undefined" && Boolean(window.matchMedia?.("(pointer: coarse)").matches);

const clampFont = (size) => Math.max(FONT_SIZES.least, Math.min(FONT_SIZES.most, Math.round(size)));

function savedFontSize() {
  const saved = Number(safeGetItem(FONT_KEY));
  return saved ? clampFont(saved) : touch ? 12 : 13;
}

// The terminal's colors follow the dashboard's.
function colorsFrom(theme) {
  const { primary, error, success, warning, activity } = theme.palette;
  return {
    background: BACKGROUND,
    foreground: "#e4e6eb",
    cursor: primary.main,
    cursorAccent: BACKGROUND,
    selectionBackground: alpha(primary.main, 0.32),
    selectionInactiveBackground: alpha(primary.main, 0.18),
    scrollbarSliderBackground: "rgba(255,255,255,0.16)",
    scrollbarSliderHoverBackground: "rgba(255,255,255,0.28)",
    scrollbarSliderActiveBackground: alpha(primary.main, 0.6),
    black: "#1c1e24",
    red: error.main,
    green: success.main,
    yellow: warning.main,
    blue: "#5aa2ff",
    magenta: activity.main,
    cyan: primary.main,
    white: "#cfd2d9",
    brightBlack: "#6f7683",
    brightRed: lighten(error.main, 0.3),
    brightGreen: lighten(success.main, 0.35),
    brightYellow: lighten(warning.main, 0.35),
    brightBlue: "#93c1ff",
    brightMagenta: lighten(activity.main, 0.35),
    brightCyan: lighten(primary.main, 0.4),
    brightWhite: "#ffffff",
  };
}

// A dim line of the dashboard's own, among what the shell prints.
const note = (text) => `\x1b[2m\x1b[3m${text}\x1b[0m\r\n`;

// Why there is no terminal here.
const BLOCKED = {
  off: {
    icon: LockRoundedIcon,
    title: "The terminal is switched off",
    detail: "Nobody gets a shell on this device right now. An admin can switch it on at home, under Settings › Security.",
  },
  remote: {
    icon: HomeRoundedIcon,
    title: "This one's for home, for now",
    detail: "Give the terminal a password and it opens from anywhere. Next time you're home, that's under Settings › Security.",
  },
  // Without a password there is no sign-in to tell this page from another
  // website's, so the device only answers at an address of its own.
  address: {
    icon: HomeRoundedIcon,
    title: "Use the device's own address",
    detail:
      "Without a password, the terminal only opens at the device's local address, such as its .local name or its IP number. Set a password and it opens at any address.",
    action: "Set a password",
  },
};

// What is said before a terminal opens on a device without a password. It
// is a warning and not a wall: the device is theirs.
const UNLOCKED = {
  icon: LockRoundedIcon,
  title: "Lock the door first",
  detail: "A terminal can do anything on this device, and without a password so can anyone on your Wi-Fi. Setting one is the safe way in.",
  action: "Set a password",
};

// Having been warned holds for this visit, so that a page loaded again or a
// phone back from another app is not asked twice.
const WARNED_KEY = "livingroom.terminal.warned";

function wasWarned() {
  try {
    return sessionStorage.getItem(WARNED_KEY) === "1";
  } catch {
    return false;
  }
}

function rememberWarned() {
  try {
    sessionStorage.setItem(WARNED_KEY, "1");
  } catch {
    // Private browsing. It asks again next time.
  }
}

// What is said when a shell is over, and what the button offers then.
function endingOf({ reason, code }) {
  switch (reason) {
    case "exit":
      // A shell that was told to end has no exit code worth showing.
      return { text: code > 0 ? `The shell ended, with exit code ${code}.` : "The shell ended.", action: "Start a new one" };
    case "moved":
      return { text: "This terminal is open in another tab now.", action: "Bring it back here" };
    case "full":
      return { text: "That's as many terminals as the device runs at once, and all of them are in use. Close one first.", action: "Try again" };
    case "unauthorized":
      return { text: "Your sign-in has ended. Load the page again to sign in.", action: "Try again" };
    default:
      return { text: "The device could not start a shell.", action: "Try again" };
  }
}

// While the phone's keyboard is up, the page is made as tall as what the
// keyboard leaves, so the terminal and its keys sit right above it. A
// browser only shrinks what is seen, not the page, and the bottom of the
// page would be under the keyboard.
function useRoomForKeyboard(active) {
  useEffect(() => {
    const view = window.visualViewport;
    const page = document.documentElement;
    if (!active || !view) return undefined;
    const fit = () => {
      // A pinch that zooms the page also makes what is seen smaller.
      const up = view.scale < 1.05 && window.innerHeight - view.height > 120;
      if (up) page.style.setProperty("--app-height", `${Math.round(view.height)}px`);
      else page.style.removeProperty("--app-height");
      page.toggleAttribute("data-keyboard-up", up);
      // The browser may have pushed the page up to show what is typed in.
      if (up && (view.offsetTop > 0 || window.scrollY > 0)) window.scrollTo(0, 0);
    };
    fit();
    view.addEventListener("resize", fit);
    view.addEventListener("scroll", fit);
    return () => {
      view.removeEventListener("resize", fit);
      view.removeEventListener("scroll", fit);
      page.style.removeProperty("--app-height");
      page.removeAttribute("data-keyboard-up");
    };
  }, [active]);
}

const HELP = [
  ["Ctrl+C", "Stops what is running. With text selected, it copies that."],
  ["Ctrl+Shift+C", "Copies the selected text."],
  ["Ctrl+V or ⌘V", "Pastes."],
  ["Drag up or down", "Goes through what was printed, with a finger."],
  ["Drag left or right", "Moves the cursor along the line, with a finger."],
  ["Pinch", "Makes the text bigger or smaller."],
  ["ctrl and alt keys", "Hold for the next key you type. Tap again to let go."],
  ["Hold an arrow", "It repeats."],
];

/**
 * The Terminal window: a shell on the device.
 * The shell keeps running while the window is out of sight, and for a while
 * after the page is gone. Closing the window ends it.
 */
export default function TerminalModule({ module, deviceOnline, onClose }) {
  const theme = useTheme();
  const { phone } = useContext(WindowContext);
  const holderRef = useRef(null);
  const termRef = useRef(null);
  const fitRef = useRef(null);
  const linkRef = useRef(null);
  const retryRef = useRef({ timer: 0, tries: 0 });
  const aliveRef = useRef(true);
  // "checking", then "blocked" (why), "warned" (no password: go on?),
  // "locked" (the terminal's own password), or a shell: "connecting", "open",
  // "lost" (trying again) or "ended" (how).
  const [state, setState] = useState({ phase: "checking" });
  const [who, setWho] = useState(null);
  const [fontSize, setFontSize] = useState(savedFontSize);
  const [keysShown, setKeysShown] = useState(() => (safeGetItem(KEYS_KEY) || (touch ? "1" : "0")) === "1");
  // Ctrl and Alt from the key bar, waiting for the next key.
  const [held, setHeld] = useState({ ctrl: false, alt: false });
  const heldRef = useRef(held);
  heldRef.current = held;
  const [menu, setMenu] = useState(null);
  const [pasting, setPasting] = useState(null);
  const [helping, setHelping] = useState(false);
  const [focused, setFocused] = useState(false);

  useRoomForKeyboard(phone && focused && !module.minimized);

  const letGo = () => setHeld((now) => (now.ctrl || now.alt ? { ctrl: false, alt: false } : now));

  // send types into the shell. With no shell, Enter starts one.
  const send = useEvent((text) => {
    if (state.phase === "ended" && text === "\r") {
      start(state.reason !== "moved");
      return;
    }
    if (state.phase === "open") linkRef.current?.type(text);
  });

  // What is typed on a keyboard, with what is held on the key bar.
  const typed = useEvent((text) => {
    send(withModifiers(text, heldRef.current));
    letGo();
  });

  const pressKey = useEvent((key) => {
    if (key.mod) {
      setHeld((now) => ({ ...now, [key.mod]: !now[key.mod] }));
      return;
    }
    send(key.key ? keySequence(key.key, termRef.current, heldRef.current) : withModifiers(key.text, heldRef.current));
    letGo();
  });

  const again = useEvent(() => {
    const retry = retryRef.current;
    clearTimeout(retry.timer);
    retry.timer = setTimeout(() => connect(false), RETRY_MS[Math.min(retry.tries, RETRY_MS.length - 1)]);
    retry.tries += 1;
  });

  // connect asks whether a terminal may open here, and then opens this
  // tab's shell, or a new one.
  const connect = useEvent(async (fresh, password = "") => {
    const term = termRef.current;
    if (!term || !aliveRef.current) return;
    linkRef.current?.close();
    linkRef.current = null;
    let status;
    try {
      status = await terminalStatus();
    } catch {
      // The device is away. It is asked again in a moment.
      if (aliveRef.current) {
        setState((now) => (now.phase === "checking" ? now : { phase: "lost" }));
        again();
      }
      return;
    }
    if (!aliveRef.current) return;
    if (!status.available) {
      setState({ phase: "blocked", reason: status.enabled === false ? "off" : status.reason });
      return;
    }
    if (status.locked && !password && !hasTerminalPass()) {
      setState({ phase: "locked" });
      return;
    }
    // Behind a password of its own there is nothing to warn about.
    if (!status.locked && status.password === false && !wasWarned()) {
      setState({ phase: "warned" });
      return;
    }
    setState((now) => (now.phase === "lost" ? now : password ? { phase: "locked", busy: true } : { phase: "connecting" }));
    const link = openTerminal({
      cols: term.cols,
      rows: term.rows,
      fresh,
      password,
      onReady: (info) => {
        retryRef.current.tries = 0;
        // A shell that was here before prints again what it printed.
        term.reset();
        if (info.replaced) term.write(note("The shell that was here has ended. This is a new one."));
        if (!info.resumed && info.sudo === false) term.write(note("Heads up: sudo is switched off in here. Running pnpm provision once turns it on."));
        setWho(info);
        setState({ phase: "open" });
        link.resize(term.cols, term.rows);
      },
      onOutput: (bytes) => term.write(bytes),
      onEnd: (end) => {
        if (linkRef.current !== link || !aliveRef.current) return;
        linkRef.current = null;
        if (end.reason === "lost") {
          setState({ phase: "lost" });
          again();
        } else if (end.reason === "password" || end.reason === "locked") {
          setState({ phase: "locked", answer: { wrong: Boolean(password), wait: end.wait || 0 } });
        } else {
          setState({ phase: "ended", ...end });
        }
      },
    });
    linkRef.current = link;
  });

  const start = useEvent((fresh) => {
    clearTimeout(retryRef.current.timer);
    retryRef.current.tries = 0;
    setState({ phase: "connecting" });
    connect(fresh);
  });

  const unlock = useEvent((password) => {
    clearTimeout(retryRef.current.timer);
    retryRef.current.tries = 0;
    setState({ phase: "locked", busy: true });
    connect(false, password);
  });

  // It has the keyboard once it can be seen.
  const open = state.phase === "open";
  useEffect(() => {
    if (open && !touch) termRef.current?.focus();
  }, [open]);

  const fit = useEvent(() => {
    const holder = holderRef.current;
    // A window that is put away has no size to fit to.
    if (!holder?.clientWidth || !holder.clientHeight || !termRef.current) return;
    try {
      fitRef.current.fit();
    } catch {
      // Not drawn yet.
    }
  });

  // The terminal measures a character of its font to lay out its rows, so it
  // starts in a font that is already here and changes to its own once that
  // has arrived, which has it measure again.
  useEffect(() => {
    aliveRef.current = true;
    const holder = holderRef.current;
    let term = null;
    let cleanUp = () => {};
    const make = () => {
      if (!aliveRef.current) return;
      const asked = `${fontSize}px "${FONT_NAME}"`;
      const arrived = !document.fonts || document.fonts.check(asked);
      term = new Terminal({
        fontFamily: arrived ? TERMINAL_FONT : PLAIN_FONT,
        fontSize,
        // No extra room between the rows: the lines a program draws its
        // boxes with have to meet.
        lineHeight: 1,
        theme: colorsFrom(theme),
        cursorBlink: true,
        cursorStyle: "bar",
        cursorInactiveStyle: "outline",
        scrollback: 5000,
        macOptionIsMeta: true,
        rightClickSelectsWord: true,
        allowProposedApi: false,
      });
      const fitter = new FitAddon();
      term.loadAddon(fitter);
      term.open(holder);
      termRef.current = term;
      fitRef.current = fitter;
      fit();
      if (!arrived) {
        document.fonts.load(asked).then(
          () => {
            if (termRef.current !== term) return;
            term.options.fontFamily = TERMINAL_FONT;
            fit();
          },
          // Without it the terminal stays as it is. Only the icons are missed.
          () => {}
        );
      }

      // The keys that mean something else here than in a plain terminal.
      term.attachCustomKeyEventHandler((event) => {
        if (event.type !== "keydown") return true;
        const key = event.key.toLowerCase();
        const command = event.ctrlKey || event.metaKey;
        // Ctrl+C copies when something is selected, and stops otherwise.
        if (command && key === "c" && (event.shiftKey || term.hasSelection())) {
          if (term.hasSelection()) {
            copyText(term.getSelection());
            term.clearSelection();
          }
          event.preventDefault();
          return false;
        }
        // The browser pastes. The terminal would type a ^V.
        if (command && key === "v") return false;
        return true;
      });
      const listeners = [
        term.onData(typed),
        term.onBinary((bytes) => linkRef.current?.typeBytes(bytes)),
        term.onResize(({ cols, rows }) => linkRef.current?.resize(cols, rows)),
      ];
      const watcher = new ResizeObserver(fit);
      watcher.observe(holder);
      const onFocus = () => setFocused(true);
      const onBlur = () => setFocused(false);
      term.textarea.addEventListener("focus", onFocus);
      term.textarea.addEventListener("blur", onBlur);
      const noGestures = attachGestures(holder, {
        cell: () => ({ width: holder.clientWidth / term.cols, height: holder.clientHeight / term.rows }),
        scroll: (lines) => {
          // A program that fills the screen has nothing above it to go
          // back to. It is given the arrow keys, which is how its own
          // pages are gone through.
          if (term.buffer.active.type === "alternate") send(keySequence(lines < 0 ? "up" : "down", term).repeat(Math.abs(lines)));
          else term.scrollLines(lines);
        },
        sideways: (steps) => send(keySequence(steps < 0 ? "left" : "right", term).repeat(Math.abs(steps))),
        pinch: (scale, done) => pinched(scale, done),
      });
      cleanUp = () => {
        noGestures();
        watcher.disconnect();
        listeners.forEach((listener) => listener.dispose());
        term.dispose();
      };
      connect(false);
    };
    make();
    const retry = retryRef.current;
    return () => {
      aliveRef.current = false;
      clearTimeout(retry.timer);
      // The shell is left running: this may be a phone going to another app.
      linkRef.current?.close();
      linkRef.current = null;
      termRef.current = null;
      cleanUp();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (termRef.current) termRef.current.options.theme = colorsFrom(theme);
  }, [theme]);

  useEffect(() => {
    if (!termRef.current) return;
    termRef.current.options.fontSize = fontSize;
    fit();
  }, [fontSize, keysShown, fit]);

  const resize = (size) => {
    const next = clampFont(size);
    safeSetItem(FONT_KEY, String(next));
    setFontSize(next);
  };

  // fitRoomy makes the text the largest at which the window holds 80
  // columns and 24 rows, which is what full-screen programs are made for.
  const fitRoomy = () => {
    const term = termRef.current;
    if (!term) return;
    // A character is this much wider and taller for each point of its size.
    const across = (ROOMY.cols + 0.5) / term.cols;
    const down = (ROOMY.rows + 0.5) / term.rows;
    resize(Math.floor(fontSize / Math.max(across, down)));
    term.focus();
  };

  // A pinch starts from the size the text had when it began.
  const pinchFrom = useRef(0);
  const pinched = useEvent((scale, done) => {
    if (!pinchFrom.current) pinchFrom.current = fontSize;
    resize(pinchFrom.current * scale);
    if (done) pinchFrom.current = 0;
  });

  const toggleKeys = () => {
    safeSetItem(KEYS_KEY, keysShown ? "0" : "1");
    setKeysShown(!keysShown);
  };

  const copy = async (text, what) => {
    const copied = await copyText(text.replace(/\s+$/, ""));
    if (copied) notify(`Copied ${what}`, { severity: "success" });
    else notify("The browser would not copy that. Select it and copy it by hand.", { severity: "warning" });
    termRef.current?.focus();
  };

  const screenText = () => {
    const term = termRef.current;
    const buffer = term.buffer.active;
    const lines = [];
    for (let row = buffer.viewportY; row < buffer.viewportY + term.rows; row += 1) {
      lines.push(buffer.getLine(row)?.translateToString(true) || "");
    }
    return lines.join("\n");
  };

  // A browser hands over the clipboard only on a secure page, and only when
  // asked nicely. Anywhere else there is a box to paste into first.
  const paste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) termRef.current?.paste(text);
      termRef.current?.focus();
    } catch {
      setPasting("");
    }
  };

  const close = () => {
    // Closing the window is leaving the shell for good, and locking up.
    linkRef.current?.end();
    forgetTerminalPass();
    onClose(module.key);
  };

  const pick = (action) => () => {
    setMenu(null);
    action();
  };

  const proceed = () => {
    rememberWarned();
    start(false);
  };

  const shell = ["connecting", "open", "lost", "ended"].includes(state.phase);
  const warned = state.phase === "warned";
  const locked = state.phase === "locked";
  // What stands in place of the terminal: why there is none, or the warning.
  const blocked = warned ? UNLOCKED : state.phase === "blocked" ? BLOCKED[state.reason] || BLOCKED.remote : null;
  const ending = state.phase === "ended" ? endingOf(state) : null;
  const live = open;
  const dot = live ? "success.main" : state.phase === "ended" ? "text.disabled" : "warning.main";
  const status = live ? "Connected" : state.phase === "lost" ? "Reconnecting" : state.phase === "ended" ? "Ended" : "Connecting";

  return (
    <>
      <Module
        module={module}
        online={deviceOnline}
        onClose={close}
        bodySx={{ p: 0, bgcolor: BACKGROUND, containerType: "inline-size", containerName: "terminal" }}
        headerActions={
          shell ? (
            <Box sx={{ display: "flex", alignItems: "center", gap: 0.25, minWidth: 0 }}>
              <Tooltip title={status}>
                <Box
                  role="status"
                  aria-label={status}
                  sx={{ display: "flex", alignItems: "center", gap: 0.75, minWidth: 0, mr: 0.5, fontSize: "0.75rem", color: MUTED, fontFamily: MONO }}
                >
                  <Box sx={{ flex: "0 0 auto", width: 8, height: 8, borderRadius: "50%", bgcolor: dot }} />
                  {who ? (
                    <Box component="span" sx={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", "@media (max-width: 480px)": { display: "none" } }}>
                      {who.user}@{who.host}
                    </Box>
                  ) : null}
                </Box>
              </Tooltip>
              <Tooltip title={keysShown ? "Hide the extra keys" : "Show the extra keys"}>
                <IconButton
                  size="small"
                  aria-label="Extra keys"
                  aria-pressed={keysShown}
                  onClick={toggleKeys}
                  sx={{ color: keysShown ? "primary.main" : MUTED }}
                >
                  <KeyboardRoundedIcon sx={{ fontSize: 18 }} />
                </IconButton>
              </Tooltip>
              <Tooltip title="More">
                <IconButton size="small" aria-label="Terminal menu" onClick={(event) => setMenu(event.currentTarget)} sx={{ color: MUTED }}>
                  <MoreVertRoundedIcon sx={{ fontSize: 18 }} />
                </IconButton>
              </Tooltip>
            </Box>
          ) : null
        }
      >
        {locked ? (
          <Box sx={{ flex: "1 1 auto", minHeight: 0, overflowY: "auto", display: "flex", p: 2 }}>
            <Box sx={{ m: "auto", width: "100%", maxWidth: 420 }}>
              <TerminalLock busy={Boolean(state.busy)} answer={state.answer} onUnlock={unlock} />
            </Box>
          </Box>
        ) : null}
        {blocked ? (
          <Box sx={{ flex: "1 1 auto", display: "flex", alignItems: "center", justifyContent: "center", p: 2 }}>
            <Box sx={{ maxWidth: 420 }}>
              <EmptyState icon={blocked.icon} title={blocked.title} detail={blocked.detail}>
                {blocked.action ? (
                  <Button
                    variant="contained"
                    sx={{ ...primaryPillSx, mt: 2 }}
                    onClick={() => {
                      rememberSession("deviceSettings", "tab", "security");
                      requestModuleOpen({ type: "settings" });
                    }}
                  >
                    {blocked.action}
                  </Button>
                ) : null}
                <Box>
                  <Button size="small" onClick={warned ? proceed : () => start(false)} sx={{ ...pillSx, mt: 1, color: MUTED }}>
                    {warned ? "Proceed anyway" : "Check again"}
                  </Button>
                </Box>
              </EmptyState>
            </Box>
          </Box>
        ) : null}
        <Box
          sx={{
            position: "relative",
            flex: "1 1 auto",
            minHeight: 0,
            minWidth: 0,
            display: blocked || locked ? "none" : "flex",
            flexDirection: "column",
          }}
        >
          <Box
            ref={holderRef}
            aria-label="Terminal"
            onClick={() => termRef.current?.focus()}
            sx={{
              flex: "1 1 auto",
              minHeight: 0,
              minWidth: 0,
              m: "8px 4px 6px 10px",
              overflow: "hidden",
              // A finger on it is the terminal's: see attachGestures.
              touchAction: "none",
              opacity: live ? 1 : 0.55,
              transition: "opacity 160ms ease",
              // Its own parts would otherwise scroll and zoom by themselves.
              "& .xterm, & .xterm *": { touchAction: "none" },
              "& .xterm": { height: "100%" },
              "& .xterm-viewport": { backgroundColor: "transparent !important" },
            }}
          />
          {state.phase === "lost" || state.phase === "connecting" || state.phase === "checking" ? (
            <Typography
              role="status"
              sx={{
                position: "absolute",
                top: 10,
                right: 14,
                px: 1.25,
                py: 0.5,
                borderRadius: 5,
                fontSize: "0.75rem",
                fontWeight: 600,
                color: state.phase === "lost" ? "#000" : MUTED,
                bgcolor: state.phase === "lost" ? "warning.main" : "rgba(255,255,255,0.08)",
                pointerEvents: "none",
              }}
            >
              {state.phase === "lost" ? "Connection dropped. Trying again…" : "Opening a shell…"}
            </Typography>
          ) : null}
          {ending ? (
            <Box
              sx={{
                flex: "0 0 auto",
                display: "flex",
                flexWrap: "wrap",
                alignItems: "center",
                gap: 1,
                px: 1.5,
                py: 1,
                borderTop: "1px solid rgba(255,255,255,0.08)",
                bgcolor: "rgba(255,255,255,0.04)",
              }}
            >
              <Typography sx={{ flex: "1 1 200px", minWidth: 0, fontSize: "0.8125rem", color: MUTED }}>{ending.text}</Typography>
              <Button size="small" variant="contained" onClick={() => start(state.reason !== "moved")} sx={{ ...primaryPillSx, px: 1.5 }}>
                {ending.action}
              </Button>
            </Box>
          ) : null}
          {keysShown && !ending ? <KeyBar held={held} onKey={pressKey} /> : null}
        </Box>
      </Module>

      <Menu anchorEl={menu} open={Boolean(menu)} onClose={() => setMenu(null)}>
        <MenuItem onClick={pick(() => copy(termRef.current.getSelection(), "the selection"))} disabled={!termRef.current?.hasSelection()}>
          <ListItemIcon>
            <ContentCopyRoundedIcon fontSize="small" />
          </ListItemIcon>
          Copy selection
        </MenuItem>
        <MenuItem onClick={pick(() => copy(screenText(), "what's on screen"))}>
          <ListItemIcon>
            <ScreenshotMonitorRoundedIcon fontSize="small" />
          </ListItemIcon>
          Copy what's on screen
        </MenuItem>
        <MenuItem onClick={pick(paste)} disabled={!live}>
          <ListItemIcon>
            <ContentPasteRoundedIcon fontSize="small" />
          </ListItemIcon>
          Paste
        </MenuItem>
        <Divider />
        <MenuItem onClick={() => resize(fontSize + 1)} disabled={fontSize >= FONT_SIZES.most}>
          <ListItemIcon>
            <AddRoundedIcon fontSize="small" />
          </ListItemIcon>
          Bigger text
        </MenuItem>
        <MenuItem onClick={() => resize(fontSize - 1)} disabled={fontSize <= FONT_SIZES.least}>
          <ListItemIcon>
            <RemoveRoundedIcon fontSize="small" />
          </ListItemIcon>
          Smaller text
        </MenuItem>
        <MenuItem onClick={pick(fitRoomy)}>
          <ListItemIcon>
            <FitScreenRoundedIcon fontSize="small" />
          </ListItemIcon>
          Fit {ROOMY.cols} columns
        </MenuItem>
        <MenuItem
          onClick={pick(() => {
            termRef.current.clear();
            termRef.current.focus();
          })}
        >
          <ListItemIcon>
            <ClearAllRoundedIcon fontSize="small" />
          </ListItemIcon>
          Clear what was printed
        </MenuItem>
        <Divider />
        <MenuItem
          onClick={pick(() => {
            linkRef.current?.end();
            linkRef.current?.close();
            linkRef.current = null;
            start(true);
          })}
        >
          <ListItemIcon>
            <RestartAltRoundedIcon fontSize="small" />
          </ListItemIcon>
          Start a new shell
        </MenuItem>
        <MenuItem onClick={pick(() => linkRef.current?.end())} disabled={!live}>
          <ListItemIcon>
            <PowerSettingsNewRoundedIcon fontSize="small" />
          </ListItemIcon>
          End this shell
        </MenuItem>
        <Divider />
        <MenuItem onClick={pick(() => setHelping(true))}>
          <ListItemIcon>
            <HelpOutlineRoundedIcon fontSize="small" />
          </ListItemIcon>
          Keys and gestures
        </MenuItem>
      </Menu>

      {pasting !== null ? (
        <Prompt
          icon={ContentPasteRoundedIcon}
          title="Paste into the terminal"
          detail="Your browser keeps its clipboard to itself here, so paste into this box first."
          onClose={() => setPasting(null)}
          go="Paste"
          ready={Boolean(pasting)}
          onGo={() => {
            termRef.current?.paste(pasting);
            setPasting(null);
            termRef.current?.focus();
          }}
        >
          <TextField
            autoFocus
            fullWidth
            multiline
            minRows={3}
            maxRows={10}
            value={pasting}
            onChange={(event) => setPasting(event.target.value)}
            placeholder="Paste here"
            inputProps={{ "aria-label": "Text to paste", autoCapitalize: "off", autoCorrect: "off", spellCheck: false, style: { fontFamily: MONO, fontSize: "0.875rem" } }}
          />
        </Prompt>
      ) : null}

      <Prompt
        open={helping}
        icon={KeyboardRoundedIcon}
        title="Keys and gestures"
        width={460}
        onClose={() => setHelping(false)}
        cancel="Got it"
      >
        {HELP.map(([keys, what]) => (
          <Box key={keys} sx={{ display: "flex", gap: 1.5, py: 0.75, alignItems: "baseline" }}>
            <Typography sx={{ ...labelSx, flex: "0 0 132px", color: "primary.main" }}>{keys}</Typography>
            <Typography variant="body2">{what}</Typography>
          </Box>
        ))}
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
          The shell keeps running while this window is out of sight, and for a quarter of an hour after the page is closed. Closing the window
          ends it.
        </Typography>
      </Prompt>
    </>
  );
}
