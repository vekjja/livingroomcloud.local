import { Box, Fab, Tooltip } from "@mui/material";

// An app whose window is showing turns its button around: the icon color
// becomes the fill. A minimized app keeps the plain button and gets a dot
// at its bottom edge, as a running app does on a computer's taskbar. The
// dot is inside the button, so a window can sit right under the row.
const SHOWN_SX = {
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

/**
 * One app on the toolbar. `shown` is a window that is showing, `open` is one
 * that exists, showing or minimized, and `front` is the one in front.
 */
export default function ToolbarButton({
  title,
  disabled = false,
  shown = false,
  open = false,
  front = false,
  activity = "",
  onClick,
  children,
}) {
  // Playing, downloading, and converting keep their own colors.
  const tone = disabled ? null : activitySx(activity) || (shown ? SHOWN_SX : null);
  return (
    <Tooltip title={title} disableTouchListener>
      <Box component="span" sx={{ display: "flex", position: "relative" }}>
        <Fab
          size="small"
          color="primary"
          aria-label={title}
          aria-pressed={shown}
          onClick={onClick}
          disabled={disabled}
          sx={{
            boxShadow: front ? (theme) => `0 0 0 1.5px ${theme.palette.background.paper}, 0 0 0 3px ${theme.palette.primary.main}` : "none",
            "& .MuiSvgIcon-root": { fontSize: 22 },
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
        {open && !shown ? (
          <Box
            aria-hidden
            sx={{
              position: "absolute",
              left: "50%",
              bottom: 3,
              width: 4,
              height: 4,
              ml: "-2px",
              pointerEvents: "none",
              borderRadius: "50%",
              bgcolor: "primary.main",
            }}
          />
        ) : null}
      </Box>
    </Tooltip>
  );
}
