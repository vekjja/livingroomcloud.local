import React, { useState } from "react";
import { Box, IconButton, Tooltip, Typography } from "@mui/material";
import { alpha } from "@mui/material/styles";
import ContentCopyRoundedIcon from "@mui/icons-material/ContentCopyRounded";
import CheckRoundedIcon from "@mui/icons-material/CheckRounded";

// Shared layout for the settings screen: titled sections holding grouped
// rows, in the style of a phone's settings app.

export const MUTED = "rgba(255, 255, 255, 0.62)";

export function SettingsSection({ title, description, children, action }) {
  return (
    <Box sx={{ mb: 3, textAlign: "left" }}>
      {title ? (
        <Box sx={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", gap: 1, mb: 1, px: 0.5 }}>
          <Box sx={{ minWidth: 0 }}>
            <Typography sx={{ fontSize: "0.75rem", fontWeight: 700, letterSpacing: 0.8, textTransform: "uppercase", color: MUTED }}>
              {title}
            </Typography>
            {description ? (
              <Typography sx={{ fontSize: "0.8125rem", color: MUTED, mt: 0.25 }}>{description}</Typography>
            ) : null}
          </Box>
          {action}
        </Box>
      ) : null}
      <Box
        sx={{
          borderRadius: 2,
          bgcolor: "rgba(255,255,255,0.035)",
          border: "1px solid rgba(255,255,255,0.06)",
          overflow: "hidden",
          "& > * + *": { borderTop: "1px solid rgba(255,255,255,0.06)" },
        }}
      >
        {children}
      </Box>
    </Box>
  );
}

// SettingsRow is one line in a section: icon, label, detail, and a control.
export function SettingsRow({ icon, label, detail, children, onClick, selected, mono }) {
  const clickable = Boolean(onClick);
  return (
    <Box
      onClick={onClick}
      role={clickable ? "button" : undefined}
      tabIndex={clickable ? 0 : undefined}
      onKeyDown={
        clickable
          ? (event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                onClick(event);
              }
            }
          : undefined
      }
      sx={(theme) => ({
        display: "flex",
        alignItems: "center",
        gap: 1.5,
        px: 2,
        py: 1.25,
        minHeight: 52,
        boxSizing: "border-box",
        cursor: clickable ? "pointer" : "default",
        bgcolor: selected ? alpha(theme.palette.primary.main, 0.08) : "transparent",
        transition: "background-color 160ms ease",
        "&:hover": clickable ? { bgcolor: "rgba(255,255,255,0.05)" } : undefined,
        "&:focus-visible": { outline: "2px solid", outlineColor: "primary.main", outlineOffset: -2 },
      })}
    >
      {icon ? (
        <Box sx={{ color: "primary.main", display: "flex", flex: "0 0 auto", "& svg": { fontSize: 22 } }}>{icon}</Box>
      ) : null}
      <Box sx={{ minWidth: 0, flex: "1 1 auto" }}>
        <Typography sx={{ fontSize: "0.9375rem", lineHeight: 1.35 }}>{label}</Typography>
        {detail ? (
          <Typography
            component="div"
            sx={{
              fontSize: "0.8125rem",
              color: MUTED,
              lineHeight: 1.4,
              overflowWrap: "anywhere",
              ...(mono ? { fontFamily: "'Source Code Pro', monospace" } : null),
            }}
          >
            {detail}
          </Typography>
        ) : null}
      </Box>
      {children != null ? (
        <Box sx={{ flex: "0 0 auto", display: "flex", alignItems: "center", gap: 1 }}>{children}</Box>
      ) : null}
    </Box>
  );
}

// ValueRow shows a fact with a copy button.
export function ValueRow({ icon, label, value, copy = true }) {
  const [copied, setCopied] = useState(false);
  const text = value == null || value === "" ? "" : String(value);
  const canCopy = copy && Boolean(text) && typeof navigator !== "undefined" && navigator.clipboard;
  return (
    <SettingsRow icon={icon} label={label}>
      <Typography
        sx={{
          fontSize: "0.875rem",
          fontFamily: "'Source Code Pro', monospace",
          color: text ? "text.primary" : MUTED,
          textAlign: "right",
          overflowWrap: "anywhere",
          maxWidth: { xs: 170, sm: 320 },
        }}
      >
        {text || "Unknown"}
      </Typography>
      {canCopy ? (
        <Tooltip title={copied ? "Copied" : `Copy ${label.toLowerCase()}`}>
          <IconButton
            size="small"
            aria-label={`Copy ${label}`}
            onClick={() => {
              navigator.clipboard.writeText(text).then(
                () => {
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                },
                () => {}
              );
            }}
            sx={{ color: copied ? "success.main" : MUTED }}
          >
            {copied ? <CheckRoundedIcon fontSize="small" /> : <ContentCopyRoundedIcon fontSize="small" />}
          </IconButton>
        </Tooltip>
      ) : null}
    </SettingsRow>
  );
}

export function SettingsNote({ tone = "muted", children }) {
  if (!children) return null;
  return (
    <Typography
      sx={{
        px: 2,
        py: 1.25,
        fontSize: "0.8125rem",
        lineHeight: 1.45,
        color: tone === "error" ? "error.main" : tone === "warning" ? "warning.main" : MUTED,
        textAlign: "left",
      }}
    >
      {children}
    </Typography>
  );
}

export function formatUptime(seconds) {
  const n = Math.floor(Number(seconds) || 0);
  if (n <= 0) return "";
  const days = Math.floor(n / 86400);
  const hours = Math.floor((n % 86400) / 3600);
  const minutes = Math.floor((n % 3600) / 60);
  if (days) return `${days} d ${hours} h`;
  if (hours) return `${hours} h ${minutes} min`;
  return `${Math.max(1, minutes)} min`;
}
