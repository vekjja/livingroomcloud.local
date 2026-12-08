// A player in one row: the picture and the name of what plays, and the
// buttons there is room for. It is what is docked at the bottom of the page
// while nothing else on it shows what plays.

import React, { useEffect, useRef } from "react";
import { Box, Typography } from "@mui/material";
import { MUTED } from "../../theme/colors";

const plainButton = { p: 0, border: 0, background: "none", color: "inherit", font: "inherit", textAlign: "left", cursor: "pointer" };

/**
 * PlayerDock holds a player to the bottom of the page. The dashboard and the
 * windows leave room there, so that what is under it can be scrolled clear.
 * @param {Object} props
 * @param {string} props.label
 * @param {boolean} props.phone - Edge to edge, on the tabs.
 */
export function PlayerDock({ label, phone, children }) {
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
        // On a phone the tabs are along the bottom, and this sits on them.
        bottom: "var(--app-tabbar-height, 0px)",
        // Above the windows and a dialog (1300), below a message (1400).
        zIndex: 1350,
        boxSizing: "border-box",
        // Only the player itself takes clicks. Around it, what is under it does.
        pointerEvents: "none",
        px: phone ? 0 : 2,
        pb: phone ? 0 : "calc(12px + env(safe-area-inset-bottom, 0px))",
        containerType: "inline-size",
      }}
    >
      {children}
    </Box>
  );
}

const looks = {
  // Edge to edge along the bottom of a phone.
  phone: {
    borderRadius: "16px 16px 0 0",
    bgcolor: "rgba(28, 30, 32, 0.98)",
    borderTop: "1px solid rgba(255,255,255,0.1)",
    boxShadow: "0 -6px 30px rgba(0,0,0,0.5)",
  },
  docked: {
    maxWidth: 720,
    mx: "auto",
    borderRadius: 3,
    bgcolor: "rgba(28, 30, 32, 0.97)",
    border: "1px solid rgba(255,255,255,0.1)",
    boxShadow: "0 8px 40px rgba(0,0,0,0.6)",
  },
  // Inside a window, in place of the player's own.
  embedded: { borderRadius: 2, bgcolor: "rgba(255,255,255,0.05)", border: "1px solid rgba(255,255,255,0.06)" },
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
 * MiniPlayer is the row.
 * @param {Object} props
 * @param {"phone"|"docked"|"embedded"} props.look
 * @param {React.ReactNode} [props.line] - A PlayedLine.
 * @param {React.ReactNode} props.art
 * @param {string} props.title
 * @param {React.ReactNode} [props.subtitle]
 * @param {string} [props.openLabel]
 * @param {() => void} [props.onOpen] - The picture and the name were pressed.
 * @param {React.ReactNode} [props.above] - More controls, over the row.
 * @param {React.ReactNode} props.children - The buttons.
 */
export default function MiniPlayer({ look, line, art, title, subtitle, openLabel, onOpen, above, children }) {
  const Name = onOpen ? "button" : "div";
  return (
    <Box sx={{ position: "relative", overflow: "hidden", pointerEvents: "auto", ...looks[look] }}>
      {line}
      {above}
      <Box sx={{ display: "flex", alignItems: "center", gap: 1, p: "8px 6px 8px 10px" }}>
        <Box
          component={Name}
          {...(onOpen ? { type: "button", "aria-label": openLabel, onClick: onOpen } : null)}
          sx={{
            ...(onOpen ? plainButton : null),
            display: "flex",
            alignItems: "center",
            gap: 1.25,
            minWidth: 0,
            flex: "1 1 auto",
            borderRadius: 1,
            "&:focus-visible": { outline: "2px solid", outlineColor: "primary.main", outlineOffset: 2 },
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
