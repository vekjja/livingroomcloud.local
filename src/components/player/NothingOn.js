import React from "react";
import { Box, Button, Typography } from "@mui/material";
import LibraryMusicRoundedIcon from "@mui/icons-material/LibraryMusicRounded";
import PlayCircleOutlineRoundedIcon from "@mui/icons-material/PlayCircleOutlineRounded";
import VideoLibraryRoundedIcon from "@mui/icons-material/VideoLibraryRounded";
import { MUTED } from "../../theme/colors";
import { pillSx } from "../common/controls";
import { requestModuleOpen } from "../modules/moduleFocus";

// A click here is not one on the video behind it.
const keep = (event) => event.stopPropagation();

const buttonSx = { ...pillSx, height: 44, px: 2.5, fontWeight: 700, borderRadius: "22px" };

/** NothingOn is the player while nothing plays. It is one for videos and music. */
export default function NothingOn() {
  return (
    <Box onClick={keep} onDoubleClick={keep} sx={{ position: "absolute", inset: 0, cursor: "default", overflow: "hidden", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 1, p: 3, textAlign: "center" }}>
      <PlayCircleOutlineRoundedIcon sx={{ fontSize: 64, color: "rgba(255, 255, 255, 0.28)" }} />
      <Typography sx={{ fontSize: "1.125rem", fontWeight: 700 }}>Nothing playing</Typography>
      <Typography sx={{ fontSize: "0.875rem", color: MUTED }}>Put something on, and it's right here.</Typography>
      <Box sx={{ display: "flex", gap: 1.25, mt: 2 }}>
        <Button variant="contained" startIcon={<VideoLibraryRoundedIcon />} onClick={() => requestModuleOpen({ type: "videoLibrary" })} sx={{ ...buttonSx, color: "#000" }}>
          Videos
        </Button>
        <Button variant="contained" startIcon={<LibraryMusicRoundedIcon />} onClick={() => requestModuleOpen({ type: "musicLibrary" })} sx={{ ...buttonSx, color: "#000" }}>
          Music
        </Button>
      </Box>
    </Box>
  );
}
