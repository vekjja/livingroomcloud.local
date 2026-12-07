import React, { useEffect } from "react";
import Module from "../Module";
import { scrollbarSx } from "../../common/controls";
import DeviceSettings from "../../deviceSettings/DeviceSettings";

/**
 * The Settings window. It reads the settings again when it opens, so what it
 * shows is what the device has now, not what it had when the page loaded.
 */
export default function SettingsModule({ module, config, deviceInfo, deviceOnline, saveConfigToDevice, onRefreshConfig }) {
  useEffect(() => {
    onRefreshConfig();
  }, [onRefreshConfig]);

  return (
    <Module
      module={module}
      online={deviceOnline}
      bodySx={{ display: "block", px: { xs: 1.5, sm: 2 }, pb: 2, overflowX: "hidden", overflowY: "auto", ...scrollbarSx }}
    >
      <DeviceSettings config={config} deviceInfo={deviceInfo} saveConfigToDevice={saveConfigToDevice} />
    </Module>
  );
}
