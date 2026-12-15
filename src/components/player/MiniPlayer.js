// The song that plays, as one row over a phone's tabs: its cover and name,
// and the buttons there is room for. It is there while the player is not the
// app in view, so the music can be paused or skipped from anywhere, and a
// press on it opens the player.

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
 * Pressing the picture or the name opens the big player.
 * @param {Object} props
 * @param {React.ReactNode} props.line - A PlayedLine.
 * @param {React.ReactNode} props.art
 * @param {string} props.title
 * @param {React.ReactNode} [props.subtitle]
 * @param {string} props.openLabel
 * @param {() => void} props.onOpen
 * @param {React.ReactNode} props.children - The buttons.
 */
export default function MiniPlayer({ line, art, title, subtitle, openLabel, onOpen, children }) {
  return (
    <Box sx={{ ...barSx, position: "relative" }}>
      {line}
      <Box sx={{ display: "flex", alignItems: "center", gap: 0.5, pr: 0.75 }}>
        <Box
          component="button"
          type="button"
          aria-label={openLabel}
          onClick={onOpen}
          sx={{
            p: "9px 4px 9px 10px",
            border: 0,
            background: "none",
            color: "inherit",
            font: "inherit",
            textAlign: "left",
            cursor: "pointer",
            display: "flex",
            alignItems: "center",
            gap: 1.25,
            minWidth: 0,
            flex: "1 1 auto",
            WebkitTapHighlightColor: "transparent",
            "&:active": { opacity: 0.7 },
            "&:focus-visible": { outline: "2px solid", outlineColor: "primary.main", outlineOffset: -3 },
          }}
        >
          {art}
          <Box sx={{ minWidth: 0 }}>
            <Typography noWrap sx={{ fontSize: "0.875rem", fontWeight: 600, lineHeight: 1.3 }}>
              {title}
            </Typography>
            {subtitle ? (
              <Typography noWrap component="div" sx={{ fontSize: "0.75rem", color: MUTED }}>
                {subtitle}
              </Typography>
            ) : null}
          </Box>
        </Box>
        <Box sx={{ display: "flex", alignItems: "center", flex: "0 0 auto" }}>{children}</Box>
      </Box>
    </Box>
  );
}
