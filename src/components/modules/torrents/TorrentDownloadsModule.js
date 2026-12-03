import React, { useEffect, useState } from "react";
import {
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Typography,
} from "@mui/material";
import ArrowDownwardIcon from "@mui/icons-material/ArrowDownward";
import ArrowUpwardIcon from "@mui/icons-material/ArrowUpward";
import VerticalAlignTopIcon from "@mui/icons-material/VerticalAlignTop";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import PauseRoundedIcon from "@mui/icons-material/PauseRounded";
import PlayArrowRoundedIcon from "@mui/icons-material/PlayArrowRounded";
import StopRoundedIcon from "@mui/icons-material/StopRounded";
import DownloadRoundedIcon from "@mui/icons-material/DownloadRounded";
import ScheduleRoundedIcon from "@mui/icons-material/ScheduleRounded";
import CheckCircleRoundedIcon from "@mui/icons-material/CheckCircleRounded";
import CloudDownloadOutlinedIcon from "@mui/icons-material/CloudDownloadOutlined";
import SpeedRoundedIcon from "@mui/icons-material/SpeedRounded";
import QueueRoundedIcon from "@mui/icons-material/QueueRounded";
import {
  QueueAction,
  QueueEmpty,
  QueueMenu,
  QueueRow,
  StatusPill,
  SummaryBar,
  SummaryStat,
} from "../../common/QueueRow";
import { releaseName } from "../../../utils/releaseName";
import Module from "../Module";
import InfoCard from "../../common/InfoCard";
import { SECTIONS } from "../../common/SectionTitle";
import { moduleScrollbarSx, resizedModule } from "../moduleConfig";
import { bytesToHumanReadable } from "../../../utils/format";
import { controlTorrent, fetchTorrents, prioritizeTorrent } from "../../../utils/torrents";

function resultName(name) {
  return String(name || "").replace(/\.[^./]+$/, "");
}

function speedLabel(bytes) {
  return `${bytesToHumanReadable(Math.max(0, Number(bytes) || 0))}/s`;
}

// The state the row shows: tone for color, a label, and an icon.
function downloadState(item) {
  if ((item.progress || 0) >= 1) return { tone: "done", label: "Done", icon: <CheckCircleRoundedIcon /> };
  if (item.stopped) return { tone: "waiting", label: "Stopped", icon: <StopRoundedIcon /> };
  if (item.paused) return { tone: "paused", label: "Paused", icon: <PauseRoundedIcon /> };
  if (!item.active) return { tone: "waiting", label: "Queued", icon: <ScheduleRoundedIcon /> };
  if (!(item.speed > 0)) return { tone: "active", label: "Connecting", icon: <DownloadRoundedIcon /> };
  return { tone: "active", label: "Downloading", icon: <DownloadRoundedIcon /> };
}

function formatEta(seconds) {
  const n = Number(seconds);
  if (!Number.isFinite(n) || n < 0 || n >= 8640000) return "";
  if (n < 60) return `${Math.max(1, Math.round(n))} sec`;
  const minutes = Math.round(n / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(n / 3600);
  const rem = Math.round((n % 3600) / 60);
  if (hours < 48) return rem ? `${hours} hr ${rem} min` : `${hours} hr`;
  const days = Math.floor(hours / 24);
  const hr = hours % 24;
  return hr ? `${days} d ${hr} hr` : `${days} d`;
}

function downloadStats(item) {
  const size = Number(item.size) || 0;
  const done = size * Math.max(0, Math.min(1, item.progress || 0));
  const parts = [size ? `${bytesToHumanReadable(done)} of ${bytesToHumanReadable(size)}` : ""];
  if (item.active && !item.paused && !item.stopped) {
    parts.push(speedLabel(item.speed));
    const eta = formatEta(item.eta);
    if (eta) parts.push(`${eta} left`);
  }
  return parts;
}

export default function TorrentDownloadsModule({
  module,
  deviceOnline = true,
  onDelete,
  onUpdate,
  panel = false,
}) {
  const [downloads, setDownloads] = useState([]);
  const [configured, setConfigured] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [pendingRemove, setPendingRemove] = useState(null);

  const load = async () => {
    const next = await fetchTorrents();
    setDownloads(next.items);
    setConfigured(next.configured);
    if (!next.configured) setError(next.error || "qBittorrent is not configured");
    else setError("");
    return next;
  };

  useEffect(() => {
    if (!deviceOnline) return undefined;
    let cancelled = false;
    const tick = async () => {
      try {
        if (!cancelled) await load();
      } catch (err) {
        if (!cancelled) {
          console.warn("🧲 Could not list downloads:", err?.message || err);
          setError(err?.message || "Could not list downloads");
        }
      }
    };
    tick();
    const timer = setInterval(tick, downloads.length ? 2000 : 10000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [deviceOnline, downloads.length]);

  const prioritize = async (hash, direction) => {
    setError("");
    try {
      await prioritizeTorrent(hash, direction);
      await load();
    } catch (err) {
      console.error("🧲 could not change download order:", err);
      setError(err?.message || "Could not change the download order");
    }
  };

  const control = async (hash, action) => {
    setBusy(`${hash}:${action}`);
    setError("");
    try {
      await controlTorrent(hash, action);
      await load();
    } catch (err) {
      console.error("🧲 could not update download:", action, err);
      setError(err?.message || "Could not update the download");
    } finally {
      setBusy("");
    }
  };

  const confirmRemove = async () => {
    const item = pendingRemove;
    setPendingRemove(null);
    if (!item?.hash) return;
    await control(item.hash, "remove");
  };

  const totalSpeed = downloads.reduce(
    (sum, item) => sum + (item.active && !item.paused && !item.stopped ? Number(item.speed) || 0 : 0),
    0
  );
  const activeCount = downloads.filter((item) => item.active && !item.paused && !item.stopped).length;
  const waitingCount = downloads.filter((item) => !item.active && !item.paused && !item.stopped && (item.progress || 0) < 1).length;

  const customSize = module?.size === "custom" && Number(module.width) > 0;
  const Frame = panel ? Box : Module;
  const frameProps = panel
    ? { sx: { display: "flex", flexDirection: "column", minHeight: 0, height: "100%", overflow: "hidden" } }
    : {
        moduleConfig: module,
        online: deviceOnline,
        onDelete: () => onDelete?.(module.key),
        onResize: (size) => onUpdate?.(module.key, resizedModule(size)),
        onToggleWide: () => onUpdate?.(module.key, { maximized: !module.maximized }),
        playback: downloads.some((item) => item.active && !item.paused)
          ? "playing"
          : downloads.some((item) => item.paused)
          ? "paused"
          : undefined,
        sx: {
          ...(customSize
            ? null
            : { width: "calc(100% - 20px)", maxWidth: "calc(100% - 20px)", minWidth: 0 }),
          boxSizing: "border-box",
        },
      };

  return (
    <Frame {...frameProps}>
      <InfoCard
        embedded
        fluid
        fit={!panel}
        minHeight="auto"
        title={SECTIONS.downloads.title}
        icon={SECTIONS.downloads.icon}
        hideTitle={panel}
      >
        <Box
          data-dnd-scroll="true"
          data-fit-scroll={panel ? undefined : ""}
          sx={{
            flex: "1 1 auto",
            height: 0,
            minHeight: 0,
            width: "100%",
            overflow: "auto",
            touchAction: "pan-y",
            ...moduleScrollbarSx,
          }}
        >
        {error ? (
          <Typography variant="body2" color="error.main" sx={{ mb: 1, textAlign: "left" }}>
            {error}
          </Typography>
        ) : null}
        {!configured ? null : downloads.length === 0 ? (
          <QueueEmpty
            icon={<CloudDownloadOutlinedIcon />}
            title="No downloads"
            detail="Search for something to watch and it will download here."
          />
        ) : (
          <>
            <SummaryBar>
              <SummaryStat icon={<SpeedRoundedIcon />} label="Download speed" value={speedLabel(totalSpeed)} />
              <SummaryStat
                icon={<DownloadRoundedIcon />}
                label="Downloading"
                value={`${activeCount} of ${downloads.length}`}
              />
              {waitingCount ? (
                <SummaryStat icon={<QueueRoundedIcon />} label="Waiting" value={String(waitingCount)} />
              ) : null}
            </SummaryBar>
            <Box sx={{ display: "flex", flexDirection: "column", gap: 1 }}>
              {downloads.map((item, index) => {
                const state = downloadState(item);
                const name = releaseName(item.name);
                const pending = busy.startsWith(item.hash);
                const canResume = item.paused || item.stopped;
                const running = item.active && !item.paused && !item.stopped;
                return (
                  <QueueRow
                    key={item.hash || item.name}
                    tone={state.tone}
                    icon={state.icon}
                    title={name.title}
                    detail={name.detail}
                    tags={name.tags}
                    status={<StatusPill tone={state.tone} label={state.label} />}
                    progress={item.active || item.paused || item.stopped || (item.progress || 0) > 0 ? item.progress || 0 : null}
                    stats={
                      (item.progress || 0) > 0 || running
                        ? [`${Math.floor((item.progress || 0) * 100)}%`, ...downloadStats(item)]
                        : [item.size ? bytesToHumanReadable(item.size) : ""]
                    }
                    action={
                      canResume ? (
                        <QueueAction
                          label="Resume"
                          icon={<PlayArrowRoundedIcon fontSize="small" />}
                          disabled={pending}
                          onClick={() => control(item.hash, "resume")}
                        />
                      ) : running ? (
                        <QueueAction
                          label="Pause"
                          icon={<PauseRoundedIcon fontSize="small" />}
                          disabled={pending}
                          onClick={() => control(item.hash, "pause")}
                        />
                      ) : null
                    }
                    menu={
                      <QueueMenu
                        label={`${name.title} actions`}
                        items={[
                          { label: "Move to top", icon: <VerticalAlignTopIcon fontSize="small" />, disabled: index === 0, onClick: () => prioritize(item.hash, "top") },
                          { label: "Download sooner", icon: <ArrowUpwardIcon fontSize="small" />, disabled: index === 0, onClick: () => prioritize(item.hash, "up") },
                          { label: "Download later", icon: <ArrowDownwardIcon fontSize="small" />, disabled: index === downloads.length - 1, onClick: () => prioritize(item.hash, "down") },
                          item.active || item.paused
                            ? { label: "Stop and delete files", icon: <StopRoundedIcon fontSize="small" />, disabled: pending || item.stopped, onClick: () => control(item.hash, "stop") }
                            : null,
                          { label: "Remove", icon: <DeleteOutlineIcon fontSize="small" />, danger: true, disabled: pending, onClick: () => setPendingRemove(item) },
                        ]}
                      />
                    }
                  />
                );
              })}
            </Box>
          </>
        )}
        </Box>
        <Dialog open={Boolean(pendingRemove)} onClose={() => setPendingRemove(null)}>
          <DialogTitle>Remove download</DialogTitle>
          <DialogContent>
            <Typography variant="body2">
              Remove {releaseName(pendingRemove?.name).title || resultName(pendingRemove?.name)} and delete its files?
            </Typography>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setPendingRemove(null)}>Cancel</Button>
            <Button color="error" onClick={confirmRemove}>
              Remove
            </Button>
          </DialogActions>
        </Dialog>
      </InfoCard>
    </Frame>
  );
}
