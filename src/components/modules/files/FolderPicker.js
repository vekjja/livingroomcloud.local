import React from "react";
import { Box, Dialog, IconButton, Typography, useMediaQuery, useTheme } from "@mui/material";
import CloseRoundedIcon from "@mui/icons-material/CloseRounded";
import FolderOpenOutlinedIcon from "@mui/icons-material/FolderOpenOutlined";
import FileBrowser from "./FileBrowser";

// What the TV's remote and the phone's tabs take of the bottom of the page.
const PHONE_HEIGHT = "calc(100% - var(--tv-remote-height, 0px) - var(--app-tabbar-height, 0px))";

/**
 * FolderPicker is the file browser in a dialog, to pick a folder on the device.
 * On a phone it fills the page, but for the remote and the tabs.
 * @param {Object} props
 * @param {string} props.title
 * @param {string} [props.startPath] - The folder it opens at.
 * @param {string} [props.pickVerb] - What the button says before the folder's name. "Use" unless given.
 * @param {(folder: {path: string, name: string}) => void} props.onPick
 * @param {() => void} props.onClose
 */
export default function FolderPicker({ title, startPath, pickVerb, onPick, onClose }) {
  const phone = useMediaQuery(useTheme().breakpoints.down("sm"));
  return (
    <Dialog
      open
      onClose={onClose}
      fullScreen={phone}
      maxWidth={false}
      disableRestoreFocus
      aria-labelledby="folder-picker-title"
      PaperProps={{
        sx: phone
          ? { height: PHONE_HEIGHT, maxHeight: PHONE_HEIGHT, border: 0, borderRadius: 0 }
          : { width: 620, maxWidth: "95vw", height: "78vh", maxHeight: "calc(100% - 32px - var(--tv-remote-height, 0px))", m: 2, mb: "calc(16px + var(--tv-remote-height, 0px))" },
      }}
      sx={phone ? { "& .MuiDialog-container": { alignItems: "flex-start" } } : undefined}
    >
      <Box sx={{ display: "flex", alignItems: "center", gap: 1, pl: 2, pr: 1, pt: phone ? "max(8px, env(safe-area-inset-top))" : 1.25, pb: 0.75 }}>
        <FolderOpenOutlinedIcon color="primary" sx={{ fontSize: 20 }} />
        <Typography id="folder-picker-title" component="h2" noWrap sx={{ flex: "1 1 auto", fontSize: "1rem", fontWeight: 700 }}>
          {title}
        </Typography>
        <IconButton aria-label="Close" onClick={onClose} size="small">
          <CloseRoundedIcon fontSize="small" />
        </IconButton>
      </Box>
      <Box sx={{ display: "flex", flexDirection: "column", flex: "1 1 auto", minHeight: 0, overflow: "hidden", p: 1.5, pt: 0.5 }}>
        <FileBrowser deviceOnline startPath={startPath} pickVerb={pickVerb} onCancelPick={onClose} onPickFolder={onPick} />
      </Box>
    </Dialog>
  );
}
