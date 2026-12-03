import React from "react";
import { Box, Typography } from "@mui/material";
import MemoryIcon from "@mui/icons-material/Memory";
import SpeedIcon from "@mui/icons-material/Speed";
import LeakAddIcon from "@mui/icons-material/LeakAdd";
import StorageIcon from "@mui/icons-material/Storage";
import SdCardIcon from "@mui/icons-material/SdCard";
import LibraryMusicIcon from "@mui/icons-material/LibraryMusic";
import MovieIcon from "@mui/icons-material/Movie";
import VideoLibraryIcon from "@mui/icons-material/VideoLibrary";
import AutorenewIcon from "@mui/icons-material/Autorenew";
import DownloadIcon from "@mui/icons-material/Download";
import DownloadingIcon from "@mui/icons-material/Downloading";
import QueryStatsIcon from "@mui/icons-material/QueryStats";
import WifiIcon from "@mui/icons-material/Wifi";

/** Names and icons shared by settings sections and dashboard modules. */
export const SECTIONS = {
  memory: { title: "Memory", icon: MemoryIcon },
  cpu: { title: "CPU", icon: SpeedIcon },
  network: { title: "Network", icon: LeakAddIcon },
  wifi: { title: "Wi-Fi", icon: WifiIcon },
  storage: { title: "Storage", icon: StorageIcon },
  system: { title: "System", icon: QueryStatsIcon },
  littlefs: { title: "System", icon: StorageIcon },
  sd: { title: "Media", icon: SdCardIcon },
  music: { title: "Music", icon: LibraryMusicIcon },
  movie: { title: "Video Player", icon: MovieIcon },
  library: { title: "Video Library", icon: VideoLibraryIcon },
  conversions: { title: "Video Conversions", icon: AutorenewIcon },
  torrents: { title: "Torrents", icon: DownloadIcon },
  downloadOptions: { title: "Download", icon: DownloadIcon },
  downloads: { title: "Downloads", icon: DownloadingIcon },
};

/**
 * Title row used by settings cards and dashboard modules.
 * Main titles use the primary icon color; nested labels pass iconColor="inherit".
 */
export default function SectionTitle({
  icon: Icon,
  title,
  variant = "h6",
  iconColor = "primary",
  iconSize,
  sx,
  children,
  actionsSlot = null,
}) {
  return (
    <Box
      className="section-title"
      sx={{
        display: "flex",
        alignItems: "center",
        gap: 0.75,
        width: "100%",
        minWidth: 0,
        position: "relative",
        ...sx,
      }}
    >
      {Icon ? <Icon color={iconColor} fontSize={iconSize} sx={iconSize ? undefined : { fontSize: 18 }} /> : null}
      <Typography
        variant={variant}
        component="div"
        noWrap
        sx={{ minWidth: 0, ...(variant === "h6" ? { fontSize: "0.9375rem", fontWeight: 600, lineHeight: 1.4 } : null) }}
      >
        {title}
      </Typography>
      {children || actionsSlot ? (
        <Box sx={{ ml: "auto", display: "flex", alignItems: "center", gap: 1, minWidth: 0 }}>
          {children}
          {/* A dashboard card draws its close and maximize buttons in here. */}
          {actionsSlot ? <Box component="span" ref={actionsSlot} sx={{ display: "flex", flex: "0 0 auto" }} /> : null}
        </Box>
      ) : null}
    </Box>
  );
}
