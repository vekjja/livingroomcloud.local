import DescriptionIcon from "@mui/icons-material/Description";
import LogsSettingsModal from "./LogsSettingsModal";
import ToolbarButton from "../ToolbarButton";
import { useToolbarPanel } from "../toolbarView";

export default function LogsButton({
  config,
  deviceOnline,
  offlineTitle = "Control socket disconnected",
  saveConfig,
  saveConfigToDevice,
  controlConnected = false,
  logsText = "",
  logsError = "",
  onRequestLogs = null,
}) {
  const panel = useToolbarPanel("logs");

  const handleClick = () => {
    if (panel.open || deviceOnline) panel.toggle();
  };

  return (
    <>
      <ToolbarButton
        title={!deviceOnline ? offlineTitle : "Logs"}
        onClick={handleClick}
        disabled={!deviceOnline && !panel.open}
        selected={panel.open}
      >
        <DescriptionIcon />
      </ToolbarButton>

      {panel.open && (
        <LogsSettingsModal
          open
          docked={panel.docked}
          onClose={panel.close}
          config={config}
          saveConfig={saveConfig}
          saveConfigToDevice={saveConfigToDevice}
          controlConnected={controlConnected}
          logsText={logsText}
          logsError={logsError}
          onRequestLogs={onRequestLogs}
        />
      )}
    </>
  );
}
