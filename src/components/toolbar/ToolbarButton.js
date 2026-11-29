import { Fab, Tooltip } from "@mui/material";

export default function ToolbarButton({ title, disabled = false, onClick, children }) {
  return (
    <Tooltip title={title}>
      <span>
        <Fab
          size="medium"
          color="primary"
          onClick={onClick}
          disabled={disabled}
          sx={{
            color: disabled ? "text.disabled" : "primary.main",
            backgroundColor: disabled ? "action.disabled" : "action.hover",
            "&:hover": {
              backgroundColor: disabled ? "action.disabled" : "action.selected",
            },
          }}
        >
          {children}
        </Fab>
      </span>
    </Tooltip>
  );
}
