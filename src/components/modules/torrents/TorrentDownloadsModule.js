import React, { useEffect, useState } from "react";
import {
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  Skeleton,
  Tooltip,
  Typography,
} from "@mui/material";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import PauseRoundedIcon from "@mui/icons-material/PauseRounded";
import PlayArrowRoundedIcon from "@mui/icons-material/PlayArrowRounded";
import StopRoundedIcon from "@mui/icons-material/StopRounded";
import DownloadRoundedIcon from "@mui/icons-material/DownloadRounded";
import ScheduleRoundedIcon from "@mui/icons-material/ScheduleRounded";
import CheckCircleRoundedIcon from "@mui/icons-material/CheckCircleRounded";
import CloudDownloadOutlinedIcon from "@mui/icons-material/CloudDownloadOutlined";
import SpeedRoundedIcon from "@mui/icons-material/SpeedRounded";
import {
  QueueAction,
  QueueEmpty,
  QueueRow,
  SortableQueue,
  SortableQueueItem,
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
import { downloadPaused } from "../../toolbar/activity";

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
  // One that got part of the way and is not downloading now is paused too.
  if (downloadPaused(item)) return { tone: "paused", label: "Paused", icon: <PauseRoundedIcon /> };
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
}) {
  const [downloads, setDownloads] = useState([]);
  // False until the list has been read once, so "No downloads" is only
  // said when that is known.
  const [loaded, setLoaded] = useState(false);
  const [configured, setConfigured] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [pendingRemove, setPendingRemove] = useState(null);
  // The order a row was just dragged to, shown until the device confirms it.
  const [dragOrder, setDragOrder] = useState(null);

  const load = async () => {
    const next = await fetchTorrents();
    setDownloads(next.items);
    setLoaded(true);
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
          setLoaded(true);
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

  const moveBefore = async (hash, before, order) => {
    setError("");
    setDragOrder(order);
    try {
      await prioritizeTorrent(hash, "before", before);
      await load();
    } catch (err) {
      console.error("🧲 could not change download order:", err);
      setError(err?.message || "Could not change the download order");
    } finally {
      setDragOrder(null);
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

  const listed = dragOrder
    ? [...downloads].sort((a, b) => {
        const ai = dragOrder.indexOf(a.hash);
        const bi = dragOrder.indexOf(b.hash);
        return (ai < 0 ? dragOrder.length : ai) - (bi < 0 ? dragOrder.length : bi);
      })
    : downloads;

  // One download runs at a time, so one control at the top starts and
  // pauses it: the one that is running, or the paused one that holds the line.
  const isRunning = (item) => item.active && !item.paused && !item.stopped;
  const current = listed.find(isRunning) || listed.find(downloadPaused) || null;
  const currentRunning = Boolean(current) && isRunning(current);
  const currentName = current ? releaseName(current.name).title || resultName(current.name) : "";

  const totalSpeed = downloads.reduce(
    (sum, item) => sum + (item.active && !item.paused && !item.stopped ? Number(item.speed) || 0 : 0),
    0
  );
  const activeCount = downloads.filter((item) => item.active && !item.paused && !item.stopped).length;

  const customSize = module?.size === "custom" && Number(module.width) > 0;
  const Frame = Module;
  const frameProps = {
        moduleConfig: module,
        online: deviceOnline,
        onDelete: () => onDelete?.(module.key),
        onResize: (size) => onUpdate?.(module.key, resizedModule(size)),
        onToggleWide: () => onUpdate?.(module.key, { maximized: !module.maximized }),
        playback: downloads.some((item) => item.active && !item.paused)
          ? "playing"
          : downloads.some(downloadPaused)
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
        fit
        minHeight="auto"
        title={SECTIONS.downloads.title}
        icon={SECTIONS.downloads.icon}
      >
        <Box
          data-dnd-scroll="true"
          data-fit-scroll=""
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
        {!loaded ? (
          <Box sx={{ display: "flex", flexDirection: "column", gap: 1 }} aria-label="Loading downloads">
            <Skeleton variant="rounded" height={68} sx={{ borderRadius: 2, mb: 1 }} />
            {[0, 1, 2].map((key) => (
              <Skeleton key={key} variant="rounded" height={104} sx={{ borderRadius: 2 }} />
            ))}
          </Box>
        ) : !configured ? null : downloads.length === 0 ? (
          <QueueEmpty
            icon={<CloudDownloadOutlinedIcon />}
            title="No downloads"
            detail="Search for something to watch and it will download here."
          />
        ) : (
          <>
            <SummaryBar
              sticky
              action={
                current ? (
                  <Tooltip title={`${currentRunning ? "Pause" : "Resume"} ${currentName}`}>
                    <span>
                      <IconButton
                        aria-label={`${currentRunning ? "Pause" : "Resume"} ${currentName}`}
                        disabled={busy.startsWith(current.hash)}
                        onClick={() => control(current.hash, currentRunning ? "pause" : "resume")}
                        sx={{
                          width: 44,
                          height: 44,
                          color: "#000",
                          bgcolor: "primary.main",
                          "&:hover": { bgcolor: "primary.light" },
                          "&.Mui-disabled": { bgcolor: "rgba(255,255,255,0.2)", color: "rgba(0,0,0,0.4)" },
                          "& svg": { fontSize: 28 },
                        }}
                      >
                        {currentRunning ? <PauseRoundedIcon /> : <PlayArrowRoundedIcon />}
                      </IconButton>
                    </span>
                  </Tooltip>
                ) : null
              }
            >
              <SummaryStat
                icon={<DownloadRoundedIcon />}
                label="Downloading"
                value={`${activeCount} of ${downloads.length}`}
              />
              <SummaryStat icon={<SpeedRoundedIcon />} label="Download speed" value={speedLabel(totalSpeed)} />
            </SummaryBar>
            <Box sx={{ display: "flex", flexDirection: "column", gap: 1 }}>
              <SortableQueue ids={listed.map((item) => item.hash)} onMove={moveBefore}>
              {listed.map((item) => {
                const state = downloadState(item);
                const name = releaseName(item.name);
                const pending = busy.startsWith(item.hash);
                const running = isRunning(item);
                return (
                  <SortableQueueItem key={item.hash || item.name} id={item.hash} label={name.title}>
                    {(grip) => (
                  <QueueRow
                    grip={listed.length > 1 ? grip : null}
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
                      <>
                        {item.stopped ? (
                          <QueueAction
                            label="Start again"
                            icon={<PlayArrowRoundedIcon fontSize="small" />}
                            disabled={pending}
                            onClick={() => control(item.hash, "resume")}
                          />
                        ) : item.active || downloadPaused(item) ? (
                          <QueueAction
                            label="Stop and delete what has downloaded"
                            icon={<StopRoundedIcon fontSize="small" />}
                            disabled={pending}
                            onClick={() => control(item.hash, "stop")}
                          />
                        ) : null}
                        <QueueAction
                          danger
                          label="Delete"
                          icon={<DeleteOutlineIcon fontSize="small" />}
                          disabled={pending}
                          onClick={() => setPendingRemove(item)}
                        />
                      </>
                    }
                  />
                    )}
                  </SortableQueueItem>
                );
              })}
              </SortableQueue>
            </Box>
          </>
        )}
        </Box>
        <Dialog open={Boolean(pendingRemove)} onClose={() => setPendingRemove(null)}>
          <DialogTitle>Delete this download?</DialogTitle>
          <DialogContent>
            <Typography variant="body2">
              {releaseName(pendingRemove?.name).title || resultName(pendingRemove?.name)} leaves the list, and what
              has downloaded so far is deleted too.
            </Typography>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setPendingRemove(null)}>Keep it</Button>
            <Button color="error" onClick={confirmRemove}>
              Delete
            </Button>
          </DialogActions>
        </Dialog>
      </InfoCard>
    </Frame>
  );
}
