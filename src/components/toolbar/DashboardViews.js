import { useEffect, useState } from "react";
import { Button } from "@mui/material";
import SearchIcon from "@mui/icons-material/Search";
import VideoLibraryIcon from "@mui/icons-material/VideoLibrary";
import QueryStatsIcon from "@mui/icons-material/QueryStats";
import LibraryMusicIcon from "@mui/icons-material/LibraryMusic";
import DownloadingIcon from "@mui/icons-material/Downloading";
import AutorenewIcon from "@mui/icons-material/Autorenew";
import SettingsModal from "../common/SettingsModal";
import { SECTIONS } from "../common/SectionTitle";
import TorrentModule from "../modules/torrents/TorrentModule";
import { requestDownload } from "../modules/torrents/downloadRequest";
import VideoCatalogModule from "../modules/movie/VideoCatalogModule";
import { requestPlayer, subscribeLibrary } from "../modules/movie/videoPlayRequest";
import MusicPlayerModule from "../modules/music/MusicPlayerModule";
import TorrentDownloadsModule from "../modules/torrents/TorrentDownloadsModule";
import VideoConversionsModule from "../modules/conversions/VideoConversionsModule";
import SystemInfoModule from "../modules/systemInfo/SystemInfoModule";
import ToolbarButton from "./ToolbarButton";
import { addDashboardModule } from "./placeModule";

function ViewModal({ open, onClose, title, icon: Icon, onAdd, children, wide = false }) {
  return (
    <SettingsModal
      open={open}
      onClose={onClose}
      maxWidth={wide ? false : "md"}
      paperSx={
        wide
          ? {
              width: { xs: "99%", sm: "92vw" },
              maxWidth: { xs: "99%", sm: "1100px" },
              height: { xs: "90%", sm: "82vh" },
              maxHeight: { xs: "90%", sm: "82vh" },
            }
          : { height: "70vh", maxHeight: "82vh" }
      }
      contentSx={{ overflow: "hidden" }}
      title={
        <span style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 8 }}>
          <Icon color="primary" />
          {title}
        </span>
      }
      actions={
        <>
          <Button
            onClick={() => {
              onAdd?.();
              onClose?.();
            }}
          >
            Add to Dashboard
          </Button>
          <Button onClick={onClose} color="inherit">
            Close
          </Button>
        </>
      }
    >
      {children}
    </SettingsModal>
  );
}

export function SearchButton({ config, deviceOnline, offlineTitle, saveConfig, saveConfigToDevice }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <ToolbarButton
        title={!deviceOnline ? offlineTitle : "Torrent Search"}
        disabled={!deviceOnline}
        onClick={() => deviceOnline && setOpen(true)}
      >
        <SearchIcon />
      </ToolbarButton>
      {open ? (
        <ViewModal
          open
          onClose={() => setOpen(false)}
          title="Torrent Search"
          icon={SearchIcon}
          onAdd={() =>
            addDashboardModule(
              config,
              { type: "torrents", name: SECTIONS.torrents.title },
              saveConfig,
              saveConfigToDevice
            )
          }
        >
          <TorrentModule panel deviceOnline={deviceOnline} onOpenDownload={requestDownload} />
        </ViewModal>
      ) : null}
    </>
  );
}

export function LibraryButton({ config, deviceOnline, offlineTitle, saveConfig, saveConfigToDevice }) {
  const [open, setOpen] = useState(false);
  useEffect(() => subscribeLibrary(() => setOpen(true)), []);
  return (
    <>
      <ToolbarButton
        title={!deviceOnline ? offlineTitle : "Video Library"}
        disabled={!deviceOnline}
        onClick={() => deviceOnline && setOpen(true)}
      >
        <VideoLibraryIcon />
      </ToolbarButton>
      {open ? (
        <ViewModal
          open
          wide
          onClose={() => setOpen(false)}
          title={SECTIONS.catalog.title}
          icon={VideoLibraryIcon}
          onAdd={() =>
            addDashboardModule(
              config,
              { type: "videoCatalog", name: "Video Library", videoDir: "/Videos" },
              saveConfig,
              saveConfigToDevice
            )
          }
        >
          <VideoCatalogModule
            panel
            config={{ videoDir: "/Videos", name: "Video Library" }}
            deviceOnline={deviceOnline}
            onPlay={() => {
              requestPlayer();
              setOpen(false);
            }}
          />
        </ViewModal>
      ) : null}
    </>
  );
}

export function MusicButton({
  config,
  deviceOnline,
  offlineTitle,
  saveConfig,
  saveConfigToDevice,
  controlWs,
  onMusicPlaybackChange,
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <ToolbarButton
        title={!deviceOnline ? offlineTitle : "Music"}
        disabled={!deviceOnline}
        onClick={() => deviceOnline && setOpen(true)}
      >
        <LibraryMusicIcon />
      </ToolbarButton>
      {open ? (
        <ViewModal
          open
          wide
          onClose={() => setOpen(false)}
          title={SECTIONS.music.title}
          icon={LibraryMusicIcon}
          onAdd={() =>
            addDashboardModule(
              config,
              { type: "musicPlayer", name: "Music", musicDir: "/Music" },
              saveConfig,
              saveConfigToDevice
            )
          }
        >
          <MusicPlayerModule
            panel
            config={{ musicDir: "/Music", name: "Music" }}
            globalConfig={config}
            deviceOnline={deviceOnline}
            controlWs={controlWs}
            onMusicPlaybackChange={onMusicPlaybackChange}
          />
        </ViewModal>
      ) : null}
    </>
  );
}

export function DownloadsButton({ config, deviceOnline, offlineTitle, saveConfig, saveConfigToDevice }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <ToolbarButton
        title={!deviceOnline ? offlineTitle : "Downloads"}
        disabled={!deviceOnline}
        onClick={() => deviceOnline && setOpen(true)}
      >
        <DownloadingIcon />
      </ToolbarButton>
      {open ? (
        <ViewModal
          open
          onClose={() => setOpen(false)}
          title={SECTIONS.downloads.title}
          icon={DownloadingIcon}
          onAdd={() =>
            addDashboardModule(
              config,
              { type: "torrentDownloads", name: SECTIONS.downloads.title },
              saveConfig,
              saveConfigToDevice
            )
          }
        >
          <TorrentDownloadsModule panel deviceOnline={deviceOnline} />
        </ViewModal>
      ) : null}
    </>
  );
}

export function ConversionsButton({ config, deviceOnline, offlineTitle, saveConfig, saveConfigToDevice }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <ToolbarButton
        title={!deviceOnline ? offlineTitle : "Conversions"}
        disabled={!deviceOnline}
        onClick={() => deviceOnline && setOpen(true)}
      >
        <AutorenewIcon />
      </ToolbarButton>
      {open ? (
        <ViewModal
          open
          onClose={() => setOpen(false)}
          title={SECTIONS.conversions.title}
          icon={AutorenewIcon}
          onAdd={() =>
            addDashboardModule(
              config,
              { type: "videoConversions", name: SECTIONS.conversions.title },
              saveConfig,
              saveConfigToDevice
            )
          }
        >
          <VideoConversionsModule panel deviceOnline={deviceOnline} />
        </ViewModal>
      ) : null}
    </>
  );
}

export function SystemButton({
  config,
  deviceOnline,
  offlineTitle,
  saveConfig,
  saveConfigToDevice,
  deviceInfo,
  onSystemInfoWatch,
}) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return undefined;
    onSystemInfoWatch?.(true);
    return () => onSystemInfoWatch?.(false);
  }, [open, onSystemInfoWatch]);
  return (
    <>
      <ToolbarButton
        title={!deviceOnline ? offlineTitle : "System"}
        disabled={!deviceOnline}
        onClick={() => deviceOnline && setOpen(true)}
      >
        <QueryStatsIcon />
      </ToolbarButton>
      {open ? (
        <ViewModal
          open
          onClose={() => setOpen(false)}
          title={SECTIONS.system.title}
          icon={QueryStatsIcon}
          onAdd={() =>
            addDashboardModule(
              config,
              { type: "systemInfo", info: "system", name: SECTIONS.system.title },
              saveConfig,
              saveConfigToDevice
            )
          }
        >
          <SystemInfoModule panel module={{ info: "system" }} deviceInfo={deviceInfo} deviceOnline={deviceOnline} />
        </ViewModal>
      ) : null}
    </>
  );
}
