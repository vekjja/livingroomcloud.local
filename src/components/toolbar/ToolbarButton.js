import { Box, Fab, Tooltip, useMediaQuery } from "@mui/material";

// A card that is open on the dashboard, or a view open over it, turns its
// button around: the icon color becomes the fill. A minimized card, or none,
// leaves the button as it was.
const PLACED_SX = {
  color: "primary.contrastText",
  backgroundColor: "primary.main",
  "&:hover": { backgroundColor: "primary.main" },
  "&:active": { backgroundColor: "primary.main" },
};

function activitySx(activity) {
  if (activity !== "processing" && activity !== "paused") return null;
  const backgroundColor = activity === "paused" ? "activity.paused" : "activity.main";
  return {
    color: "common.white",
    backgroundColor,
    "&:hover": { backgroundColor },
    "&:active": { backgroundColor },
  };
}

export default function ToolbarButton({
  title,
  disabled = false,
  selected = false,
  activity = "",
  placed = false,
  onClick,
  children,
}) {
  const compact = useMediaQuery("(max-width: 599.95px)", { noSsr: true });
  // Playing, downloading, and converting keep their own colors.
  const tone = disabled ? null : activitySx(activity) || (placed || selected ? PLACED_SX : null);
  const button = compact ? (
    <Box
      component="button"
      type="button"
      aria-label={title}
      aria-pressed={selected}
      onClick={onClick}
      disabled={disabled}
      sx={{
        appearance: "none",
        width: "100%",
        height: 46,
        margin: 0,
        border: 0,
        borderRadius: "12px",
        backgroundColor: disabled
          ? "action.disabledBackground"
          : selected
          ? "action.selected"
          : "action.hover",
        color: disabled ? "text.disabled" : "primary.main",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 0,
        cursor: disabled ? "default" : "pointer",
        "& .MuiSvgIcon-root": { fontSize: 22 },
        "&:active": {
          backgroundColor: disabled ? "action.disabledBackground" : "action.selected",
        },
        "&:disabled": {
          color: "text.disabled",
          backgroundColor: "action.disabledBackground",
        },
        ...tone,
      }}
    >
      {children}
    </Box>
  ) : (
    <Fab
      size="medium"
      color="primary"
      aria-label={title}
      aria-pressed={selected}
      onClick={onClick}
      disabled={disabled}
      sx={{
        color: disabled ? "text.disabled" : "primary.main",
        backgroundColor: disabled ? "action.disabledBackground" : "action.hover",
        "&:hover": {
          backgroundColor: disabled ? "action.disabledBackground" : "action.selected",
        },
        "&.Mui-disabled": {
          color: "text.disabled",
          backgroundColor: "action.disabledBackground",
        },
        ...tone,
      }}
    >
      {children}
    </Fab>
  );

  if (compact) return button;

  return (
    <Tooltip title={title} disableTouchListener>
      <span style={{ display: "flex" }}>{button}</span>
    </Tooltip>
  );
}
