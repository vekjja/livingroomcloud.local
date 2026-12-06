import React from "react";
import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Box,
  useTheme,
  useMediaQuery,
} from "@mui/material";
import CloseIcon from "@mui/icons-material/Close";
import IButton from "./IButton";
import AddToDashboardButton from "./AddToDashboardButton";

export default function SettingsModal({
  open,
  onClose,
  title,
  children,
  actions,
  tabs,
  maxWidth = "sm",
  fullWidth = true,
  disableEscapeKeyDown = false,
  paperSx = {},
  contentSx = {},
  docked = false,
  zIndex,
  keepMounted = false,
  closeButton = false,
  onAddToDashboard,
}) {
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down("sm"));
  const sheet = docked && isMobile;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      maxWidth={maxWidth}
      fullWidth={fullWidth}
      fullScreen={isMobile && !sheet}
      hideBackdrop={sheet}
      disableEnforceFocus={sheet}
      disableAutoFocus={sheet}
      disableEscapeKeyDown={disableEscapeKeyDown}
      disableRestoreFocus={true}
      keepMounted={keepMounted}
      PaperProps={{
        sx: {
          bgcolor: "background.paper",
          display: "flex",
          flexDirection: "column",
          borderRadius: theme.shape.borderRadius,
          ...(isMobile
            ? { margin: 0 }
            : {
                margin: "auto",
                width: maxWidth === false ? "650px" : "auto",
                minWidth: maxWidth === false ? "650px" : "400px",
                maxWidth: maxWidth === false ? "650px" : "600px",
                maxHeight: "81vh",
              }),
          ...paperSx,
          // On a wider screen the header and the toolbar stay above an
          // open dialog, and the TV remote floats below it, so it fits in
          // the space between them.
          ...(isMobile
            ? null
            : {
                maxHeight: "calc(100dvh - var(--app-chrome-bottom, 116px) - 24px - var(--tv-remote-height, 0px))",
                minHeight: "unset",
              }),
          ...(sheet
            ? {
                position: "fixed",
                top: "var(--app-chrome-bottom, 116px)",
                right: 0,
                // The TV's remote, when it is showing, keeps its place under this.
                bottom: "var(--tv-remote-height, 0px)",
                left: 0,
                width: "100%",
                minWidth: 0,
                maxWidth: "100%",
                // The sheet reaches from the toolbar to the bottom edge and no
                // further, whatever height its own window asks for.
                height: "auto",
                minHeight: 0,
                maxHeight: "none",
                margin: 0,
                borderRadius: 0,
                pb: "env(safe-area-inset-bottom)",
              }
            : isMobile
            ? {
                width: "100%",
                minWidth: "100%",
                maxWidth: "100%",
                height: "calc(100% - var(--tv-remote-height, 0px))",
                maxHeight: "calc(100% - var(--tv-remote-height, 0px))",
                margin: 0,
                borderRadius: 0,
              }
            : null),
        },
      }}
      sx={{
        ...(zIndex != null && !sheet ? { zIndex } : null),
        ...(sheet
            ? {
              zIndex: Math.min(zIndex ?? 900, 990),
              pointerEvents: "none",
              "& .MuiDialog-container": {
                pointerEvents: "none",
                alignItems: "stretch",
              },
              "& .MuiDialog-paper": {
                pointerEvents: "auto",
              },
            }
          : {
              // On a phone the window starts at the top, so the room left
              // for the TV's remote is at the bottom. On a wider screen it
              // is centered in the space under the toolbar.
              ...(isMobile
                ? { "& .MuiDialog-container": { alignItems: "flex-start" } }
                : {
                    "& .MuiDialog-container": {
                      boxSizing: "border-box",
                      pt: "calc(var(--app-chrome-bottom, 116px) + 12px)",
                      pb: "calc(12px + var(--tv-remote-height, 0px))",
                    },
                  }),
              "& .MuiDialog-paper": {
                margin: isMobile ? 0 : "auto",
              },
            }),
        "& .MuiBackdrop-root": {
          backdropFilter: "blur(2px)",
          backgroundColor: "rgba(0, 0, 0, 0.5)",
        },
      }}
    >
      <DialogTitle
        sx={{
          pb: 1,
          pt: isMobile ? "max(8px, env(safe-area-inset-top))" : 1,
          px: 1.5,
          fontSize: "0.9375rem",
          fontWeight: 600,
          lineHeight: 1.4,
          overflowWrap: "anywhere",
          color: "text.primary",
          position: "relative",
        }}
      >
        {/* Same corner as a dashboard card: close at the far right. A docked sheet closes from its toolbar button. */}
        {(closeButton && !sheet) || onAddToDashboard ? (
          <Box className="window-actions" sx={{ position: "absolute", top: 3, right: 8, display: "flex" }}>
            {onAddToDashboard ? <AddToDashboardButton onClick={onAddToDashboard} /> : null}
            {closeButton && !sheet ? (
              <IButton
                Icon={CloseIcon}
                onClick={onClose}
                label="Close"
                sx={{ color: "primary.main", "& .MuiSvgIcon-root": { fontSize: 18 } }}
              />
            ) : null}
          </Box>
        ) : null}
        {/* The icon beside the title is smaller than the default 24px. */}
        <Box
          className="window-title"
          sx={{
            textAlign: "left",
            // Room for the buttons in the top right corner.
            pr: (closeButton && !sheet) || onAddToDashboard ? 8 : 0,
            "& .MuiSvgIcon-root": { fontSize: 18 },
            // Callers center their title row. A window title sits top left, like a card's.
            "& > *": { justifyContent: "flex-start !important" },
          }}
        >
          {title}
        </Box>
      </DialogTitle>
      {tabs && (
        <Box
          sx={{
            borderBottom: 1,
            borderColor: "divider",
            px: 2,
          }}
        >
          {tabs}
        </Box>
      )}
      <DialogContent
        sx={{
          flex: 1,
          display: "flex",
          flexDirection: "column",
          minHeight: 0,
          p: 2,
          pt: isMobile ? 1.5 : 1.5,
          pb: isMobile ? 1.5 : 1.5,
          overflowY: "auto",
          "&::-webkit-scrollbar": {
            width: "6px",
          },
          "&::-webkit-scrollbar-track": {
            background: "rgba(255, 255, 255, 0.1)",
            borderRadius: "3px",
          },
          "&::-webkit-scrollbar-thumb": {
            background: "rgba(255, 255, 255, 0.3)",
            borderRadius: "3px",
            "&:hover": {
              background: "rgba(255, 255, 255, 0.5)",
            },
          },
          ...contentSx,
        }}
      >
        <Box
          sx={{
            mt: 0,
            display: "flex",
            flexDirection: "column",
            flex: 1,
            minHeight: 0,
          }}
        >
          {children}
        </Box>
      </DialogContent>
      {actions && (
        <DialogActions
          sx={{
            p: 2,
            pt: 1.5,
            pb: isMobile ? "max(12px, env(safe-area-inset-bottom))" : 2,
            gap: 1,
            flexWrap: "wrap",
            flexDirection: isMobile ? "column" : "row",
            alignItems: isMobile ? "stretch" : "center",
            justifyContent: "flex-end",
            "& .MuiButton-root": {
              minWidth: isMobile ? 0 : "100px",
              width: isMobile ? "100%" : "auto",
              height: isMobile ? "44px" : "36px",
              fontSize: isMobile ? "0.9375rem" : "0.8125rem",
              m: "0 !important",
            },
          }}
        >
          {actions}
        </DialogActions>
      )}
    </Dialog>
  );
}
