// What plays, as one row over a phone's tabs: its picture and name, and the
// buttons there is room for. It is there while the player is not the app in
// view, so that it can be paused or skipped from anywhere. A press on the
// name opens the player. The picture is the cover of a song, which opens its
// album, or the video itself, small, which opens the player too.

import React, { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { Box, Typography } from "@mui/material";
import { MUTED } from "../../theme/colors";
import { barSx, playerSlot } from "./playerSlot";

/**
 * PlayerDock makes the row part of a phone's bar, over the tabs. It
 * takes its room from the page, so nothing on the page is under it, and
 * dialogs and menus open over it as they do over the tabs.
 */
export function PlayerDock({ label, children }) {
  const slot = playerSlot.use();
  const sectionRef = useRef(null);
  useEffect(() => {
    const root = document.documentElement;
    const node = sectionRef.current;
    if (!node) return undefined;
    const measure = () => root.style.setProperty("--app-player-height", `${Math.ceil(node.getBoundingClientRect().height)}px`);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => {
      observer.disconnect();
      root.style.removeProperty("--app-player-height");
    };
  }, [slot]);
  if (!slot) return null;
  return createPortal(
    <Box
      component="section"
      aria-label={label}
      ref={sectionRef}
      sx={{
        // "More" opens between the tabs and the player. The player rides up
        // on it, and is then the top of it, with its round corners.
        transform: "translateY(calc(var(--app-tabbar-height, 0px) - var(--app-more-height, var(--app-tabbar-height, 0px))))",
        borderRadius: "min(18px, var(--app-more-height, 0px)) min(18px, var(--app-more-height, 0px)) 0 0",
        overflow: "hidden",
        transition: "transform 225ms cubic-bezier(0, 0, 0.2, 1), border-radius 225ms ease",
        containerType: "inline-size",
        "@keyframes dock-up": { from: { transform: "translateY(100%)" }, to: { transform: "translateY(0)" } },
        "& > *": { animation: "dock-up 200ms cubic-bezier(0.2, 0.8, 0.2, 1)" },
        "@media (prefers-reduced-motion: reduce)": { transition: "none", "& > *": { animation: "none" } },
      }}
    >
      {children}
    </Box>,
    slot
  );
}

// The picture and the name are each a button, with nothing of a button's look.
const pressSx = {
  border: 0,
  background: "none",
  color: "inherit",
  font: "inherit",
  textAlign: "left",
  cursor: "pointer",
  WebkitTapHighlightColor: "transparent",
  "&:active": { opacity: 0.7 },
  "&:focus-visible": { outline: "2px solid", outlineColor: "primary.main", outlineOffset: -3 },
};

/** PlayedLine is how far it is, as a line along the top edge. `share` is from 0 to 1. */
export function PlayedLine({ share }) {
  return (
    <Box sx={{ position: "absolute", top: 0, left: 0, right: 0, height: 3, bgcolor: "rgba(255,255,255,0.12)" }}>
      <Box style={{ width: `${Math.max(0, Math.min(1, share || 0)) * 100}%` }} sx={{ height: "100%", bgcolor: "primary.main" }} />
    </Box>
  );
}

/**
 * MiniPlayer is the row, edge to edge, in the colors of the bar it is part of.
 * @param {Object} props
 * @param {React.ReactNode} props.line - A PlayedLine.
 * @param {React.ReactNode} props.art
 * @param {string} [props.artLabel] - What pressing the picture does, when that is not what the name does.
 * @param {() => void} [props.onArt] - Does it.
 * @param {string} props.title
 * @param {React.ReactNode} [props.subtitle]
 * @param {string} props.openLabel
 * @param {() => void} props.onOpen - Opens the player.
 * @param {React.ReactNode} props.children - The buttons.
 */
export default function MiniPlayer({ line, art, artLabel, onArt, title, subtitle, openLabel, onOpen, children }) {
  return (
    <Box sx={{ ...barSx, position: "relative" }}>
      {line}
      <Box sx={{ display: "flex", alignItems: "center", pr: 0.75 }}>
        <Box component="button" type="button" aria-label={onArt ? artLabel : openLabel} onClick={onArt || onOpen} sx={{ ...pressSx, flex: "0 0 auto", display: "flex", p: "9px 0 9px 10px" }}>
          {art}
        </Box>
        <Box component="button" type="button" aria-label={openLabel} onClick={onOpen} sx={{ ...pressSx, flex: "1 1 auto", minWidth: 0, alignSelf: "stretch", display: "flex", flexDirection: "column", justifyContent: "center", p: "9px 4px 9px 10px" }}>
          <Typography noWrap sx={{ fontSize: "0.875rem", fontWeight: 600, lineHeight: 1.3 }}>
            {title}
          </Typography>
          {subtitle ? (
            <Typography noWrap component="div" sx={{ fontSize: "0.75rem", color: MUTED }}>
              {subtitle}
            </Typography>
          ) : null}
        </Box>
        <Box sx={{ display: "flex", alignItems: "center", flex: "0 0 auto" }}>{children}</Box>
      </Box>
    </Box>
  );
}
