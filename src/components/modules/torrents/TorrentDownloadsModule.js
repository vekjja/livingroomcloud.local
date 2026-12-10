import React, { useState } from "react";
import {
  Box,
  LinearProgress,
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
  QueueRow,
  SortableQueue,
  SortableQueueItem,
  StatusPill,
  SummaryBar,
  SummaryStat,
  inOrder,
} from "../../common/QueueRow";
import { releaseName } from "../../../utils/releaseName";
import Module from "../Module";
import { fileKind } from "../files/fileKinds";
import { EmptyState, labelSx, scrollbarSx } from "../../common/controls";
import Prompt from "../../common/Prompt";
import { bytesToHumanReadable } from "../../../utils/format";
import { useLive, usePoll } from "../../../utils/live";
import { useIsAdmin } from "../../../utils/access";
import { controlTorrent, fetchTorrentFiles, liveTorrents, prioritizeTorrent } from "../../../utils/torrents";
import { downloadPaused, downloadRunning } from "../../toolbar/activity";

// What a download is called in a sentence.
const titleOf = (item) => releaseName(item.name).title;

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
  if (downloadRunning(item)) {
    parts.push(speedLabel(item.speed));
    const eta = formatEta(item.eta);
    if (eta) parts.push(`${eta} left`);
  }
  return parts;
}

// The name a file is shown by. An episode reads as "S1 · E3 · Its Title";
// anything else keeps its own name, without the folders it sits in.
function fileLabel(path) {
  const base = String(path || "").split("/").pop() || "";
  if (fileKind(base).kind === "video") {
    const name = releaseName(base);
    if (name.detail) return name.detail;
  }
  return base;
}

function FileLine({ file }) {
  const done = file.progress >= 1;
  const percent = Math.floor(Math.max(0, Math.min(1, file.progress || 0)) * 100);
  // One that has finished is in the library while the rest carry on. A file
  // still waiting for its turn is from when videos came one at a time, and
  // starts within seconds.
  const state = file.saved
    ? "In your library"
    : file.waiting && !done
      ? "Up next"
      : file.skipped && !done
        ? "Left out"
        : done
          ? "Done"
          : `${percent}%`;
  return (
    <Box sx={{ py: 0.75, opacity: file.skipped && !done ? 0.5 : 1 }}>
      <Box sx={{ display: "flex", alignItems: "baseline", gap: 1 }}>
        <Typography
          title={String(file.name || "").split("/").pop()}
          sx={{ flex: "1 1 auto", minWidth: 0, fontSize: "0.8125rem", lineHeight: 1.3, overflowWrap: "anywhere" }}
        >
          {fileLabel(file.name)}
        </Typography>
        <Typography
          sx={{
            flex: "0 0 auto",
            fontSize: "0.75rem",
            fontVariantNumeric: "tabular-nums",
            color: done ? "success.main" : "text.secondary",
            whiteSpace: "nowrap",
          }}
        >
          {bytesToHumanReadable(file.size || 0)} · {state}
        </Typography>
      </Box>
      {file.skipped && !done ? null : (
        <LinearProgress
          variant="determinate"
          value={done ? 100 : percent}
          sx={{
            mt: 0.5,
            height: 3,
            borderRadius: 2,
            bgcolor: "rgba(255,255,255,0.08)",
            "& .MuiLinearProgress-bar": { borderRadius: 2, bgcolor: done ? "success.main" : "primary.main" },
          }}
        />
      )}
    </Box>
  );
}

// DownloadFiles is what an opened download shows: each of its files and how
// far along it is. It is read again every few seconds while it is open.
function DownloadFiles({ hash, running }) {
  const [files, setFiles] = useState(null);
  const [error, setError] = useState("");

  usePoll(() => fetchTorrentFiles(hash), {
    key: hash,
    every: running ? 3000 : 15000,
    onData: (next) => {
      setFiles(next);
      setError("");
    },
    onError: (err) => setError(err.message),
  });

  const frameSx = { mt: 1.25, pt: 1, borderTop: "1px solid rgba(255,255,255,0.08)" };
  if (!files) {
    return (
      <Box sx={frameSx}>
        {error ? (
          <Typography sx={{ fontSize: "0.75rem", color: "error.main" }}>{error}</Typography>
        ) : (
          [0, 1, 2].map((key) => <Skeleton key={key} variant="text" height={28} />)
        )}
      </Box>
    );
  }
  if (files.length === 0) {
    return (
      <Box sx={frameSx}>
        <Typography sx={{ fontSize: "0.8125rem", color: "text.secondary" }}>
          Still finding out what's inside. The files show up once the download gets going.
        </Typography>
      </Box>
    );
  }
  const wanted = files.filter((file) => !file.skipped || file.progress >= 1);
  const done = wanted.filter((file) => file.progress >= 1).length;
  return (
    <Box sx={frameSx}>
      <Typography sx={labelSx}>
        {wanted.length === 1 ? "1 file" : `${done} of ${wanted.length} files done`}
      </Typography>
      <Box
        sx={{
          mt: 0.25,
          maxHeight: 280,
          overflowY: "auto",
          overscrollBehavior: "contain",
          pr: 0.5,
          ...scrollbarSx,
          "& > * + *": { borderTop: "1px solid rgba(255,255,255,0.05)" },
        }}
      >
        {files.map((file, index) => (
          <FileLine key={`${index}:${file.name}`} file={file} />
        ))}
      </Box>
    </Box>
  );
}

/** The Downloads window: what is downloading, and what is in line for it. */
export default function TorrentDownloadsModule({ module, deviceOnline }) {
  // A downloader sees what is downloading. Pausing, stopping, deleting and
  // changing the order are an admin's.
  const isAdmin = useIsAdmin();
  // Null until the list has been read once, so "No downloads" is only said
  // when that is known.
  const [list, setList] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [pendingRemove, setPendingRemove] = useState(null);
  // The order a row was just dragged to, shown until the device confirms it.
  const [dragOrder, setDragOrder] = useState(null);
  // The download whose files are showing. One is open at a time.
  const [openHash, setOpenHash] = useState("");

  const downloads = list?.items || [];
  useLive(liveTorrents, {
    every: downloads.length ? 2000 : 10000,
    enabled: deviceOnline,
    onData: (next) => {
      setList(next);
      setError(next.configured ? "" : next.error || "qBittorrent is not configured");
    },
    onError: (err) => {
      setList((known) => known || { configured: true, items: [] });
      setError(err.message);
    },
  });

  // change does something to the downloads, and shows what came of it.
  const change = async (work) => {
    setError("");
    try {
      await work();
      await liveTorrents.refresh();
    } catch (err) {
      console.error("🧲 could not change the downloads:", err);
      setError(err.message);
    }
  };

  const moveBefore = async (hash, before, order) => {
    setDragOrder(order);
    await change(() => prioritizeTorrent(hash, "before", before));
    setDragOrder(null);
  };

  const control = async (hash, action) => {
    setBusy(hash);
    await change(() => controlTorrent(hash, action));
    setBusy("");
  };

  const confirmRemove = () => {
    setPendingRemove(null);
    control(pendingRemove.hash, "remove");
  };

  const listed = inOrder(downloads, dragOrder, (item) => item.hash);
  const active = downloads.filter(downloadRunning);

  // One download runs at a time, so one control at the top starts and
  // pauses it: the one that is running, or the paused one that holds the line.
  // With nothing running or paused it starts the first one in line.
  const current =
    listed.find(downloadRunning) || listed.find(downloadPaused) || listed.find((item) => !item.stopped) || null;
  const currentRunning = Boolean(current) && downloadRunning(current);
  const currentLabel = current
    ? `${currentRunning ? "Pause" : downloadPaused(current) ? "Resume" : "Start"} ${titleOf(current)}`
    : "";
  const totalSpeed = active.reduce((sum, item) => sum + (Number(item.speed) || 0), 0);
  const playback = active.length ? "playing" : downloads.some(downloadPaused) ? "paused" : undefined;

  return (
    <Module module={module} online={deviceOnline} playback={playback}>
      <Box sx={{ flex: "1 1 auto", minHeight: 0, overflowY: "auto", ...scrollbarSx }}>
        {error ? (
          <Typography variant="body2" color="error.main" sx={{ mb: 1 }}>
            {error}
          </Typography>
        ) : null}
        {!list ? (
          <Box sx={{ display: "flex", flexDirection: "column", gap: 1 }} aria-label="Loading downloads">
            <Skeleton variant="rounded" height={68} sx={{ borderRadius: 2, mb: 1 }} />
            {[0, 1, 2].map((key) => (
              <Skeleton key={key} variant="rounded" height={104} sx={{ borderRadius: 2 }} />
            ))}
          </Box>
        ) : !list.configured ? null : downloads.length === 0 ? (
          <EmptyState
            icon={CloudDownloadOutlinedIcon}
            title="No downloads"
            detail="Search for something to watch and it will download here."
          />
        ) : (
          <>
            <SummaryBar
              sticky
              action={
                current && isAdmin ? (
                  <Tooltip title={currentLabel}>
                    <span>
                      <IconButton
                        aria-label={currentLabel}
                        disabled={busy === current.hash}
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
              <SummaryStat icon={<SpeedRoundedIcon />} label="Download speed" value={speedLabel(totalSpeed)} />
            </SummaryBar>
            <Box sx={{ display: "flex", flexDirection: "column", gap: 1 }}>
              <SortableQueue ids={listed.map((item) => item.hash)} onMove={moveBefore}>
              {listed.map((item) => {
                const state = downloadState(item);
                const name = releaseName(item.name);
                const pending = busy === item.hash;
                const running = downloadRunning(item);
                return (
                  <SortableQueueItem key={item.hash} id={item.hash} label={name.title}>
                    {(grip) => (
                  <QueueRow
                    grip={isAdmin && listed.length > 1 ? grip : null}
                    expanded={openHash === item.hash}
                    onToggle={() => setOpenHash((open) => (open === item.hash ? "" : item.hash))}
                    expandLabel="files"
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
                      !isAdmin ? null : (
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
                      )
                    }
                  >
                    <DownloadFiles hash={item.hash} running={running} />
                  </QueueRow>
                    )}
                  </SortableQueueItem>
                );
              })}
              </SortableQueue>
            </Box>
          </>
        )}
        </Box>
        <Prompt
          open={Boolean(pendingRemove)}
          danger
          icon={DeleteOutlineIcon}
          title="Delete this download?"
          detail={`${pendingRemove ? titleOf(pendingRemove) : "It"} leaves the list, and what hasn't finished downloading is deleted too. Videos that already finished stay in your library.`}
          onClose={() => setPendingRemove(null)}
          cancel="Keep it"
          go="Delete"
          onGo={confirmRemove}
        />
    </Module>
  );
}
