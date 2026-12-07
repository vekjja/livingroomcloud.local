import React, { useContext } from "react";
import { Box, IconButton, Tooltip, Typography } from "@mui/material";
import CloseRoundedIcon from "@mui/icons-material/CloseRounded";
import CropSquareRoundedIcon from "@mui/icons-material/CropSquareRounded";
import FilterNoneRoundedIcon from "@mui/icons-material/FilterNoneRounded";
import RemoveRoundedIcon from "@mui/icons-material/RemoveRounded";
import { appFor } from "../apps";
import { GAP } from "./windowLayout";
import { TITLE_BAR_CONTROLS, WindowContext } from "./windowContext";

// A window button: a 28px target around a small icon, like the buttons at
// the corner of a window on a computer.
function WindowButton({ label, icon: Icon, iconSize = 16, hover = "rgba(255, 255, 255, 0.1)", onClick }) {
  return (
    <Tooltip title={label} slotProps={{ popper: { disablePortal: true } }}>
      <IconButton
        aria-label={label}
        onClick={onClick}
        sx={{
          p: 0,
          width: 28,
          height: 28,
          borderRadius: "8px",
          color: "rgba(255, 255, 255, 0.72)",
          "&:hover": { backgroundColor: hover, color: "#fff" },
        }}
      >
        <Icon sx={{ fontSize: iconSize }} />
      </IconButton>
    </Tooltip>
  );
}

const TITLE_BAR_SX = {
  flex: "0 0 auto",
  display: "flex",
  alignItems: "center",
  gap: 0.75,
  minWidth: 0,
  minHeight: 40,
  boxSizing: "border-box",
  pl: 1.5,
  pr: 0.75,
  borderBottom: "1px solid rgba(255, 255, 255, 0.07)",
  backgroundColor: "rgba(255, 255, 255, 0.035)",
  userSelect: "none",
};

// The strips along the edges that resize the window.
const EDGE = 6;
const CORNER = 14;
const HANDLES = [
  ["n", { top: 0, left: CORNER, right: CORNER, height: EDGE, cursor: "ns-resize" }],
  ["s", { bottom: 0, left: CORNER, right: CORNER, height: EDGE, cursor: "ns-resize" }],
  ["w", { left: 0, top: CORNER, bottom: CORNER, width: EDGE, cursor: "ew-resize" }],
  ["e", { right: 0, top: CORNER, bottom: CORNER, width: EDGE, cursor: "ew-resize" }],
  ["nw", { top: 0, left: 0, width: CORNER, height: CORNER, cursor: "nwse-resize" }],
  ["ne", { top: 0, right: 0, width: CORNER, height: CORNER, cursor: "nesw-resize" }],
  ["sw", { bottom: 0, left: 0, width: CORNER, height: CORNER, cursor: "nesw-resize" }],
  ["se", { bottom: 0, right: 0, width: CORNER, height: CORNER, cursor: "nwse-resize" }],
];

// The window in front wears the accent color. One that cannot reach the
// device, or that is playing, downloading or converting, says that instead.
function borderColor({ online, playback, front }) {
  if (online === false) return "error.main";
  if (playback === "paused") return "activity.paused";
  if (playback === "playing") return "activity.main";
  return front ? "primary.main" : "rgba(255, 255, 255, 0.14)";
}

/**
 * The window around an app. The desktop decides where it is and how big.
 * @param {Object} props
 * @param {Object} props.module - The window: its key, type, and whether it is maximized.
 * @param {boolean} [props.online] - False when the device is away. The app is then dimmed.
 * @param {"playing"|"paused"} [props.playback] - Colors the border.
 * @param {React.ReactNode} [props.headerActions] - Shown in the title bar, beside the buttons.
 * @param {() => void} [props.onClose] - In place of just closing it.
 * @param {Object} [props.bodySx] - For an app that lays out its own edges.
 */
export default function Module({ module, online, playback, headerActions, onClose, bodySx, children }) {
  const desk = useContext(WindowContext);
  const { key, maximized } = module;
  const front = desk.frontKey === key;
  const loose = !maximized && !desk.phone;
  const app = appFor(module.type, module.info);
  const Icon = app.icon;

  return (
    <Box
      className="module-card"
      sx={{
        position: "relative",
        // A window with no height of its own is as tall as what it shows,
        // until that is taller than the desktop.
        flex: "1 1 auto",
        minHeight: 0,
        m: loose ? `${GAP}px` : 0,
        boxSizing: "border-box",
        display: "flex",
        flexDirection: "column",
        overflow: "hidden",
        border: "1px solid",
        borderWidth: loose ? 1 : desk.phone ? 0 : "1px 0 0",
        borderColor: borderColor({ online, playback, front }),
        borderRadius: loose ? "12px" : 0,
        color: "text.primary",
        backgroundColor: "background.paper",
        backgroundImage: "linear-gradient(rgba(255, 255, 255, 0.05), rgba(255, 255, 255, 0.05))",
        boxShadow: !loose ? "none" : front ? "0 18px 50px rgba(0, 0, 0, 0.6)" : "0 8px 24px rgba(0, 0, 0, 0.4)",
        transition: "box-shadow 160ms ease, border-color 160ms ease",
      }}
    >
      {/* Only the app dims while the device is away, so the window can still
          be moved, minimized and closed. */}
      <Box
        className="window-titlebar"
        onDoubleClick={(event) => {
          if (desk.phone || event.target.closest(TITLE_BAR_CONTROLS)) return;
          event.preventDefault();
          desk.toggleMaximized(key);
        }}
        sx={{ ...TITLE_BAR_SX, cursor: loose ? "grab" : "default", "&:active": { cursor: loose ? "grabbing" : "default" } }}
      >
        <Icon color="primary" sx={{ fontSize: 18 }} />
        <Typography component="div" noWrap sx={{ minWidth: 0, fontSize: "0.9375rem", fontWeight: 600, lineHeight: 1.4 }}>
          {app.title}
        </Typography>
        <Box sx={{ ml: "auto", display: "flex", alignItems: "center", gap: 1, minWidth: 0 }}>
          {headerActions}
          {desk.phone ? null : (
            <Box className="window-buttons" sx={{ display: "flex", alignItems: "center", gap: "2px", flex: "0 0 auto" }}>
              <WindowButton label="Minimize" icon={RemoveRoundedIcon} onClick={() => desk.minimize(key)} />
              <WindowButton
                label={maximized ? "Restore" : "Maximize"}
                icon={maximized ? FilterNoneRoundedIcon : CropSquareRoundedIcon}
                iconSize={maximized ? 13 : 15}
                onClick={() => desk.toggleMaximized(key)}
              />
              <WindowButton label="Close" icon={CloseRoundedIcon} hover="error.main" onClick={onClose || (() => desk.close(key))} />
            </Box>
          )}
        </Box>
      </Box>
      <Box
        sx={{
          flex: "1 1 auto",
          minHeight: 0,
          minWidth: 0,
          boxSizing: "border-box",
          display: "flex",
          flexDirection: "column",
          p: 1.5,
          overflow: "hidden",
          transition: "filter 180ms ease, opacity 180ms ease",
          ...(online === false ? { filter: "blur(1.5px)", opacity: 0.7, pointerEvents: "none" } : null),
          ...bodySx,
        }}
      >
        {children}
      </Box>
      {loose
        ? HANDLES.map(([edge, style]) => (
            <div
              key={edge}
              onPointerDown={(event) => desk.startResize(key, edge, event)}
              style={{ position: "absolute", zIndex: edge.length === 1 ? 6 : 7, touchAction: "none", ...style }}
            />
          ))
        : null}
    </Box>
  );
}
