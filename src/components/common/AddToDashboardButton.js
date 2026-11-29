import DashboardOutlinedIcon from "@mui/icons-material/DashboardOutlined";
import { Box, Typography } from "@mui/material";

export default function AddToDashboardButton({ onClick }) {
  return (
    <Box
      role="button"
      aria-label="Add to dashboard"
      onClick={onClick}
      sx={{
        display: "inline-flex",
        alignItems: "center",
        gap: 0.75,
        width: "fit-content",
        maxWidth: "100%",
        minWidth: 0,
        px: 0.5,
        py: 0.5,
        borderRadius: 1,
        cursor: "pointer",
        color: "primary.main",
        "&:hover": { backgroundColor: "action.hover" },
      }}
    >
      <DashboardOutlinedIcon sx={{ fontSize: 22, flex: "0 0 auto" }} />
      <Typography
        variant="body2"
        sx={{
          color: "primary.main",
          fontWeight: 500,
          whiteSpace: "nowrap",
          overflow: "hidden",
          textOverflow: "ellipsis",
        }}
      >
        Add to dashboard
      </Typography>
    </Box>
  );
}
