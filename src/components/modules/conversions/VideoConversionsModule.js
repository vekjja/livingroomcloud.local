import React, { useEffect, useState } from "react";
import { Box, Skeleton, Typography } from "@mui/material";
import ArrowDownwardIcon from "@mui/icons-material/ArrowDownward";
import ArrowUpwardIcon from "@mui/icons-material/ArrowUpward";
import VerticalAlignTopIcon from "@mui/icons-material/VerticalAlignTop";
import AutorenewRoundedIcon from "@mui/icons-material/AutorenewRounded";
import PauseRoundedIcon from "@mui/icons-material/PauseRounded";
import PlayArrowRoundedIcon from "@mui/icons-material/PlayArrowRounded";
import ReplayRoundedIcon from "@mui/icons-material/ReplayRounded";
import ScheduleRoundedIcon from "@mui/icons-material/ScheduleRounded";
import DownloadingRoundedIcon from "@mui/icons-material/DownloadingRounded";
import ErrorOutlineRoundedIcon from "@mui/icons-material/ErrorOutlineRounded";
import TaskAltRoundedIcon from "@mui/icons-material/TaskAltRounded";
import {
  QueueAction,
  QueueEmpty,
  QueueLine,
  QueueMenu,
  QueueRow,
  QueueSection,
  SortableQueue,
  SortableQueueItem,
  StatusPill,
} from "../../common/QueueRow";
import { releaseName } from "../../../utils/releaseName";
import Module from "../Module";
import InfoCard from "../../common/InfoCard";
import { SECTIONS } from "../../common/SectionTitle";
import { moduleScrollbarSx, resizedModule } from "../moduleConfig";
import { fetchVideos, friendlyChanges, pauseVideo, prioritizeVideo, resumeVideo, retryVideo } from "../../../utils/videoLibrary";
import { conversionActivity, isConversion } from "../../toolbar/activity";
import { bytesToHumanReadable } from "../../../utils/format";

const BUSY_MS = 2000;
const IDLE_MS = 15000;

function label(item) {
  return String(item.path || item.name).replace(/^\/[^/]+\//, "");
}

function queueRank(status) {
  if (status === "converting" || status === "paused" || status === "queued") {
    return 0;
  }
  if (status === "failed") return 1;
  return 2;
}

// An unset order is last, matching the server. Treating it as 0 put a
// waiting file above the one being converted and made "sooner" a no-op.
function orderKey(item) {
  const n = Number(item.order) || 0;
  return n > 0 ? n : Number.MAX_SAFE_INTEGER;
}

function byQueue(a, b) {
  const rank = queueRank(a.status) - queueRank(b.status);
  if (rank) return rank;
  const order = orderKey(a) - orderKey(b);
  if (order) return order;
  return label(a).localeCompare(label(b));
}

function conversionState(item) {
  const percent = Math.round((item.progress || 0) * 100);
  if (item.status === "converting") {
    return {
      tone: "active",
      label: percent >= 99 ? "Finishing" : "Converting",
      icon: <AutorenewRoundedIcon sx={{ animation: "queueSpin 2.4s linear infinite", "@keyframes queueSpin": { to: { transform: "rotate(360deg)" } } }} />,
    };
  }
  if (item.status === "paused") return { tone: "paused", label: "Paused", icon: <PauseRoundedIcon /> };
  if (item.status === "failed") {
    return { tone: "failed", label: item.filing ? "Not added" : "Failed", icon: <ErrorOutlineRoundedIcon /> };
  }
  if (item.status === "copying") return { tone: "waiting", label: "Waiting for download", icon: <DownloadingRoundedIcon /> };
  return { tone: "waiting", label: "In line", icon: <ScheduleRoundedIcon /> };
}

function ConversionRow({ item, place, last, onRetry, onPause, onResume, onPriority, grip = null }) {
  const state = conversionState(item);
  const name = releaseName(item.path || item.name);
  const working = item.status === "converting" || item.status === "paused";
  const inLine = place != null;
  const percent = Math.round((item.progress || 0) * 100);
  // A video that could not be filed was never going to be changed.
  const changes = item.filing ? [] : friendlyChanges(item.changes);
  const menu = inLine ? (
    <QueueMenu
      label={`${name.title} actions`}
      items={[
        { label: "Move to top", icon: <VerticalAlignTopIcon fontSize="small" />, disabled: place === 0, onClick: () => onPriority("top") },
        { label: "Convert sooner", icon: <ArrowUpwardIcon fontSize="small" />, disabled: place === 0, onClick: () => onPriority("up") },
        { label: "Convert later", icon: <ArrowDownwardIcon fontSize="small" />, disabled: last, onClick: () => onPriority("down") },
      ]}
    />
  ) : null;
  if (!working && item.status !== "failed") {
    const caption = [
      inLine ? `#${place + 1}` : "",
      state.label,
      item.status === "copying" ? `${bytesToHumanReadable(item.size || 0)} so far` : "",
    ]
      .filter(Boolean)
      .join(" · ");
    return <QueueLine grip={grip} icon={state.icon} tone={state.tone} title={name.title} detail={name.detail} caption={caption} menu={menu} />;
  }
  const stats = working
    ? [`${percent}%`, ...changes]
    : item.status === "copying"
    ? [`${bytesToHumanReadable(item.size || 0)} so far`]
    : changes.length
    ? changes
    : null;
  return (
    <QueueRow
      tone={state.tone}
      icon={state.icon}
      title={name.title}
      detail={name.detail}
      tags={name.tags}
      status={<StatusPill tone={state.tone} label={state.label} />}
      progress={working ? item.progress || 0 : null}
      stats={stats}
      note={
        item.status !== "failed"
          ? ""
          : item.error || (item.filing ? "This one couldn't be moved into the library" : "This one wouldn't convert")
      }
      action={
        item.status === "failed" ? (
          <QueueAction label="Retry" icon={<ReplayRoundedIcon fontSize="small" />} onClick={onRetry} />
        ) : item.status === "paused" ? (
          <QueueAction label="Resume" icon={<PlayArrowRoundedIcon fontSize="small" />} onClick={onResume} />
        ) : item.status === "converting" ? (
          <QueueAction label="Pause" icon={<PauseRoundedIcon fontSize="small" />} onClick={onPause} />
        ) : null
      }
      menu={menu}
    />
  );
}

export default function VideoConversionsModule({
  module,
  deviceOnline = true,
  onDelete,
  onUpdate,
}) {
  const [items, setItems] = useState(null);
  const [ffmpeg, setFfmpeg] = useState(true);
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0);
  // The order a row was just dragged to, shown until the device confirms it.
  const [dragOrder, setDragOrder] = useState(null);

  // Only what was asked to be converted is a conversion. A download that is
  // still arriving, and a video that is only being filed in the library,
  // are the library's business.
  const pending = (items || []).filter(isConversion).sort(byQueue);
  const line = pending.filter((item) => ["queued", "converting", "paused"].includes(item.status));
  const linePlace = new Map(line.map((item, index) => [item.path, index]));
  const busy = pending.some((item) => ["converting", "paused", "queued"].includes(item.status));
  // A video that could not be put in the library is not a conversion, but
  // this is where it can be seen and tried again.
  const stuck = (items || []).filter((item) => item.filing && item.status === "failed").sort(byQueue);

  useEffect(() => {
    if (!deviceOnline) return undefined;
    let cancelled = false;
    const load = async () => {
      try {
        const next = await fetchVideos();
        if (cancelled) return;
        setItems(next.items);
        setFfmpeg(next.ffmpeg);
        setError("");
      } catch (err) {
        if (cancelled) return;
        console.warn("🎬 Could not load the conversion queue:", err?.message || err);
        setError(err?.message || "Could not list videos");
      }
    };
    load();
    const timer = setInterval(load, busy ? BUSY_MS : IDLE_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [deviceOnline, busy, tick]);

  const handleControl = async (path, action) => {
    try {
      if (action === "pause") await pauseVideo(path);
      else await resumeVideo(path);
      console.log(action === "pause" ? "🎬 Paused conversion:" : "🎬 Resumed conversion:", path);
    } catch (err) {
      console.error("🎬 Could not", action, "conversion:", path, err);
      setError(err?.message || `Could not ${action}`);
    }
    setTick((n) => n + 1);
  };

  const handleRetry = async (path) => {
    try {
      await retryVideo(path);
      console.log("🎬 Retrying conversion:", path);
    } catch (err) {
      console.error("🎬 Retry failed:", path, err);
      setError(err?.message || "Could not retry");
    }
    setTick((n) => n + 1);
  };

  const handlePriority = async (path, direction) => {
    try {
      await prioritizeVideo(path, direction);
    } catch (err) {
      console.error("🎬 Could not change conversion order:", path, err);
      setError(err?.message || "Could not change the conversion order");
    }
    setTick((n) => n + 1);
  };

  const handleMove = async (path, before, order) => {
    setDragOrder(order);
    try {
      await prioritizeVideo(path, "before", before);
      const next = await fetchVideos();
      setItems(next.items);
    } catch (err) {
      console.error("🎬 Could not change conversion order:", path, err);
      setError(err?.message || "Could not change the conversion order");
    } finally {
      setDragOrder(null);
    }
  };

  const customSize = module?.size === "custom" && Number(module.width) > 0;

  const working = pending.filter((item) => item.status === "converting" || item.status === "paused");
  const queued = pending.filter((item) => item.status === "queued");
  const waiting = dragOrder
    ? [...queued].sort((a, b) => {
        const ai = dragOrder.indexOf(a.path);
        const bi = dragOrder.indexOf(b.path);
        return (ai < 0 ? dragOrder.length : ai) - (bi < 0 ? dragOrder.length : bi);
      })
    : queued;
  const failed = pending.filter((item) => item.status === "failed");
  const row = (item, grip = null) => (
    <ConversionRow
      key={item.path}
      grip={grip}
      item={item}
      place={linePlace.get(item.path)}
      last={linePlace.get(item.path) === line.length - 1}
      onRetry={() => handleRetry(item.path)}
      onPause={() => handleControl(item.path, "pause")}
      onResume={() => handleControl(item.path, "resume")}
      onPriority={(direction) => handlePriority(item.path, direction)}
    />
  );

  const queue = pending.length + stuck.length > 0 ? (
    <Box
      data-dnd-scroll="true"
      sx={{
        flex: "1 1 auto",
        height: 0,
        minHeight: 0,
        overflow: "auto",
        touchAction: "pan-y",
        pr: 0.5,
        ...moduleScrollbarSx,
      }}
    >
      {working.length ? <QueueSection label="Converting">{working.map((item) => row(item))}</QueueSection> : null}
      {waiting.length ? (
        <QueueSection label="Up next" count={waiting.length} gap={0.5}>
          <SortableQueue ids={waiting.map((item) => item.path)} onMove={handleMove}>
            {waiting.map((item) => (
              <SortableQueueItem key={item.path} id={item.path} label={releaseName(item.path || item.name).title}>
                {(grip) => row(item, waiting.length > 1 ? grip : null)}
              </SortableQueueItem>
            ))}
          </SortableQueue>
        </QueueSection>
      ) : null}
      {failed.length ? <QueueSection label="Failed" count={failed.length}>{failed.map((item) => row(item))}</QueueSection> : null}
      {stuck.length ? (
        <QueueSection label="Couldn't be added to the library" count={stuck.length}>
          {stuck.map((item) => row(item))}
        </QueueSection>
      ) : null}
    </Box>
  ) : null;

  const Frame = Module;
  const frameProps = {
        moduleConfig: module,
        online: deviceOnline,
        onDelete: () => onDelete(module.key),
        onResize: (size) => onUpdate?.(module.key, resizedModule(size)),
        onToggleWide: () => onUpdate?.(module.key, { maximized: !module.maximized }),
        playback:
          conversionActivity(items) === "processing"
            ? "playing"
            : conversionActivity(items) === "paused"
            ? "paused"
            : undefined,
        sx: {
          ...(customSize
            ? null
            : { width: "calc(100% - 20px)", maxWidth: "calc(100% - 20px)", minWidth: 0 }),
          ...(module?.size === "custom" && Number(module.height) > 0
            ? null
            : {
                height: "calc(100% - 20px)",
                maxHeight: "calc(100% - 20px)",
                minHeight: 0,
              }),
          overflow: "hidden",
          boxSizing: "border-box",
        },
      };

  return (
    <Frame {...frameProps}>
      <InfoCard
        embedded
        fluid
        minHeight="auto"
        title={SECTIONS.conversions.title}
        icon={SECTIONS.conversions.icon}
        headerActions={
          pending.length ? (
            <Typography component="span" sx={{ fontSize: "0.75rem", color: "text.secondary", whiteSpace: "nowrap" }}>
              {pending.length} left
            </Typography>
          ) : null
        }
      >
        <Box
          sx={{
            display: "flex",
            flexDirection: "column",
            gap: 1,
            flex: "1 1 auto",
            height: "100%",
            minHeight: 0,
            width: "100%",
            overflow: "hidden",
          }}
        >
          {items === null && !error ? (
            <Box sx={{ display: "flex", flexDirection: "column", gap: 1 }}>
              {[0, 1, 2].map((key) => (
                <Skeleton key={key} variant="rounded" height={84} sx={{ borderRadius: 2 }} />
              ))}
            </Box>
          ) : (
            <>
              {error ? (
                <Typography variant="body2" color="error.main" sx={{ textAlign: "left" }}>
                  {error}
                </Typography>
              ) : null}
              {!ffmpeg ? (
                <Typography variant="body2" color="warning.main" sx={{ textAlign: "left" }}>
                  ffmpeg isn't installed on the device yet, so these videos are stuck as they are.
                </Typography>
              ) : null}
              {pending.length + stuck.length === 0 ? (
                <QueueEmpty
                  icon={<TaskAltRoundedIcon />}
                  title="All caught up"
                  detail="Nothing waiting. Ask for a video to be converted, from the player or the library, and it lines up here."
                />
              ) : null}
              {queue}
            </>
          )}
        </Box>
      </InfoCard>
    </Frame>
  );
}
