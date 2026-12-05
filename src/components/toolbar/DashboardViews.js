import { useEffect, useState } from "react";
import SearchIcon from "@mui/icons-material/Search";
import VideoLibraryIcon from "@mui/icons-material/VideoLibrary";
import QueryStatsIcon from "@mui/icons-material/QueryStats";
import LibraryMusicIcon from "@mui/icons-material/LibraryMusic";
import MovieIcon from "@mui/icons-material/Movie";
import DownloadingIcon from "@mui/icons-material/Downloading";
import AutorenewIcon from "@mui/icons-material/Autorenew";
import SettingsModal from "../common/SettingsModal";
import { SECTIONS } from "../common/SectionTitle";
import TorrentModule from "../modules/torrents/TorrentModule";
import VideoLibraryModule from "../modules/movie/VideoLibraryModule";
import { requestPlayer, subscribeLibrary } from "../modules/movie/videoPlayRequest";
import { MusicPlayerSlot } from "../modules/music/MusicPlayerHost";
import { requestModuleToggle } from "../modules/moduleFocus";
import TorrentDownloadsModule from "../modules/torrents/TorrentDownloadsModule";
import VideoConversionsModule from "../modules/conversions/VideoConversionsModule";
import SystemInfoModule from "../modules/systemInfo/SystemInfoModule";
import ToolbarButton from "./ToolbarButton";
import { useTvStatus } from "../../utils/tv";

import {
  activateDashboardModule,
  addDashboardModule,
  hasDashboardModule,
  showsDashboardModule,
} from "./placeModule";
import { useToolbarPanel } from "./toolbarView";
import { mediaActivity, useConversionActivity, useDownloadActivity } from "./activity";

// What plays on the TV counts for a player's button as much as what plays in
// this browser: the same color while it plays, and the same when it is
// paused. `kind` is "video" or "music".
function useShownPlayback(kind, playback) {
  const tv = useTvStatus();
  if (tv?.available && tv.kind === kind) return { isPlaying: true, isPaused: Boolean(tv.paused) };
  return playback;
}

const TOOLBAR_MUSIC = { musicDir: "/Music", name: "Music" };

function ViewModal({
  open,
  onClose,
  title,
  icon: Icon,
  onAdd,
  children,
  wide = false,
  screen = false,
  docked = false,
  keepMounted = false,
}) {
  return (
    <SettingsModal
      open={open}
      onClose={onClose}
      docked={docked}
      keepMounted={keepMounted}
      closeButton
      onAddToDashboard={() => {
        onAdd?.();
        onClose?.();
      }}
      maxWidth={wide || screen ? false : "md"}
      paperSx={
        screen
          ? {
              position: "fixed",
              top: "calc(var(--app-chrome-bottom, 116px) + 12px)",
              right: 16,
              bottom: 12,
              left: 16,
              width: "auto",
              minWidth: 0,
              maxWidth: "none",
              height: "auto",
              minHeight: 0,
              maxHeight: "none",
              margin: 0,
              overflow: "hidden",
            }
          : wide
          ? {
              width: { xs: "99%", sm: "92vw" },
              maxWidth: { xs: "99%", sm: "1100px" },
              height: { xs: "90%", sm: "82vh" },
              minHeight: { xs: "90%", sm: "82vh" },
              maxHeight: { xs: "90%", sm: "82vh" },
              overflow: "hidden",
            }
          : {
              width: 560,
              minWidth: 0,
              maxWidth: "calc(100vw - 32px)",
              height: "70vh",
              minHeight: "70vh",
              maxHeight: "70vh",
              overflow: "hidden",
            }
      }
      contentSx={{ overflow: "auto" }}
      title={
        <span style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 8 }}>
          <Icon color="primary" />
          {title}
        </span>
      }
    >
      {children}
    </SettingsModal>
  );
}

export function SearchButton({ config, deviceOnline, offlineTitle, saveConfig, saveConfigToDevice }) {
  const panel = useToolbarPanel("search");
  return (
    <>
      <ToolbarButton
        title={!deviceOnline ? offlineTitle : "Torrent Search"}
        disabled={!deviceOnline}
        selected={panel.open}
        placed={showsDashboardModule(config, "torrents")}
        onClick={() => activateDashboardModule(config, panel, "torrents")}
      >
        <SearchIcon />
      </ToolbarButton>
      {panel.open ? (
        <ViewModal
          open
          docked={panel.docked}
          onClose={panel.close}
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
          <TorrentModule panel deviceOnline={deviceOnline} />
        </ViewModal>
      ) : null}
    </>
  );
}

export function LibraryButton({ config, deviceOnline, offlineTitle, saveConfig, saveConfigToDevice }) {
  const panel = useToolbarPanel("library");
  useEffect(() => subscribeLibrary(() => panel.show()), [panel.show]);
  return (
    <>
      <ToolbarButton
        title={!deviceOnline ? offlineTitle : "Video Library"}
        disabled={!deviceOnline}
        selected={panel.open}
        placed={showsDashboardModule(config, "videoLibrary")}
        onClick={() => activateDashboardModule(config, panel, "videoLibrary")}
      >
        <VideoLibraryIcon />
      </ToolbarButton>
      {panel.open ? (
        <ViewModal
          open
          wide
          docked={panel.docked}
          onClose={panel.close}
          title={SECTIONS.library.title}
          icon={VideoLibraryIcon}
          onAdd={() =>
            addDashboardModule(
              config,
              { type: "videoLibrary", name: "Video Library", videoDir: "/Videos" },
              saveConfig,
              saveConfigToDevice
            )
          }
        >
          <VideoLibraryModule
            panel
            config={{ videoDir: "/Videos", name: "Video Library" }}
            deviceOnline={deviceOnline}
            onPlay={() => {
              requestPlayer();
              panel.close();
            }}
          />
        </ViewModal>
      ) : null}
    </>
  );
}

// The player only lives on the dashboard, the same place playing a video from
// the library puts it. So this button has no window of its own: it puts the
// card on the dashboard, then minimizes it and brings it back.
export function PlayerButton({ config, deviceOnline, offlineTitle, playback = null }) {
  const onDashboard = hasDashboardModule(config, "moviePlayer");
  const shown = useShownPlayback("video", playback);
  return (
    <ToolbarButton
      title={!deviceOnline ? offlineTitle : SECTIONS.movie.title}
      disabled={!deviceOnline}
      activity={deviceOnline ? mediaActivity(shown) : ""}
      placed={showsDashboardModule(config, "moviePlayer")}
      onClick={() => (onDashboard ? requestModuleToggle({ type: "moviePlayer" }) : requestPlayer())}
    >
      <MovieIcon />
    </ToolbarButton>
  );
}

export function MusicButton({
  config,
  deviceOnline,
  offlineTitle,
  saveConfig,
  saveConfigToDevice,
  playback = null,
}) {
  const panel = useToolbarPanel("music");
  const onDashboard = hasDashboardModule(config, "musicPlayer");
  const shown = useShownPlayback("music", playback);
  // Closing the toolbar window unmounts the player. Keep it mounted while the
  // song is only in that window so minimizing it does not stop playback.
  const [retain, setRetain] = useState(false);
  useEffect(() => {
    if (panel.open) setRetain(true);
  }, [panel.open]);
  const hold = panel.open || (retain && !onDashboard);
  return (
    <>
      <ToolbarButton
        title={!deviceOnline ? offlineTitle : "Music"}
        disabled={!deviceOnline}
        selected={panel.open}
        activity={deviceOnline ? mediaActivity(shown) : ""}
        placed={showsDashboardModule(config, "musicPlayer")}
        onClick={() => activateDashboardModule(config, panel, "musicPlayer")}
      >
        <LibraryMusicIcon />
      </ToolbarButton>
      {hold ? (
        <ViewModal
          open={panel.open}
          keepMounted
          docked={panel.docked}
          onClose={panel.close}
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
          <MusicPlayerSlot panel config={TOOLBAR_MUSIC} />
        </ViewModal>
      ) : null}
    </>
  );
}

export function DownloadsButton({ config, deviceOnline, offlineTitle, saveConfig, saveConfigToDevice }) {
  const panel = useToolbarPanel("downloads");
  const activity = useDownloadActivity(deviceOnline);
  return (
    <>
      <ToolbarButton
        title={!deviceOnline ? offlineTitle : "Downloads"}
        disabled={!deviceOnline}
        selected={panel.open}
        activity={activity}
        placed={showsDashboardModule(config, "torrentDownloads")}
        onClick={() => activateDashboardModule(config, panel, "torrentDownloads")}
      >
        <DownloadingIcon />
      </ToolbarButton>
      {panel.open ? (
        <ViewModal
          open
          docked={panel.docked}
          onClose={panel.close}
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
  const panel = useToolbarPanel("conversions");
  const activity = useConversionActivity(deviceOnline);
  return (
    <>
      <ToolbarButton
        title={!deviceOnline ? offlineTitle : "Conversions"}
        disabled={!deviceOnline}
        selected={panel.open}
        activity={activity}
        placed={showsDashboardModule(config, "videoConversions")}
        onClick={() => activateDashboardModule(config, panel, "videoConversions")}
      >
        <AutorenewIcon />
      </ToolbarButton>
      {panel.open ? (
        <ViewModal
          open
          docked={panel.docked}
          onClose={panel.close}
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
  const panel = useToolbarPanel("system");
  useEffect(() => {
    if (!panel.open) return undefined;
    onSystemInfoWatch?.(true);
    return () => onSystemInfoWatch?.(false);
  }, [panel.open, onSystemInfoWatch]);
  return (
    <>
      <ToolbarButton
        title={!deviceOnline ? offlineTitle : "System"}
        disabled={!deviceOnline}
        selected={panel.open}
        placed={showsDashboardModule(config, "systemInfo", "system")}
        onClick={() => activateDashboardModule(config, panel, "systemInfo", "system")}
      >
        <QueryStatsIcon />
      </ToolbarButton>
      {panel.open ? (
        <ViewModal
          open
          screen
          docked={panel.docked}
          onClose={panel.close}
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
