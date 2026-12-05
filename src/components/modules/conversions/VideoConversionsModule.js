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
  StatusPill,
} from "../../common/QueueRow";
import { releaseName } from "../../../utils/releaseName";
import Module from "../Module";
import InfoCard from "../../common/InfoCard";
import { SECTIONS } from "../../common/SectionTitle";
import { moduleScrollbarSx, resizedModule } from "../moduleConfig";
import { fetchVideos, friendlyChanges, pauseVideo, prioritizeVideo, resumeVideo, retryVideo } from "../../../utils/videoLibrary";
import { conversionActivity } from "../../toolbar/activity";
import { bytesToHumanReadable } from "../../../utils/format";

const BUSY_MS = 2000;
const IDLE_MS = 15000;

function label(item) {
  return String(item.path || item.name).replace(/^\/[^/]+\//, "");
}

function queueRank(status) {
  if (
    status === "converting" ||
    status === "paused" ||
    status === "queued" ||
    status === "copying"
  ) {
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
  if (item.status === "failed") return { tone: "failed", label: "Failed", icon: <ErrorOutlineRoundedIcon /> };
  if (item.status === "copying") return { tone: "waiting", label: "Waiting for download", icon: <DownloadingRoundedIcon /> };
  return { tone: "waiting", label: "In line", icon: <ScheduleRoundedIcon /> };
}

function ConversionRow({ item, place, last, onRetry, onPause, onResume, onPriority }) {
  const state = conversionState(item);
  const name = releaseName(item.path || item.name);
  const working = item.status === "converting" || item.status === "paused";
  const inLine = place != null;
  const percent = Math.round((item.progress || 0) * 100);
  const changes = friendlyChanges(item.changes);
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
    return <QueueLine icon={state.icon} tone={state.tone} title={name.title} detail={name.detail} caption={caption} menu={menu} />;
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
      note={item.status === "failed" ? item.error || "This one wouldn't convert" : ""}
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
  panel = false,
}) {
  const [items, setItems] = useState(null);
  const [ffmpeg, setFfmpeg] = useState(true);
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0);

  const pending = (items || []).filter((item) => item.status !== "ready").sort(byQueue);
  const line = pending.filter((item) =>
    ["queued", "converting", "paused", "copying"].includes(item.status)
  );
  const linePlace = new Map(line.map((item, index) => [item.path, index]));
  const busy = pending.some((item) =>
    ["converting", "paused", "queued", "copying"].includes(item.status)
  );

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

  const customSize = module?.size === "custom" && Number(module.width) > 0;

  const working = pending.filter((item) => item.status === "converting" || item.status === "paused");
  const waiting = pending.filter((item) => item.status === "queued" || item.status === "copying");
  const failed = pending.filter((item) => item.status === "failed");
  const row = (item) => (
    <ConversionRow
      key={item.path}
      item={item}
      place={linePlace.get(item.path)}
      last={linePlace.get(item.path) === line.length - 1}
      onRetry={() => handleRetry(item.path)}
      onPause={() => handleControl(item.path, "pause")}
      onResume={() => handleControl(item.path, "resume")}
      onPriority={(direction) => handlePriority(item.path, direction)}
    />
  );

  const queue = pending.length > 0 ? (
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
      {working.length ? <QueueSection label="Converting">{working.map(row)}</QueueSection> : null}
      {waiting.length ? (
        <QueueSection label="Up next" count={waiting.length} gap={0.5}>
          {waiting.map(row)}
        </QueueSection>
      ) : null}
      {failed.length ? <QueueSection label="Failed" count={failed.length}>{failed.map(row)}</QueueSection> : null}
    </Box>
  ) : null;

  const Frame = panel ? Box : Module;
  const frameProps = panel
    ? { sx: { display: "flex", flexDirection: "column", minHeight: 0, height: "100%", overflow: "hidden" } }
    : {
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
        hideTitle={panel}
        headerActions={
          pending.length && !panel ? (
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
              {pending.length === 0 ? (
                <QueueEmpty
                  icon={<TaskAltRoundedIcon />}
                  title="All caught up"
                  detail="Videos that need a touch-up for browsers show up here while they convert."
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
