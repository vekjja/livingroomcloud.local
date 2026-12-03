import FolderOpenIcon from "@mui/icons-material/FolderOpen";
import ToolbarButton from "../ToolbarButton";
import { useToolbarPanel } from "../toolbarView";
import SettingsModal from "../../common/SettingsModal";
import FileBrowserComponent from "./FileBrowser";

export default function FileBrowserButton({
  config,
  deviceInfo,
  deviceOnline,
  offlineTitle = "Control socket disconnected",
  controlWs,
  onFileBrowser,
}) {
  const panel = useToolbarPanel("files");

  const handleClick = () => {
    if (panel.open || deviceOnline) panel.toggle();
  };

  return (
    <>
      <ToolbarButton
        title={!deviceOnline ? offlineTitle : "File Browser"}
        onClick={handleClick}
        disabled={!deviceOnline}
        selected={panel.open}
      >
        <FolderOpenIcon />
      </ToolbarButton>

      {panel.open && (
        <SettingsModal
          open
          docked={panel.docked}
          onClose={panel.close}
          closeButton
          title={
            <span
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: "8px",
                width: "100%",
              }}
            >
              <FolderOpenIcon color="primary" />
              File Browser
            </span>
          }
          maxWidth={false}
          fullWidth={false}
          paperSx={{
            width: { xs: "99%", sm: "63vw" },
            maxWidth: { xs: "99%", sm: "95vw" },
            height: { xs: "90%", sm: "90vh" },
            maxHeight: { xs: "99%", sm: "99vh" },
          }}
          contentSx={{
            overflowY: "hidden",
            p: { xs: 2, sm: 1.5 },
            pt: { xs: 1.5, sm: 1.25 },
            pb: { xs: 1.5, sm: 1.25 },
          }}
        >
          <FileBrowserComponent
            config={config}
            deviceInfo={deviceInfo}
            deviceOnline={deviceOnline}
            controlWs={controlWs}
          />
        </SettingsModal>
      )}
    </>
  );
}
