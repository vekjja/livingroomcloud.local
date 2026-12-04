import React, { useEffect } from "react";
import SettingsIcon from "@mui/icons-material/Settings";
import DeviceSettingsModal from "./DeviceSettingsModal";
import ToolbarButton from "../toolbar/ToolbarButton";
import { useToolbarPanel } from "../toolbar/toolbarView";

export default function DeviceSettingsButton({
  config,
  deviceOnline,
  offlineTitle = "Reconnecting…",
  saveConfigToDevice,
  deviceInfo = null,
  onRefreshConfig,
  onSystemInfoWatch,
}) {
  const panel = useToolbarPanel("deviceSettings");

  const handleClick = () => {
    if (panel.open) {
      panel.close();
      return;
    }
    if (deviceOnline && config) {
      if (onRefreshConfig) onRefreshConfig();
      panel.show();
    }
  };

  useEffect(() => {
    onSystemInfoWatch?.(panel.open);
    return () => onSystemInfoWatch?.(false);
  }, [panel.open, onSystemInfoWatch]);

  return (
    <>
      <ToolbarButton
        title={
          !deviceOnline
            ? offlineTitle
            : !config
            ? "Loading configuration..."
            : "Living Room Cloud"
        }
        onClick={handleClick}
        disabled={!deviceOnline || !config}
        selected={panel.open}
      >
        <SettingsIcon />
      </ToolbarButton>

      {panel.open && config && (
        <DeviceSettingsModal
          open
          docked={panel.docked}
          onClose={panel.close}
          config={config}
          saveConfigToDevice={saveConfigToDevice}
          deviceInfo={deviceInfo}
        />
      )}
    </>
  );
}
