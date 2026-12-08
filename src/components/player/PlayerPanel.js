import React from "react";
import { Box } from "@mui/material";

const line = {
  display: "block",
  maxWidth: "100%",
  p: 0,
  border: 0,
  background: "none",
  color: "inherit",
  font: "inherit",
  textAlign: "left",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
};

function Line({ onClick, sx, children }) {
  if (!children) return null;
  return (
    <Box component={onClick ? "button" : "div"} {...(onClick ? { type: "button", onClick } : null)} sx={{ ...line, cursor: onClick ? "pointer" : "default", ...sx }}>
      {children}
    </Box>
  );
}

/**
 * PlayerPanel is a player on a phone, under the picture of what plays: its
 * name, how far it is, the buttons within reach of a thumb, and a row of
 * smaller ones. A song, a film and the TV all have this one, so whoever knows
 * one of them knows the others.
 * @param {Object} props
 * @param {string} props.title
 * @param {() => void} [props.onTitle] - The name leads to more about it.
 * @param {string} [props.subtitle]
 * @param {() => void} [props.onSubtitle]
 * @param {React.ReactNode} [props.aside] - Beside the name.
 * @param {React.ReactNode} props.timeline
 * @param {React.ReactNode} props.transport
 * @param {React.ReactNode} props.tools - The row of smaller buttons.
 */
export default function PlayerPanel({ title, onTitle, subtitle, onSubtitle, aside, timeline, transport, tools }) {
  return (
    <Box sx={{ flex: "0 0 auto", display: "flex", flexDirection: "column", gap: 1.75, minWidth: 0 }}>
      <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
        <Box sx={{ flex: "1 1 auto", minWidth: 0 }}>
          <Line onClick={onTitle} sx={{ fontSize: "1.25rem", fontWeight: 700, lineHeight: 1.3 }}>
            {title}
          </Line>
          <Line onClick={onSubtitle} sx={{ fontSize: "0.9375rem", lineHeight: 1.4, color: "rgba(255, 255, 255, 0.75)" }}>
            {subtitle}
          </Line>
        </Box>
        {aside}
      </Box>
      {timeline}
      {transport}
      <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", minHeight: 36, minWidth: 0, "& .pc-volume-slider": { mr: 0.5 } }}>{tools}</Box>
    </Box>
  );
}
