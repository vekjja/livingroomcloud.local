import React from "react";
import { Box, Dialog, DialogActions, DialogContent, DialogTitle, useMediaQuery, useTheme } from "@mui/material";
import { scrollbarSx } from "./controls";

// What the TV's remote and the phone's tabs take of the bottom of the page.
const PHONE_HEIGHT = "calc(100% - var(--tv-remote-height, 0px) - var(--app-tabbar-height, 0px))";

/**
 * A dialog that keeps clear of the toolbar and the TV's remote. On a phone it
 * fills what they leave.
 */
export default function SettingsModal({
  title,
  icon: Icon,
  onClose,
  disableEscapeKeyDown = false,
  actions,
  paperSx,
  contentSx,
  zIndex,
  children,
}) {
  const theme = useTheme();
  const phone = useMediaQuery(theme.breakpoints.down("sm"));

  return (
    <Dialog
      open
      onClose={onClose}
      fullScreen={phone}
      maxWidth={false}
      disableEscapeKeyDown={disableEscapeKeyDown}
      disableRestoreFocus
      PaperProps={{
        sx: {
          bgcolor: "background.paper",
          ...(phone
            ? { m: 0, height: PHONE_HEIGHT, maxHeight: PHONE_HEIGHT, borderRadius: 0 }
            : {
                m: "auto",
                width: 600,
                // The header and the toolbar stay above an open dialog, and
                // the remote floats below it. It fits between them.
                maxHeight: "calc(100dvh - var(--app-chrome-bottom, 116px) - 24px - var(--tv-remote-height, 0px))",
                ...paperSx,
              }),
        },
      }}
      sx={{
        zIndex,
        "& .MuiDialog-container": phone
          ? { alignItems: "flex-start" }
          : {
              boxSizing: "border-box",
              pt: "calc(var(--app-chrome-bottom, 116px) + 12px)",
              pb: "calc(12px + var(--tv-remote-height, 0px))",
            },
        "& .MuiBackdrop-root": { backdropFilter: "blur(2px)", backgroundColor: "rgba(0, 0, 0, 0.5)" },
      }}
    >
      <DialogTitle
        sx={{
          display: "flex",
          alignItems: "center",
          gap: 0.75,
          px: 1.5,
          pt: phone ? "max(8px, env(safe-area-inset-top))" : 1,
          pb: 1,
          fontSize: "0.9375rem",
          fontWeight: 600,
          lineHeight: 1.4,
        }}
      >
        {Icon ? <Icon color="primary" sx={{ fontSize: 18 }} /> : null}
        {title}
      </DialogTitle>
      <DialogContent sx={{ display: "flex", flexDirection: "column", p: 2, py: 1.5, ...scrollbarSx, ...contentSx }}>
        {/* Room for the label of a field at the very top. */}
        <Box sx={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0, pt: 0.75 }}>{children}</Box>
      </DialogContent>
      {actions ? (
        <DialogActions sx={{ p: 2, pt: 1.5, pb: phone ? "max(12px, env(safe-area-inset-bottom))" : 2 }}>{actions}</DialogActions>
      ) : null}
    </Dialog>
  );
}
