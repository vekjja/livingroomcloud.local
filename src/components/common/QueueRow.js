import React, { useState } from "react";
import { Box, Chip, Collapse, IconButton, LinearProgress, ListItemIcon, Menu, MenuItem, Tooltip, Typography } from "@mui/material";
import { alpha } from "@mui/material/styles";
import MoreVertIcon from "@mui/icons-material/MoreVert";
import DragIndicatorRoundedIcon from "@mui/icons-material/DragIndicatorRounded";
import ExpandMoreRoundedIcon from "@mui/icons-material/ExpandMoreRounded";
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors } from "@dnd-kit/core";
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";

// Shared building blocks for the download and conversion queues: one card
// per item with a grip to drag it to a new place in line, a status tile, a
// readable name, a progress bar, one main action, and the rest of the
// actions in a menu.

/**
 * SortableQueue makes the rows inside it draggable by their grips. ids is
 * the rows in order. onMove(id, before, order) is told the row that moved,
 * the row it now sits ahead of ("" when it is last), and the new order.
 */
export function SortableQueue({ ids, onMove, children }) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragEnd={({ active, over }) => {
        if (!over || active.id === over.id) return;
        const from = ids.indexOf(active.id);
        const to = ids.indexOf(over.id);
        if (from < 0 || to < 0) return;
        const order = arrayMove(ids, from, to);
        onMove(active.id, order[order.indexOf(active.id) + 1] || "", order);
      }}
    >
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>
        {children}
      </SortableContext>
    </DndContext>
  );
}

/**
 * SortableQueueItem is one draggable row. children is called with the grip
 * to put at the row's left edge.
 */
export function SortableQueueItem({ id, label, children }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id });
  const grip = (
    <Tooltip title="Drag to reorder" disableTouchListener enterDelay={600}>
      <Box
        ref={setActivatorNodeRef}
        {...attributes}
        {...listeners}
        aria-label={label ? `Move ${label}` : "Move"}
        data-no-dnd="true"
        onClick={(event) => event.stopPropagation()}
        sx={{
          flex: "0 0 auto",
          alignSelf: "stretch",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          width: 22,
          ml: -0.75,
          mr: -0.5,
          borderRadius: 1,
          color: "rgba(255, 255, 255, 0.32)",
          cursor: isDragging ? "grabbing" : "grab",
          touchAction: "none",
          "&:hover": { color: "rgba(255, 255, 255, 0.8)", bgcolor: "rgba(255, 255, 255, 0.06)" },
          "&:focus-visible": { outline: "2px solid", outlineColor: "primary.main" },
          "& svg": { fontSize: 18 },
        }}
      >
        <DragIndicatorRoundedIcon />
      </Box>
    </Tooltip>
  );
  return (
    <Box
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      sx={{
        position: "relative",
        zIndex: isDragging ? 2 : "auto",
        ...(isDragging ? { "& > *": { boxShadow: "0 12px 30px rgba(0, 0, 0, 0.55)", bgcolor: "rgba(60, 62, 66, 0.98)" } } : null),
      }}
    >
      {children(grip)}
    </Box>
  );
}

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

export function QueueAction({ label, icon, onClick, disabled, danger = false }) {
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
            "&:hover": danger
              ? { bgcolor: "error.main", color: "#fff" }
              : { bgcolor: "rgba(255,255,255,0.12)" },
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
export function QueueLine({ icon, tone = "waiting", title, detail, caption, menu, grip = null }) {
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
      {grip}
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
/**
 * QueueRow is one card in a queue. With onToggle the card opens and closes
 * when it is pressed, to show `children` under it: `expanded` says which,
 * and `expandLabel` names what is shown, such as "files". A press on one of
 * the card's buttons is that button's alone.
 */
export function QueueRow({
  icon,
  tone = "neutral",
  title,
  detail,
  tags,
  status,
  stats,
  progress,
  indeterminate,
  note,
  action,
  menu,
  grip = null,
  expanded = false,
  onToggle = null,
  expandLabel = "details",
  children = null,
}) {
  const own = (event) => event.stopPropagation();
  return (
    <Box
      onClick={onToggle || undefined}
      sx={(theme) => ({
        cursor: onToggle ? "pointer" : "default",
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
        {grip}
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
        <Box onClick={own} sx={{ display: "flex", alignItems: "center", gap: 0.5, flex: "0 0 auto", mr: -0.5 }}>
          {action}
          {menu}
          {onToggle ? (
            <Tooltip title={expanded ? `Hide ${expandLabel}` : `Show ${expandLabel}`}>
              <IconButton
                size="small"
                aria-label={`${expanded ? "Hide" : "Show"} ${expandLabel} of ${title}`}
                aria-expanded={expanded}
                onClick={onToggle}
              >
                <ExpandMoreRoundedIcon
                  fontSize="small"
                  sx={{ transition: "transform 200ms ease", transform: expanded ? "rotate(180deg)" : "none" }}
                />
              </IconButton>
            </Tooltip>
          ) : null}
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
      {onToggle ? (
        <Collapse in={expanded} unmountOnExit timeout={200}>
          <Box onClick={own} sx={{ cursor: "default" }}>
            {children}
          </Box>
        </Collapse>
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

// SummaryBar is the figures along the top of a queue. `action` is the one
// control that goes with them, at the right end. With `sticky` the bar
// stays at the top while the rows scroll under it.
export function SummaryBar({ children, action = null, sticky = false }) {
  return (
    <Box
      sx={{
        display: "flex",
        alignItems: "center",
        gap: 1.5,
        p: 1.5,
        mb: 2,
        borderRadius: 2,
        bgcolor: "rgba(255,255,255,0.035)",
        flex: "0 0 auto",
        ...(sticky
          ? {
              position: "sticky",
              top: 0,
              zIndex: 3,
              // Solid, so the rows do not show through as they pass under.
              bgcolor: "background.paper",
              backgroundImage: "linear-gradient(rgba(255,255,255,0.1), rgba(255,255,255,0.1))",
              boxShadow: "0 8px 16px -8px rgba(0,0,0,0.7)",
              // The window's own color behind the rounded top corners, so a
              // row passing under does not peek out around them.
              isolation: "isolate",
              "&::before": {
                content: '""',
                position: "absolute",
                inset: "-1px 0 50% 0",
                zIndex: -1,
                bgcolor: "background.paper",
                backgroundImage: "linear-gradient(rgba(255,255,255,0.05), rgba(255,255,255,0.05))",
              },
              "&::after": {
                content: '""',
                position: "absolute",
                inset: 0,
                zIndex: -1,
                borderRadius: "inherit",
                bgcolor: "background.paper",
                backgroundImage: "linear-gradient(rgba(255,255,255,0.1), rgba(255,255,255,0.1))",
              },
            }
          : null),
      }}
    >
      <Box sx={{ display: "flex", flexWrap: "wrap", gap: 2.5, rowGap: 1, flex: "1 1 auto", minWidth: 0 }}>{children}</Box>
      {action ? <Box sx={{ flex: "0 0 auto", display: "flex", alignItems: "center", gap: 1, minWidth: 0 }}>{action}</Box> : null}
    </Box>
  );
}
