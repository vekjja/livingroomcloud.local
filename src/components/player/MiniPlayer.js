// A player in one row: the picture and the name of what plays, and the
// buttons there is room for. On a phone it is docked at the bottom of the page
// while nothing else on it shows what plays. A computer has FloatingPlayer.

import React, { useEffect, useRef } from "react";
import { Box, Typography } from "@mui/material";
import { MUTED } from "../../theme/colors";

/**
 * PlayerDock holds a player to the bottom of a phone, on the tabs. The apps
 * leave room there, so that what is under it can be scrolled clear.
 */
export function PlayerDock({ label, children }) {
  const sectionRef = useRef(null);
  useEffect(() => {
    const root = document.documentElement;
    const node = sectionRef.current;
    const measure = () => root.style.setProperty("--tv-remote-height", `${Math.ceil(node.getBoundingClientRect().height)}px`);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => {
      observer.disconnect();
      root.style.removeProperty("--tv-remote-height");
    };
  }, []);
  return (
    <Box
      component="section"
      aria-label={label}
      ref={sectionRef}
      sx={{
        position: "fixed",
        left: 0,
        right: 0,
        // The tabs are along the bottom, and this sits on them, or on
        // "More" while that is open, moving as it slides.
        bottom: "var(--app-more-height, var(--app-tabbar-height, 0px))",
        transition: "bottom 225ms cubic-bezier(0, 0, 0.2, 1)",
        // Above the windows and a dialog (1300), below a message (1400).
        zIndex: 1350,
        "@keyframes dock-up": { from: { transform: "translateY(100%)" }, to: { transform: "translateY(0)" } },
        animation: "dock-up 200ms cubic-bezier(0.2, 0.8, 0.2, 1)",
        "@media (prefers-reduced-motion: reduce)": { animation: "none" },
        containerType: "inline-size",
      }}
    >
      {children}
    </Box>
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
 * MiniPlayer is the row, edge to edge along the bottom of a phone. Pressing the
 * picture or the name opens the big player.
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
    <Box sx={{ position: "relative", overflow: "hidden", borderRadius: "16px 16px 0 0", bgcolor: "rgba(28, 30, 32, 0.98)", borderTop: "1px solid rgba(255,255,255,0.1)", boxShadow: "0 -6px 30px rgba(0,0,0,0.5)" }}>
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
