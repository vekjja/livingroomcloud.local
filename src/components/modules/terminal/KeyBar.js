import React, { useEffect, useRef } from "react";
import { Box } from "@mui/material";
import { alpha } from "@mui/material/styles";
import KeyboardArrowDownRoundedIcon from "@mui/icons-material/KeyboardArrowDownRounded";
import KeyboardArrowLeftRoundedIcon from "@mui/icons-material/KeyboardArrowLeftRounded";
import KeyboardArrowRightRoundedIcon from "@mui/icons-material/KeyboardArrowRightRounded";
import KeyboardArrowUpRoundedIcon from "@mui/icons-material/KeyboardArrowUpRounded";
import { MONO } from "../../../theme/colors";

// The keys a phone's keyboard does not have, in the order they are reached
// for. `key` is a named key, `text` is typed as it is, and `mod` is held for
// the next key. Ctrl+C has a key of its own: it is the one that gets a
// person out of trouble.
const KEYS = [
  { label: "esc", key: "esc", name: "Escape" },
  { label: "tab", key: "tab", name: "Tab" },
  { label: "ctrl", mod: "ctrl", name: "Control, for the next key" },
  { label: "^C", text: "\x03", name: "Control C: stop what is running", accent: true },
  { icon: KeyboardArrowUpRoundedIcon, key: "up", name: "Up", repeats: true },
  { icon: KeyboardArrowDownRoundedIcon, key: "down", name: "Down", repeats: true },
  { icon: KeyboardArrowLeftRoundedIcon, key: "left", name: "Left", repeats: true },
  { icon: KeyboardArrowRightRoundedIcon, key: "right", name: "Right", repeats: true },
  { label: "alt", mod: "alt", name: "Alt, for the next key" },
  { label: "|", text: "|", name: "Pipe" },
  { label: "/", text: "/", name: "Slash" },
  { label: "~", text: "~", name: "Tilde" },
  { label: "-", text: "-", name: "Dash" },
  { label: "home", key: "home", name: "Home" },
  { label: "end", key: "end", name: "End" },
  { label: "pgup", key: "pageUp", name: "Page up", repeats: true },
  { label: "pgdn", key: "pageDown", name: "Page down", repeats: true },
  { label: "^D", text: "\x04", name: "Control D: end of input" },
  { label: "^Z", text: "\x1a", name: "Control Z: put what is running aside" },
  { label: "^L", text: "\x0c", name: "Control L: clear the screen" },
  { label: "^R", text: "\x12", name: "Control R: search what was typed before" },
];

// A key that is held starts again after a moment, and then keeps going.
const REPEAT_AFTER_MS = 380;
const REPEAT_EVERY_MS = 70;

/**
 * The row of extra keys under a terminal.
 * @param {Object} props
 * @param {{ctrl: boolean, alt: boolean}} props.held - The modifiers waiting for the next key.
 * @param {(key: Object) => void} props.onKey - A key was pressed: one of KEYS.
 */
export default function KeyBar({ held, onKey }) {
  const timer = useRef(0);
  const stop = () => {
    clearTimeout(timer.current);
    clearInterval(timer.current);
  };
  useEffect(() => stop, []);

  const press = (key) => (event) => {
    // The keyboard stays up, and the terminal keeps the typing.
    event.preventDefault();
    stop();
    onKey(key);
    if (!key.repeats) return;
    timer.current = setTimeout(() => {
      timer.current = setInterval(() => onKey(key), REPEAT_EVERY_MS);
    }, REPEAT_AFTER_MS);
  };

  return (
    <Box
      role="toolbar"
      aria-label="Extra keys"
      onPointerUp={stop}
      onPointerCancel={stop}
      onPointerLeave={stop}
      // A long press must not select the keys or open the phone's menu.
      onContextMenu={(event) => event.preventDefault()}
      sx={(theme) => ({
        flex: "0 0 auto",
        display: "flex",
        gap: "6px",
        px: 1,
        py: "6px",
        overflowX: "auto",
        scrollbarWidth: "none",
        "&::-webkit-scrollbar": { display: "none" },
        borderTop: "1px solid rgba(255,255,255,0.08)",
        bgcolor: "rgba(255,255,255,0.03)",
        userSelect: "none",
        WebkitUserSelect: "none",
        WebkitTouchCallout: "none",
        "& button": {
          flex: "0 0 auto",
          minWidth: 40,
          height: 34,
          px: "10px",
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          border: "1px solid rgba(255,255,255,0.1)",
          borderRadius: "8px",
          background: "rgba(255,255,255,0.06)",
          color: "rgba(255,255,255,0.88)",
          fontFamily: MONO,
          fontSize: "0.8125rem",
          fontWeight: 600,
          lineHeight: 1,
          cursor: "pointer",
          touchAction: "manipulation",
          transition: "background-color 80ms ease, border-color 80ms ease",
          "&:active": { background: "rgba(255,255,255,0.18)" },
          "&:focus-visible": { outline: `2px solid ${theme.palette.primary.main}`, outlineOffset: 1 },
          "& svg": { fontSize: 20 },
        },
        "& button.accent": { color: theme.palette.primary.main, borderColor: alpha(theme.palette.primary.main, 0.45) },
        "& button[aria-pressed='true']": {
          background: theme.palette.primary.main,
          borderColor: theme.palette.primary.main,
          color: "#000",
        },
      })}
    >
      {KEYS.map((key) => {
        const Icon = key.icon;
        return (
          <button
            key={key.name}
            type="button"
            tabIndex={-1}
            className={key.accent ? "accent" : undefined}
            aria-label={key.name}
            title={key.name}
            aria-pressed={key.mod ? held[key.mod] : undefined}
            onPointerDown={press(key)}
          >
            {Icon ? <Icon /> : key.label}
          </button>
        );
      })}
    </Box>
  );
}
