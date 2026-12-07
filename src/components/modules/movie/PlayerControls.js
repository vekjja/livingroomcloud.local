import React, { createContext, useContext, useRef, useState } from "react";
import { Box, IconButton, Slider, Tooltip, Typography } from "@mui/material";
import VolumeDownRoundedIcon from "@mui/icons-material/VolumeDownRounded";
import VolumeOffRoundedIcon from "@mui/icons-material/VolumeOffRounded";
import VolumeUpRoundedIcon from "@mui/icons-material/VolumeUpRounded";

// The pieces of the player's control bar. They draw and report what the
// user did; MoviePlayerModule decides what that means for playback.

// In fullscreen only the stage is on screen, so tooltips and menus have to
// be attached inside it. This carries that element, or null outside fullscreen.
export const PlayerPortal = createContext(null);

export function formatClock(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const whole = Math.floor(seconds);
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = whole % 60;
  const ss = String(s).padStart(2, "0");
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${ss}`;
  return `${m}:${ss}`;
}

/** "1:23 / 45:00", of which a small player shows the first half. */
export function TimeLabel({ value, duration }) {
  return (
    <Typography
      className="pc-time"
      sx={{
        flex: "0 0 auto",
        ml: 0.5,
        color: "#fff",
        fontSize: "0.8125rem",
        fontWeight: 600,
        fontVariantNumeric: "tabular-nums",
        whiteSpace: "nowrap",
        "& .pc-total": { color: "rgba(255,255,255,0.6)", fontWeight: 500 },
      }}
    >
      {formatClock(value)}
      <span className="pc-total"> / {formatClock(duration)}</span>
    </Typography>
  );
}

// `hint` is the keyboard shortcut, shown in the tooltip after the label.
export function ControlButton({ label, hint, onClick, disabled, active, className, children }) {
  const container = useContext(PlayerPortal);
  return (
    <Tooltip title={hint ? `${label} (${hint})` : label} placement="top" disableTouchListener slotProps={{ popper: { container } }}>
      <Box component="span" className={className} sx={{ display: "inline-flex", flex: "0 0 auto" }}>
        <IconButton
          aria-label={label}
          onClick={onClick}
          disabled={disabled}
          sx={{
            width: 36,
            height: 36,
            p: 0,
            color: active ? "primary.main" : "#fff",
            "&:hover": { bgcolor: "rgba(255,255,255,0.14)" },
            "&.Mui-disabled": { color: "rgba(255,255,255,0.3)" },
            "&:focus-visible": { outline: "2px solid", outlineColor: "primary.main" },
            "& svg": { fontSize: 24 },
          }}
        >
          {children}
        </IconButton>
      </Box>
    </Tooltip>
  );
}

// What fills the rail. Where it ends moves several times a second, so that is
// a style of its own and not a new class each time.
const fillSx = { position: "absolute", top: 0, bottom: 0, left: 0 };

// Scrubber is the progress bar. onScrub runs while the bar is dragged and
// onCommit when the drag ends or a key moves it. Hovering shows the time
// under the pointer.
export function Scrubber({ value, duration, buffered, disabled, onScrub, onCommit, onActive }) {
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

export function VolumeControl({ volume, muted, onVolume, onToggleMute }) {
  const quiet = muted || volume === 0;
  const Icon = quiet ? VolumeOffRoundedIcon : volume < 0.5 ? VolumeDownRoundedIcon : VolumeUpRoundedIcon;
  return (
    <Box className="pc-volume" sx={{ display: "flex", alignItems: "center", flex: "0 0 auto" }}>
      <ControlButton label={muted ? "Unmute" : "Mute"} hint="M" onClick={onToggleMute}>
        <Icon />
      </ControlButton>
      <Slider
        className="pc-volume-slider"
        size="small"
        aria-label="Volume"
        min={0}
        max={1}
        step={0.01}
        value={muted ? 0 : volume}
        onChange={(_, value) => onVolume(value)}
        sx={{
          width: 68,
          flex: "0 0 68px",
          ml: 0.75,
          mr: 1.25,
          py: 1,
          color: "#fff",
          "& .MuiSlider-rail": { opacity: 0.3 },
          "& .MuiSlider-thumb": {
            width: 12,
            height: 12,
            "&:hover, &.Mui-focusVisible, &.Mui-active": { boxShadow: "0 0 0 6px rgba(255,255,255,0.16)" },
          },
        }}
      />
    </Box>
  );
}
