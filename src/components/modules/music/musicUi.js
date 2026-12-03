import React from "react";
import { Box } from "@mui/material";
import { libraryLabel } from "../../../utils/libraryFiles";

// Drawing helpers for the music player: a readable title and artist from a
// file name, a colored tile to stand in for cover art, and the moving bars
// that mark the song that is playing.

const DOMAIN = /\b[\w-]+\.(com|net|org|info|biz|co|me|ru|to|cc)\b/i;

function tidy(text) {
  const clean = String(text || "").replace(/_+/g, " ").replace(/\s+/g, " ").trim();
  // A name typed all in lower case reads better with capitals.
  if (clean && clean === clean.toLowerCase()) {
    return clean.replace(/(^|[\s(])([a-z])/g, (match, lead, letter) => lead + letter.toUpperCase());
  }
  return clean;
}

// parseTrack reads "Artist - Title.mp3". A file with no artist in its name
// takes the folder it sits in. Website names tacked on the end are dropped.
export function parseTrack(file, root) {
  const rel = libraryLabel(file, root) || file?.name || "";
  const parts = String(rel).split("/").filter(Boolean);
  const base = (parts.pop() || "").replace(/\.[^./]+$/, "");
  const folder = parts.length ? parts[parts.length - 1] : "";
  let segments = base.split(/\s+-\s*|\s*-\s+/).map((part) => part.trim()).filter(Boolean);
  while (segments.length > 1 && DOMAIN.test(segments[segments.length - 1])) segments = segments.slice(0, -1);
  if (segments.length >= 2) {
    return { artist: tidy(segments[0]), title: tidy(segments.slice(1).join(" - ")) };
  }
  return { artist: tidy(folder), title: tidy(segments[0] || base) };
}

function hueOf(text) {
  let hash = 0;
  const source = String(text || "music");
  for (let i = 0; i < source.length; i += 1) hash = (hash * 31 + source.charCodeAt(i)) % 360;
  return hash;
}

export function trackHue(info) {
  return hueOf(info?.artist || info?.title);
}

function initials(info) {
  const source = info?.artist || info?.title || "";
  const words = source.replace(/[^\p{L}\p{N}\s]/gu, "").split(/\s+/).filter(Boolean);
  if (!words.length) return "♪";
  if (words.length === 1) return words[0].slice(0, 1).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}

// ArtTile stands in for cover art: the artist's initials on a color that is
// always the same for that artist.
export function ArtTile({ info, size = 40, className, sx }) {
  const hue = trackHue(info);
  return (
    <Box
      className={className}
      aria-hidden="true"
      sx={{
        width: size,
        height: size,
        flex: "0 0 auto",
        borderRadius: size > 56 ? 2 : 1.25,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        color: "rgba(255,255,255,0.92)",
        fontWeight: 800,
        fontSize: size * 0.38,
        letterSpacing: 0.5,
        lineHeight: 1,
        background: `linear-gradient(135deg, hsl(${hue} 65% 46%), hsl(${(hue + 50) % 360} 70% 26%))`,
        boxShadow: size > 56 ? "0 8px 24px rgba(0,0,0,0.45)" : "none",
        userSelect: "none",
        ...sx,
      }}
    >
      {initials(info)}
    </Box>
  );
}

const BAR_DELAYS = ["0ms", "-420ms", "-160ms", "-640ms"];

// Equalizer is four bars that move while the song plays and rest when paused.
export function Equalizer({ moving = true, size = 16, color = "currentColor" }) {
  return (
    <Box
      aria-hidden="true"
      sx={{
        display: "inline-flex",
        alignItems: "flex-end",
        gap: "2px",
        width: size,
        height: size,
        flex: "0 0 auto",
        "@keyframes musicBar": {
          "0%, 100%": { transform: "scaleY(0.25)" },
          "50%": { transform: "scaleY(1)" },
        },
      }}
    >
      {BAR_DELAYS.map((delay) => (
        <Box
          key={delay}
          sx={{
            flex: "1 1 0",
            height: "100%",
            borderRadius: "1px",
            bgcolor: color,
            transformOrigin: "bottom",
            transform: "scaleY(0.3)",
            animation: moving ? `musicBar 900ms ease-in-out ${delay} infinite` : "none",
          }}
        />
      ))}
    </Box>
  );
}

export function formatTime(seconds) {
  if (!seconds || Number.isNaN(seconds) || !Number.isFinite(seconds)) return "0:00";
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

export function formatFileSize(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}
