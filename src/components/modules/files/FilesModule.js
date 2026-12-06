import React from "react";
import { Box } from "@mui/material";
import FolderOpenIcon from "@mui/icons-material/FolderOpen";
import Module from "../Module";
import { resizedModule } from "../moduleConfig";
import FileBrowserComponent from "../../toolbar/files/FileBrowser";

/** The Files window: the file browser for the device's disks. */
export default function FilesModule({ module, config, deviceOnline = true, onUpdate, onDelete }) {
  return (
    <Module
      moduleConfig={module}
      title="Files"
      icon={FolderOpenIcon}
      online={deviceOnline}
      onDelete={() => onDelete?.(module.key)}
      onResize={(size) => onUpdate?.(module.key, resizedModule(size))}
      onToggleWide={() => onUpdate?.(module.key, { maximized: !module.maximized })}
    >
      <Box
        sx={{
          flex: "1 1 auto",
          minHeight: 0,
          minWidth: 0,
          display: "flex",
          flexDirection: "column",
          boxSizing: "border-box",
          p: 1.5,
          overflow: "hidden",
        }}
      >
        <FileBrowserComponent config={config} deviceOnline={deviceOnline} />
      </Box>
    </Module>
  );
}
