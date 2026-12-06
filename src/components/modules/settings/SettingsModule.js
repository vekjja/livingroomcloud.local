import React, { useEffect } from "react";
import { Box } from "@mui/material";
import SettingsIcon from "@mui/icons-material/Settings";
import Module from "../Module";
import { moduleScrollbarSx, resizedModule } from "../moduleConfig";
import DeviceSettings from "../../deviceSettings/DeviceSettings";

/**
 * The Settings window. It reads the settings again when it opens, so what it
 * shows is what the device has now, not what it had when the page loaded.
 */
export default function SettingsModule({
  module,
  config,
  deviceInfo = null,
  deviceOnline = true,
  saveConfigToDevice,
  onRefreshConfig,
  onUpdate,
  onDelete,
}) {
  useEffect(() => {
    onRefreshConfig?.();
  }, [onRefreshConfig]);

  return (
    <Module
      moduleConfig={module}
      title="Settings"
      icon={SettingsIcon}
      online={deviceOnline}
      onDelete={() => onDelete?.(module.key)}
      onResize={(size) => onUpdate?.(module.key, resizedModule(size))}
      onToggleWide={() => onUpdate?.(module.key, { maximized: !module.maximized })}
    >
      <Box
        data-dnd-scroll="true"
        sx={{
          flex: "1 1 auto",
          minHeight: 0,
          minWidth: 0,
          boxSizing: "border-box",
          px: { xs: 1.5, sm: 2 },
          pt: 1.5,
          pb: 2,
          overflowY: "auto",
          overflowX: "hidden",
          ...moduleScrollbarSx,
        }}
      >
        <DeviceSettings config={config} deviceInfo={deviceInfo} saveConfigToDevice={saveConfigToDevice} />
      </Box>
    </Module>
  );
}
