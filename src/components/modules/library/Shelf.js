import React from "react";
import { Box, Button, Typography } from "@mui/material";
import { labelSx } from "../../common/controls";

/**
 * Shelf is one part of the library's shelves: a name over what it holds, and
 * a button at the end of the name when there is more of it elsewhere.
 * @param {Object} props
 * @param {string} props.title
 * @param {string} [props.action] - The button's words. No words, no button.
 * @param {() => void} [props.onAction]
 */
export default function Shelf({ title, action, onAction, children }) {
  return (
    <Box sx={{ mb: 3 }}>
      <Box sx={{ display: "flex", alignItems: "center", minHeight: 28, mb: 1 }}>
        <Typography sx={{ ...labelSx, fontSize: "0.75rem", flex: "1 1 auto" }}>{title}</Typography>
        {action ? (
          <Button size="small" onClick={onAction} sx={{ fontWeight: 600, color: "text.secondary", "&:hover": { color: "primary.main" } }}>
            {action}
          </Button>
        ) : null}
      </Box>
      {children}
    </Box>
  );
}
