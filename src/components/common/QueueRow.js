import React, { useState } from "react";
import { Box, Chip, IconButton, LinearProgress, ListItemIcon, Menu, MenuItem, Tooltip, Typography } from "@mui/material";
import { alpha } from "@mui/material/styles";
import MoreVertIcon from "@mui/icons-material/MoreVert";

// Shared building blocks for the download and conversion queues: one card
// per item with a status tile, a readable name, a progress bar, one main
// action, and the rest of the actions in a menu.

export const TONES = {
  active: "primary",
  paused: "warning",
  waiting: "neutral",
  done: "success",
  failed: "error",
};

const NEUTRAL = "rgba(255, 255, 255, 0.62)";

function toneColor(theme, tone) {
  if (tone === "paused") return theme.palette.activity?.paused || theme.palette.primary.alt;
  const key = TONES[tone] || tone;
  if (key === "neutral") return NEUTRAL;
  return (theme.palette[key] || theme.palette.primary).main;
}

export function StatusPill({ tone = "neutral", label }) {
  return (
    <Box
      component="span"
      sx={(theme) => ({
        display: "inline-flex",
        alignItems: "center",
        gap: 0.5,
        px: 0.875,
        height: 20,
        borderRadius: 10,
        fontSize: "0.6875rem",
        fontWeight: 700,
        letterSpacing: 0.3,
        whiteSpace: "nowrap",
        color: toneColor(theme, tone),
        bgcolor: alpha(toneColor(theme, tone), 0.14),
      })}
    >
      <Box
        component="span"
        sx={{
          width: 6,
          height: 6,
          borderRadius: "50%",
          bgcolor: "currentColor",
          ...(tone === "active"
            ? {
                animation: "queuePulse 1.6s ease-in-out infinite",
                "@keyframes queuePulse": { "0%, 100%": { opacity: 1 }, "50%": { opacity: 0.3 } },
              }
            : null),
        }}
      />
      {label}
    </Box>
  );
}

export function QualityTags({ tags }) {
  if (!tags?.length) return null;
  return tags.map((tag) => (
    <Chip
      key={tag}
      label={tag}
      size="small"
      variant="outlined"
      sx={{
        height: 18,
        fontSize: "0.625rem",
        fontWeight: 700,
        letterSpacing: 0.3,
        borderColor: "rgba(255,255,255,0.18)",
        color: NEUTRAL,
        "& .MuiChip-label": { px: 0.75 },
      }}
    />
  ));
}

// QueueMenu is the ⋮ button. items: [{ label, icon, onClick, disabled, danger }]
export function QueueMenu({ label, items }) {
  const [anchor, setAnchor] = useState(null);
  const shown = items.filter(Boolean);
  if (!shown.length) return null;
  return (
    <>
      <IconButton size="small" aria-label={label} onClick={(event) => setAnchor(event.currentTarget)}>
        <MoreVertIcon fontSize="small" />
      </IconButton>
      <Menu anchorEl={anchor} open={Boolean(anchor)} onClose={() => setAnchor(null)}>
        {shown.map((item) => (
          <MenuItem
            key={item.label}
            disabled={item.disabled}
            onClick={() => {
              setAnchor(null);
              item.onClick();
            }}
            sx={item.danger ? { color: "error.main" } : undefined}
          >
            {item.icon ? (
              <ListItemIcon sx={item.danger ? { color: "error.main" } : undefined}>{item.icon}</ListItemIcon>
            ) : null}
            {item.label}
          </MenuItem>
        ))}
      </Menu>
    </>
  );
}

export function QueueAction({ label, icon, onClick, disabled }) {
  return (
    <Tooltip title={label}>
      <span>
        <IconButton
          size="small"
          aria-label={label}
          disabled={disabled}
          onClick={onClick}
          sx={{
            bgcolor: "rgba(255,255,255,0.06)",
            "&:hover": { bgcolor: "rgba(255,255,255,0.12)" },
          }}
        >
          {icon}
        </IconButton>
      </span>
    </Tooltip>
  );
}

// QueueLine is the compact row for items that are only waiting their turn:
// one line for the name, one for where it stands.
export function QueueLine({ icon, tone = "waiting", title, detail, caption, menu }) {
  return (
    <Box
      sx={{
        display: "flex",
        alignItems: "center",
        gap: 1.25,
        px: 1.25,
        py: 0.875,
        borderRadius: 1.5,
        bgcolor: "rgba(255,255,255,0.025)",
        textAlign: "left",
        "&:hover": { bgcolor: "rgba(255,255,255,0.05)" },
      }}
    >
      <Box
        sx={(theme) => ({
          flex: "0 0 auto",
          width: 28,
          height: 28,
          borderRadius: 1,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          color: toneColor(theme, tone),
          bgcolor: alpha(toneColor(theme, tone), 0.1),
          "& svg": { fontSize: 16 },
        })}
      >
        {icon}
      </Box>
      <Box sx={{ minWidth: 0, flex: "1 1 auto" }}>
        <Typography noWrap sx={{ fontSize: "0.875rem", lineHeight: 1.35 }}>
          <Box component="span" sx={{ fontWeight: 600 }}>
            {title}
          </Box>
          {detail ? (
            <Box component="span" sx={{ color: NEUTRAL }}>
              {" · "}
              {detail}
            </Box>
          ) : null}
        </Typography>
        {caption ? (
          <Typography noWrap sx={{ fontSize: "0.75rem", color: NEUTRAL, fontVariantNumeric: "tabular-nums" }}>
            {caption}
          </Typography>
        ) : null}
      </Box>
      <Box sx={{ flex: "0 0 auto", mr: -0.5 }}>{menu}</Box>
    </Box>
  );
}

// QueueRow lays out one item. `progress` is 0..1 or null for no bar.
export function QueueRow({ icon, tone = "neutral", title, detail, tags, status, stats, progress, indeterminate, note, action, menu }) {
  return (
    <Box
      sx={(theme) => ({
        position: "relative",
        p: 1.5,
        borderRadius: 2,
        bgcolor: "rgba(255,255,255,0.035)",
        border: "1px solid",
        borderColor: tone === "active" ? alpha(theme.palette.primary.main, 0.35) : "rgba(255,255,255,0.06)",
        textAlign: "left",
        transition: "border-color 200ms ease, background-color 200ms ease",
        "&:hover": { bgcolor: "rgba(255,255,255,0.055)" },
      })}
    >
      <Box sx={{ display: "flex", alignItems: "flex-start", gap: 1.5 }}>
        <Box
          sx={(theme) => ({
            flex: "0 0 auto",
            width: 36,
            height: 36,
            borderRadius: 1.5,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            color: toneColor(theme, tone),
            bgcolor: alpha(toneColor(theme, tone), 0.12),
            "& svg": { fontSize: 20 },
          })}
        >
          {icon}
        </Box>
        <Box sx={{ minWidth: 0, flex: "1 1 auto" }}>
          <Typography
            sx={{ fontSize: "0.9375rem", fontWeight: 600, lineHeight: 1.3, overflowWrap: "anywhere" }}
          >
            {title}
          </Typography>
          {detail ? (
            <Typography sx={{ fontSize: "0.8125rem", color: NEUTRAL, lineHeight: 1.35, overflowWrap: "anywhere" }}>
              {detail}
            </Typography>
          ) : null}
          <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 0.5, mt: 0.75 }}>
            {status}
            <QualityTags tags={tags} />
          </Box>
        </Box>
        <Box sx={{ display: "flex", alignItems: "center", gap: 0.5, flex: "0 0 auto", mr: -0.5 }}>
          {action}
          {menu}
        </Box>
      </Box>
      {progress != null || indeterminate ? (
        <LinearProgress
          variant={indeterminate ? "indeterminate" : "determinate"}
          value={indeterminate ? undefined : Math.max(0, Math.min(100, progress * 100))}
          sx={(theme) => ({
            mt: 1.25,
            height: 6,
            borderRadius: 3,
            bgcolor: "rgba(255,255,255,0.08)",
            "& .MuiLinearProgress-bar": {
              borderRadius: 3,
              bgcolor: toneColor(theme, tone === "neutral" ? "active" : tone) ,
            },
          })}
        />
      ) : null}
      {stats ? (
        <Typography
          component="div"
          sx={{
            mt: 0.75,
            fontSize: "0.75rem",
            color: NEUTRAL,
            display: "flex",
            flexWrap: "wrap",
            columnGap: 1.5,
            rowGap: 0.25,
            fontVariantNumeric: "tabular-nums",
          }}
        >
          {stats.filter(Boolean).map((part, index) => (
            <span key={index}>{part}</span>
          ))}
        </Typography>
      ) : null}
      {note ? (
        <Typography sx={{ mt: 0.75, fontSize: "0.75rem", color: "error.main", overflowWrap: "anywhere" }}>{note}</Typography>
      ) : null}
    </Box>
  );
}

export function QueueSection({ label, count, gap = 1, children }) {
  return (
    <Box sx={{ mb: 2 }}>
      <Typography
        sx={{
          fontSize: "0.75rem",
          fontWeight: 700,
          letterSpacing: 0.8,
          textTransform: "uppercase",
          color: NEUTRAL,
          textAlign: "left",
          mb: 1,
        }}
      >
        {label}
        {count != null ? (
          <Box component="span" sx={{ ml: 0.75, color: "text.disabled" }}>
            {count}
          </Box>
        ) : null}
      </Typography>
      <Box sx={{ display: "flex", flexDirection: "column", gap }}>{children}</Box>
    </Box>
  );
}

export function QueueEmpty({ icon, title, detail }) {
  return (
    <Box sx={{ py: 5, px: 2, textAlign: "center", color: NEUTRAL }}>
      <Box sx={{ "& svg": { fontSize: 40, opacity: 0.6 }, mb: 1 }}>{icon}</Box>
      <Typography sx={{ fontWeight: 600, color: "text.primary" }}>{title}</Typography>
      {detail ? (
        <Typography variant="body2" sx={{ mt: 0.5 }}>
          {detail}
        </Typography>
      ) : null}
    </Box>
  );
}

export function SummaryStat({ icon, label, value }) {
  return (
    <Box sx={{ display: "flex", alignItems: "center", gap: 0.75, minWidth: 0 }}>
      <Box sx={{ color: "primary.main", display: "flex", "& svg": { fontSize: 18 } }}>{icon}</Box>
      <Box sx={{ minWidth: 0 }}>
        <Typography sx={{ fontSize: "0.9375rem", fontWeight: 700, lineHeight: 1.2, fontVariantNumeric: "tabular-nums" }}>
          {value}
        </Typography>
        <Typography sx={{ fontSize: "0.6875rem", color: NEUTRAL, textTransform: "uppercase", letterSpacing: 0.6 }}>
          {label}
        </Typography>
      </Box>
    </Box>
  );
}

export function SummaryBar({ children }) {
  return (
    <Box
      sx={{
        display: "flex",
        flexWrap: "wrap",
        gap: 2.5,
        rowGap: 1,
        p: 1.5,
        mb: 2,
        borderRadius: 2,
        bgcolor: "rgba(255,255,255,0.035)",
        flex: "0 0 auto",
      }}
    >
      {children}
    </Box>
  );
}
