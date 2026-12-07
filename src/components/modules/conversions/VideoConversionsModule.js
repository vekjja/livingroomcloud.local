import React, { useMemo, useState } from "react";
import { Box, Skeleton, Typography } from "@mui/material";
import ArrowDownwardIcon from "@mui/icons-material/ArrowDownward";
import ArrowUpwardIcon from "@mui/icons-material/ArrowUpward";
import VerticalAlignTopIcon from "@mui/icons-material/VerticalAlignTop";
import AutorenewRoundedIcon from "@mui/icons-material/AutorenewRounded";
import PauseRoundedIcon from "@mui/icons-material/PauseRounded";
import PlayArrowRoundedIcon from "@mui/icons-material/PlayArrowRounded";
import ReplayRoundedIcon from "@mui/icons-material/ReplayRounded";
import ScheduleRoundedIcon from "@mui/icons-material/ScheduleRounded";
import ErrorOutlineRoundedIcon from "@mui/icons-material/ErrorOutlineRounded";
import TaskAltRoundedIcon from "@mui/icons-material/TaskAltRounded";
import {
  QueueAction,
  QueueLine,
  QueueMenu,
  QueueRow,
  QueueSection,
  SortableQueue,
  SortableQueueItem,
  StatusPill,
  inOrder,
} from "../../common/QueueRow";
import { releaseName } from "../../../utils/releaseName";
import Module from "../Module";
import { EmptyState, scrollbarSx } from "../../common/controls";
import { useLive } from "../../../utils/live";
import { friendlyChanges, liveVideos, pauseVideo, prioritizeVideo, resumeVideo, retryVideo } from "../../../utils/videoLibrary";
import { conversionActivity, isConversion } from "../../toolbar/activity";

const BUSY_MS = 2000;
const IDLE_MS = 15000;
const NO_ITEMS = [];

function label(item) {
  return String(item.path || item.name).replace(/^\/[^/]+\//, "");
}

// An unset order is last, matching the server. Treating it as 0 put a
// waiting file above the one being converted and made "sooner" a no-op.
const orderKey = (item) => (Number(item.order) > 0 ? Number(item.order) : Infinity);

function byQueue(a, b) {
  const first = orderKey(a);
  const second = orderKey(b);
  return first === second ? label(a).localeCompare(label(b)) : first - second;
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
    const caption = [inLine ? `#${place + 1}` : "", state.label].filter(Boolean).join(" · ");
    return <QueueLine grip={grip} icon={state.icon} tone={state.tone} title={name.title} detail={name.detail} caption={caption} menu={menu} />;
  }
  const stats = working ? [`${percent}%`, ...changes] : changes.length ? changes : null;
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

// The queue, by what its rows are doing. Only what was asked to be converted
// is a conversion: a download that is still arriving, and a video that is
// only being filed in the library, are the library's business. One that could
// not be filed is `stuck`, as this is where it can be seen and tried again.
function sortQueue(items) {
  const queue = { working: [], queued: [], failed: [], stuck: [] };
  for (const item of items) {
    if (item.filing && item.status === "failed") queue.stuck.push(item);
    if (!isConversion(item)) continue;
    if (item.status === "failed") queue.failed.push(item);
    else if (item.status === "queued") queue.queued.push(item);
    else queue.working.push(item);
  }
  Object.values(queue).forEach((rows) => rows.sort(byQueue));
  return queue;
}

/** The Conversions window: the videos being made ready for a browser. */
export default function VideoConversionsModule({ module, deviceOnline }) {
  const [list, setList] = useState(null);
  const [error, setError] = useState("");
  // The order a row was just dragged to, shown until the device confirms it.
  const [dragOrder, setDragOrder] = useState(null);

  const items = list?.items || NO_ITEMS;
  const { working, queued, failed, stuck } = useMemo(() => sortQueue(items), [items]);
  const line = [...working, ...queued].sort(byQueue);
  const linePlace = new Map(line.map((item, index) => [item.path, index]));
  const left = line.length + failed.length;

  useLive(liveVideos, {
    every: line.length ? BUSY_MS : IDLE_MS,
    enabled: deviceOnline,
    onData: (next) => {
      setList(next);
      setError("");
    },
    onError: (err) => setError(err.message),
  });

  // change does something to the queue, and shows what came of it.
  const change = async (work) => {
    let failure = "";
    try {
      await work();
    } catch (err) {
      console.error("🎬 Could not change the conversions:", err);
      failure = err.message;
    }
    await liveVideos.refresh().catch(() => {});
    if (failure) setError(failure);
  };

  const handleMove = async (path, before, order) => {
    setDragOrder(order);
    await change(() => prioritizeVideo(path, "before", before));
    setDragOrder(null);
  };

  const waiting = inOrder(queued, dragOrder, (item) => item.path);
  const row = (item, grip = null) => (
    <ConversionRow
      key={item.path}
      grip={grip}
      item={item}
      place={linePlace.get(item.path)}
      last={linePlace.get(item.path) === line.length - 1}
      onRetry={() => change(() => retryVideo(item.path))}
      onPause={() => change(() => pauseVideo(item.path))}
      onResume={() => change(() => resumeVideo(item.path))}
      onPriority={(direction) => change(() => prioritizeVideo(item.path, direction))}
    />
  );

  const activity = conversionActivity(items);

  return (
    <Module
      module={module}
      online={deviceOnline}
      playback={activity === "processing" ? "playing" : activity || undefined}
      headerActions={
        left ? (
          <Typography component="span" sx={{ fontSize: "0.75rem", color: "text.secondary", whiteSpace: "nowrap" }}>
            {left} left
          </Typography>
        ) : null
      }
      bodySx={{ gap: 1 }}
    >
      {error ? (
        <Typography variant="body2" color="error.main">
          {error}
        </Typography>
      ) : null}
      {list && !list.ffmpeg ? (
        <Typography variant="body2" color="warning.main">
          ffmpeg isn't installed on the device yet, so these videos are stuck as they are.
        </Typography>
      ) : null}
      <Box sx={{ flex: "1 1 auto", minHeight: 0, overflowY: "auto", pr: 0.5, ...scrollbarSx }}>
        {!list && !error
          ? [0, 1, 2].map((key) => <Skeleton key={key} variant="rounded" height={84} sx={{ borderRadius: 2, mb: 1 }} />)
          : null}
        {(list || error) && left + stuck.length === 0 ? (
          <EmptyState
            icon={TaskAltRoundedIcon}
            title="All caught up"
            detail="Nothing waiting. Ask for a video to be converted, from the player or the library, and it lines up here."
          />
        ) : null}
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
    </Module>
  );
}
