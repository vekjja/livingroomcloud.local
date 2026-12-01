import { Box, Fab, Tooltip, useMediaQuery } from "@mui/material";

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
  onClick,
  children,
}) {
  const compact = useMediaQuery("(max-width: 599.95px)", { noSsr: true });
  const tone = disabled ? null : activitySx(activity);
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
