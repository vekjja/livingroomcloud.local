import React from "react";
import { Box, Typography } from "@mui/material";

/**
 * Simple component for displaying label-value pairs in info cards
 * Provides consistent styling across the application
 *
 * @param {Object} props - Component props
 * @param {string} props.label - Left-side label
 * @param {React.ReactNode} props.value - Right-side value (can be string, number, or component)
 * @param {Object} props.sx - Additional sx styling
 */
export default function InfoRow({
  label,
  value,
  inline = false,
  valueSize = "clamp(0.95rem, calc(1.2rem * var(--module-scale, 1)), 1.35rem)",
  sx = {},
}) {
  return (
    <Box
      sx={{
        display: "flex",
        flexDirection: inline ? "row" : "column",
        flexWrap: inline ? "wrap" : "nowrap",
        alignItems: inline ? "baseline" : "flex-start",
        justifyContent: inline ? "space-between" : undefined,
        gap: "calc(4px * var(--module-scale, 1))",
        minWidth: 0,
        ...sx,
      }}
    >
      <Typography 
        variant="caption" 
        color="text.secondary"
        sx={{ 
          textTransform: "uppercase", 
          fontSize: "clamp(0.75rem, calc(0.8rem * var(--module-scale, 1)), 0.95rem)",
          lineHeight: 1.35,
          fontWeight: 600,
          letterSpacing: 0.4,
          flex: inline ? "0 1 auto" : undefined,
        }}
      >
        {label}
      </Typography>
      {typeof value === "string" || typeof value === "number" ? (
        <Typography
          component="div"
          sx={{
            fontWeight: 600,
            fontFamily: "monospace",
            fontSize: valueSize,
            lineHeight: 1.35,
            margin: 0,
            minWidth: 0,
            overflowWrap: "anywhere",
            textAlign: inline ? "right" : "left",
            marginLeft: inline ? "auto" : 0,
          }}
        >
          {value}
        </Typography>
      ) : (
        value
      )}
    </Box>
  );
}
