// The controls every player has: the video player, the music player, and the
// remote of the TV. They draw and report what was pressed, and the player
// decides what that means. A button is in the same place, looks the same and
// has the same key in all of them.

import React, { createContext, useContext, useRef, useState } from "react";
import { Box, IconButton, Popover, Slider, Tooltip } from "@mui/material";
import Forward10RoundedIcon from "@mui/icons-material/Forward10Rounded";
import PauseRoundedIcon from "@mui/icons-material/PauseRounded";
import PlayArrowRoundedIcon from "@mui/icons-material/PlayArrowRounded";
import Replay10RoundedIcon from "@mui/icons-material/Replay10Rounded";
import ReplayRoundedIcon from "@mui/icons-material/ReplayRounded";
import SkipNextRoundedIcon from "@mui/icons-material/SkipNextRounded";
import SkipPreviousRoundedIcon from "@mui/icons-material/SkipPreviousRounded";
import TvOffRoundedIcon from "@mui/icons-material/TvOffRounded";
import TvRoundedIcon from "@mui/icons-material/TvRounded";
import VolumeDownRoundedIcon from "@mui/icons-material/VolumeDownRounded";
import VolumeOffRoundedIcon from "@mui/icons-material/VolumeOffRounded";
import VolumeUpRoundedIcon from "@mui/icons-material/VolumeUpRounded";
import { canSetVolume } from "../../utils/sound";

// In fullscreen only the stage is on screen, so tooltips and menus have to
// be attached inside it. This carries that element, or null outside fullscreen.
export const PlayerPortal = createContext(null);

function formatClock(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const whole = Math.floor(seconds);
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = whole % 60;
  const ss = String(s).padStart(2, "0");
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${ss}`;
  return `${m}:${ss}`;
}

/**
 * PlayerButton is every button of a player but Play.
 * @param {Object} props
 * @param {string} props.label
 * @param {string} [props.hint] - The key that does the same, shown after the label.
 * @param {boolean} [props.active] - What it stands for is on.
 * @param {string} [props.color] - The color of one that is on.
 * @param {number} [props.size]
 * The rest goes to the button.
 */
export function PlayerButton({ label, hint, active, color = "primary.main", size = 36, className, children, sx, ...button }) {
  const container = useContext(PlayerPortal);
  return (
    <Tooltip title={hint ? `${label} (${hint})` : label} placement="top" disableTouchListener slotProps={{ popper: { container } }}>
      <Box component="span" className={className} sx={{ display: "inline-flex", flex: "0 0 auto" }}>
        <IconButton
          aria-label={label}
          {...button}
          sx={{
            width: size,
            height: size,
            p: 0,
            color: active ? color : "rgba(255, 255, 255, 0.88)",
            "&:hover": { bgcolor: "rgba(255, 255, 255, 0.12)" },
            "&.Mui-disabled": { color: "rgba(255, 255, 255, 0.28)" },
            "&:focus-visible": { outline: "2px solid", outlineColor: "primary.main" },
            "& svg": { fontSize: Math.round(size * 0.62) },
            ...sx,
          }}
        >
          {children}
        </IconButton>
      </Box>
    </Tooltip>
  );
}

/** PlayButton is the round one in the middle. `again` is for what has come to its end. */
export function PlayButton({ playing, again, size = 42, hint, className, ...button }) {
  const container = useContext(PlayerPortal);
  const label = playing ? "Pause" : again ? "Play again" : "Play";
  return (
    <Tooltip title={hint ? `${label} (${hint})` : label} placement="top" disableTouchListener slotProps={{ popper: { container } }}>
      <Box component="span" className={className} sx={{ display: "inline-flex", flex: "0 0 auto", mx: 0.5 }}>
        <IconButton
          aria-label={label}
          {...button}
          sx={{
            width: size,
            height: size,
            p: 0,
            bgcolor: "primary.main",
            color: "#000",
            transition: "transform 120ms ease, background-color 160ms ease",
            "&:hover": { bgcolor: "primary.light", transform: "scale(1.06)" },
            "&:active": { transform: "scale(0.96)" },
            "&.Mui-disabled": { bgcolor: "rgba(255, 255, 255, 0.12)", color: "rgba(255, 255, 255, 0.3)" },
            "&:focus-visible": { outline: "2px solid #fff", outlineOffset: 2 },
            "& svg": { fontSize: Math.round(size * 0.64) },
          }}
        >
          {playing ? <PauseRoundedIcon /> : again ? <ReplayRoundedIcon /> : <PlayArrowRoundedIcon />}
        </IconButton>
      </Box>
    </Tooltip>
  );
}

/**
 * tvSwitch is what the button that puts something on the TV says and does.
 * The same button brings it back, so it is one button in one place, in the
 * music's player and in the video's. It is null on a device with no TV.
 * @param {Object} props
 * @param {"absent"|"unplugged"|"ready"} props.tv - Whether the device has a TV, and one is plugged in.
 * @param {boolean} props.on - It is on the TV now.
 * @param {string} props.back - What bringing it back is called, such as "Watch here instead".
 * @param {boolean} [props.disabled]
 * @param {() => void} props.onSend
 * @param {() => void} props.onBack
 * @returns {{label: string, icon: Object, active: boolean, disabled: boolean, onClick: () => void}|null}
 */
export function tvSwitch({ tv, on, back, disabled, onSend, onBack }) {
  if (on) return { label: back, icon: TvOffRoundedIcon, active: true, disabled: Boolean(disabled), onClick: onBack };
  if (tv === "absent") return null;
  return { label: tv === "ready" ? "Play on the TV" : "No TV plugged in", icon: TvRoundedIcon, active: false, disabled: tv !== "ready" || Boolean(disabled), onClick: onSend };
}

/** TvSwitch is that button. It takes what tvSwitch takes. */
export function TvSwitch(props) {
  const button = tvSwitch(props);
  if (!button) return null;
  const { label, icon: Icon, active, disabled, onClick } = button;
  return (
    <PlayerButton className="pc-tv" label={label} active={active} aria-pressed={active} disabled={disabled} onClick={onClick}>
      <Icon />
    </PlayerButton>
  );
}

/**
 * Transport is the row of buttons that move: the one before, ten seconds
 * back, play, ten seconds on, the next one. A film is skipped through, so it
 * has the ten seconds. Music has shuffle and repeat at the ends instead.
 * @param {Object} props
 * @param {boolean} props.playing
 * @param {boolean} [props.again] - It has come to its end.
 * @param {() => void} props.onToggle
 * @param {boolean} [props.disabled] - Play cannot be pressed.
 * @param {(() => void)|null} [props.onPrevious] - null is a button that cannot be pressed, and no value is no button. The same goes for the others.
 * @param {(() => void)|null} [props.onNext]
 * @param {string} [props.nextLabel]
 * @param {(() => void)|null} [props.onBack]
 * @param {(() => void)|null} [props.onForward]
 * @param {React.ReactNode} [props.before] - At the left end.
 * @param {React.ReactNode} [props.after] - At the right end.
 * @param {boolean} [props.large] - On a phone: for a thumb, across the width.
 */
export function Transport({ playing, again, onToggle, disabled, onPrevious, onNext, nextLabel = "Next", onBack, onForward, before, after, large }) {
  const side = large ? 48 : 38;
  const button = (onClick, props, Icon) =>
    onClick === undefined ? null : (
      <PlayerButton size={side} onClick={onClick || undefined} disabled={!onClick} {...props}>
        <Icon />
      </PlayerButton>
    );
  return (
    <Box
      className="pc-transport"
      sx={{
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        gap: 0.25,
        ...(large ? { justifyContent: "space-between", width: "100%", maxWidth: 420, mx: "auto" } : null),
      }}
    >
      {before}
      {button(onPrevious, { className: "pc-prev", label: "Previous", hint: "P" }, SkipPreviousRoundedIcon)}
      {button(onBack, { className: "pc-skip", label: "Back 10 seconds", hint: "←" }, Replay10RoundedIcon)}
      <PlayButton playing={playing} again={again} onClick={onToggle} disabled={disabled} hint="Space" size={large ? 64 : 42} />
      {button(onForward, { className: "pc-skip", label: "Forward 10 seconds", hint: "→" }, Forward10RoundedIcon)}
      {button(onNext, { className: "pc-next", label: nextLabel, hint: "N" }, SkipNextRoundedIcon)}
      {after}
    </Box>
  );
}

const timeSx = { flex: "0 0 auto", fontSize: "0.75rem", fontWeight: 500, color: "rgba(255, 255, 255, 0.75)", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" };

/**
 * Timeline is the progress bar with how far it is on the left and how long it
 * is on the right. On a phone they are under the bar, which is then as wide
 * as it can be. The rest goes to the Scrubber.
 */
export function Timeline({ under, ...scrubber }) {
  const { value, duration } = scrubber;
  const bar = <Scrubber {...scrubber} />;
  const times = [
    <Box key="now" component="span" className="pc-time" sx={timeSx}>
      {formatClock(value)}
    </Box>,
    <Box key="all" component="span" className="pc-time pc-total" sx={{ ...timeSx, color: "rgba(255, 255, 255, 0.55)" }}>
      {formatClock(duration)}
    </Box>,
  ];
  if (under) {
    return (
      <Box>
        {bar}
        <Box sx={{ display: "flex", justifyContent: "space-between", mt: -0.25 }}>{times}</Box>
      </Box>
    );
  }
  return (
    <Box sx={{ display: "flex", alignItems: "center", gap: 1.25, minWidth: 0 }}>
      {times[0]}
      <Box sx={{ flex: "1 1 auto", minWidth: 0 }}>{bar}</Box>
      {times[1]}
    </Box>
  );
}

// What fills the rail. Where it ends moves several times a second, so that is
// a style of its own and not a new class each time.
const fillSx = { position: "absolute", top: 0, bottom: 0, left: 0 };

// Scrubber is the progress bar. onScrub runs while the bar is dragged and
// onCommit when the drag ends or a key moves it. Hovering shows the time
// under the pointer.
function Scrubber({ value, duration, buffered, disabled, onScrub, onCommit, onActive }) {
  const railRef = useRef(null);
  const dragRef = useRef(false);
  const lastRef = useRef(0);
  const [dragging, setDragging] = useState(false);
  const [hover, setHover] = useState(null);
  const total = duration > 0 ? duration : 0;
  const pct = (seconds) => (total ? Math.max(0, Math.min(100, (seconds / total) * 100)) : 0);

  const at = (clientX) => {
    const rect = railRef.current?.getBoundingClientRect();
    if (!rect || !rect.width) return { share: 0, time: 0, x: 0 };
    const share = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return { share, time: share * total, x: share * rect.width };
  };

  const begin = (event) => {
    if (disabled || !total) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    dragRef.current = true;
    setDragging(true);
    onActive?.(true);
    const point = at(event.clientX);
    lastRef.current = point.time;
    setHover(point);
    onScrub?.(point.time);
  };
  const move = (event) => {
    if (disabled || !total) return;
    const point = at(event.clientX);
    setHover(point);
    if (!dragRef.current) return;
    lastRef.current = point.time;
    onScrub?.(point.time);
  };
  const end = (event, cancelled) => {
    if (!dragRef.current) return;
    dragRef.current = false;
    setDragging(false);
    onActive?.(false);
    onCommit?.(cancelled ? lastRef.current : at(event.clientX).time);
    if (event.pointerType !== "mouse") setHover(null);
  };
  const key = (event) => {
    if (disabled || !total) return;
    let next = null;
    if (event.key === "ArrowLeft") next = value - 5;
    else if (event.key === "ArrowRight") next = value + 5;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = total;
    if (next == null) return;
    event.preventDefault();
    event.stopPropagation();
    onCommit?.(Math.max(0, Math.min(total, next)));
  };

  return (
    <Box
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-label="Seek"
      aria-valuemin={0}
      aria-valuemax={Math.round(total)}
      aria-valuenow={Math.round(Math.min(value, total))}
      aria-valuetext={`${formatClock(value)} of ${formatClock(total)}`}
      aria-disabled={disabled || undefined}
      data-drag={dragging ? "" : undefined}
      onPointerDown={begin}
      onPointerMove={move}
      onPointerUp={(event) => end(event, false)}
      onPointerCancel={(event) => end(event, true)}
      onPointerLeave={() => {
        if (!dragRef.current) setHover(null);
      }}
      onKeyDown={key}
      sx={{
        position: "relative",
        height: 20,
        display: "flex",
        alignItems: "center",
        cursor: disabled ? "default" : "pointer",
        touchAction: "none",
        outline: "none",
        "&:hover .sc-rail, &[data-drag] .sc-rail, &:focus-visible .sc-rail": { height: 6 },
        "&:hover .sc-thumb, &[data-drag] .sc-thumb, &:focus-visible .sc-thumb": {
          transform: "translate(-50%, -50%) scale(1)",
        },
        "&:focus-visible .sc-thumb": { boxShadow: "0 0 0 4px rgba(255,255,255,0.3)" },
      }}
    >
      <Box ref={railRef} sx={{ position: "relative", width: "100%", height: 6, display: "flex", alignItems: "center" }}>
        <Box
          className="sc-rail"
          sx={{
            position: "relative",
            width: "100%",
            height: 4,
            borderRadius: 3,
            overflow: "hidden",
            bgcolor: "rgba(255,255,255,0.25)",
            transition: "height 120ms ease",
          }}
        >
          {(buffered || []).map((range) => (
            <Box
              key={range.start}
              style={{ left: `${pct(range.start)}%`, width: `${Math.max(0, pct(range.end) - pct(range.start))}%` }}
              sx={{ ...fillSx, bgcolor: "rgba(255,255,255,0.4)" }}
            />
          ))}
          {hover && !dragging ? (
            <Box style={{ width: `${hover.share * 100}%` }} sx={{ ...fillSx, bgcolor: "rgba(255,255,255,0.25)" }} />
          ) : null}
          <Box style={{ width: `${pct(value)}%` }} sx={{ ...fillSx, bgcolor: "primary.main" }} />
        </Box>
        <Box
          className="sc-thumb"
          style={{ left: `${pct(value)}%` }}
          sx={{
            position: "absolute",
            top: "50%",
            width: 14,
            height: 14,
            borderRadius: "50%",
            bgcolor: "primary.main",
            boxShadow: "0 1px 4px rgba(0,0,0,0.6)",
            transform: "translate(-50%, -50%) scale(0)",
            transition: "transform 120ms ease",
            pointerEvents: "none",
          }}
        />
      </Box>
      {hover && total ? (
        <Box
          style={{ left: `clamp(22px, ${hover.x}px, calc(100% - 22px))` }}
          sx={{
            position: "absolute",
            bottom: 22,
            transform: "translateX(-50%)",
            px: 0.75,
            py: 0.25,
            borderRadius: 1,
            bgcolor: "rgba(0,0,0,0.85)",
            color: "#fff",
            fontSize: "0.75rem",
            fontWeight: 600,
            fontVariantNumeric: "tabular-nums",
            whiteSpace: "nowrap",
            pointerEvents: "none",
          }}
        >
          {formatClock(hover.time)}
        </Box>
      ) : null}
    </Box>
  );
}

/**
 * VolumeControl is a button that pops out a slider for the volume, with the
 * button that mutes under it. Where the volume cannot be set, as on an
 * iPhone, the button just mutes.
 * @param {Object} props
 * @param {number} props.volume - From 0 to 1.
 * @param {boolean} props.muted
 * @param {boolean} [props.disabled]
 * @param {boolean|string} [props.remote] - It is the volume of the TV, and not of this device. A name is the device of the network it is the volume of.
 * @param {(volume: number) => void} props.onVolume
 * @param {() => void} props.onToggleMute
 */
export function VolumeControl({ volume, muted, disabled, remote, onVolume, onToggleMute }) {
  const container = useContext(PlayerPortal);
  const [anchor, setAnchor] = useState(null);
  const quiet = muted || volume === 0;
  const Icon = quiet ? VolumeOffRoundedIcon : volume < 0.5 ? VolumeDownRoundedIcon : VolumeUpRoundedIcon;
  const settable = remote || canSetVolume();
  const name = typeof remote === "string" ? `Volume of ${remote}` : remote ? "TV volume" : "Volume";
  const level = Math.round((muted ? 0 : volume) * 100);
  if (!settable) {
    return (
      <PlayerButton className="pc-volume" label={quiet ? "Unmute" : "Mute"} hint="M" onClick={onToggleMute} disabled={disabled}>
        <Icon />
      </PlayerButton>
    );
  }
  return (
    <>
      <PlayerButton
        className="pc-volume"
        label={name}
        active={Boolean(anchor)}
        aria-haspopup="true"
        onClick={(event) => setAnchor(event.currentTarget)}
        disabled={disabled}
      >
        <Icon />
      </PlayerButton>
      <Popover
        open={Boolean(anchor)}
        anchorEl={anchor}
        onClose={() => setAnchor(null)}
        container={container}
        anchorOrigin={{ vertical: "top", horizontal: "center" }}
        transformOrigin={{ vertical: "bottom", horizontal: "center" }}
        slotProps={{ paper: { sx: { mb: 1, borderRadius: "14px", bgcolor: "rgba(26, 28, 30, 0.98)", backgroundImage: "none", border: "1px solid rgba(255, 255, 255, 0.14)" } } }}
      >
        <Box sx={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 1, px: 0.5, pt: 1.25, pb: 0.75 }}>
          <Box component="span" sx={{ ...timeSx, minWidth: 28, textAlign: "center" }}>
            {level}
          </Box>
          <Slider
            orientation="vertical"
            size="small"
            aria-label={name}
            min={0}
            max={1}
            step={0.01}
            value={muted ? 0 : volume}
            onChange={(_, value) => onVolume(value)}
            sx={{
              height: 120,
              color: "primary.main",
              "& .MuiSlider-rail": { opacity: 0.3 },
              "& .MuiSlider-thumb": {
                width: 14,
                height: 14,
                "&:hover, &.Mui-focusVisible, &.Mui-active": { boxShadow: "0 0 0 6px rgba(255,255,255,0.16)" },
              },
            }}
          />
          <PlayerButton label={quiet ? "Unmute" : "Mute"} hint={remote ? undefined : "M"} onClick={onToggleMute}>
            <Icon />
          </PlayerButton>
        </Box>
      </Popover>
    </>
  );
}

// What the keys do in a window that plays something. Space or K plays and
// pauses, the arrows skip and change the volume, N and P go to the next one
// and the one before, M mutes and F fills the screen.
const KEYS = {
  " ": "toggle",
  k: "toggle",
  ArrowLeft: "back",
  j: "back",
  ArrowRight: "forward",
  l: "forward",
  ArrowUp: "louder",
  ArrowDown: "quieter",
  n: "next",
  p: "previous",
  m: "mute",
  f: "fullscreen",
};

/**
 * pressKey does what a key stands for, with the one of `controls` that has
 * that name, and answers whether it did. A key pressed in a slider or a text
 * box belongs to that control, and Space on a button presses that button.
 */
export function pressKey(event, controls) {
  if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return false;
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  const press = controls[KEYS[key]];
  const taken = `input, textarea, select, [role='slider'], [role='menu']${key === " " ? ", button, a, [role='button']" : ""}`;
  if (!press || event.target.closest?.(taken)) return false;
  press();
  event.preventDefault();
  return true;
}

/**
 * ControlBar is how the controls lie over a picture: the bar on top, and under
 * it what there is to choose, the buttons that move in the middle, and the
 * sound and the screen. In a small window the ones that matter least go.
 */
export function ControlBar({ timeline, choices, transport, children }) {
  return (
    <Box
      sx={{
        display: "flex",
        flexDirection: "column",
        gap: 0.25,
        minWidth: 0,
        "@container (max-width: 760px)": { "& .pc-volume-slider": { display: "none" } },
        "@container (max-width: 600px)": { "& .pc-pip, & .pc-mode": { display: "none" } },
        "@container (max-width: 500px)": { "& .pc-skip, & .pc-speed": { display: "none" } },
        "@container (max-width: 420px)": { "& .pc-prev, & .pc-stop": { display: "none" } },
        "@container (max-width: 330px)": { "& .pc-tv, & .pc-choice": { display: "none" } },
        "@container (max-width: 250px)": { "& .pc-volume, & .pc-next, & .pc-time": { display: "none" } },
      }}
    >
      {timeline}
      <Box sx={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto minmax(0, 1fr)", alignItems: "center", minWidth: 0 }}>
        <Box sx={{ display: "flex", alignItems: "center", minWidth: 0 }}>{choices}</Box>
        {transport}
        <Box sx={{ display: "flex", alignItems: "center", justifyContent: "flex-end", minWidth: 0 }}>{children}</Box>
      </Box>
    </Box>
  );
}
