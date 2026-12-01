import React, { useEffect, useState } from "react";
import {
  Box,
  Button,
  CircularProgress,
  IconButton,
  LinearProgress,
  List,
  ListItem,
  Typography,
} from "@mui/material";
import ArrowDownwardIcon from "@mui/icons-material/ArrowDownward";
import ArrowUpwardIcon from "@mui/icons-material/ArrowUpward";
import VerticalAlignTopIcon from "@mui/icons-material/VerticalAlignTop";
import Module from "../Module";
import InfoCard from "../../common/InfoCard";
import { SECTIONS } from "../../common/SectionTitle";
import { moduleScrollbarSx, resizedModule } from "../moduleConfig";
import { fetchVideos, pauseVideo, prioritizeVideo, resumeVideo, retryVideo } from "../../../utils/videoLibrary";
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

function StatusData({ item }) {
  if (item.status === "converting" || item.status === "paused") {
    const percent = Math.round((item.progress || 0) * 100);
    const finishing = item.status === "converting" && percent >= 99;
    return (
      <Box sx={{ display: "flex", alignItems: "center", gap: 1, width: "100%" }}>
        <LinearProgress
          variant="determinate"
          value={percent}
          sx={{ flex: 1, height: 6, borderRadius: 1, backgroundColor: "background.paper" }}
        />
        <Typography variant="caption" sx={{ minWidth: finishing ? 64 : 34, textAlign: "right" }}>
          {finishing ? "Finishing" : `${percent}%`}
        </Typography>
      </Box>
    );
  }
  if (item.status === "failed") {
    return (
      <Typography variant="caption" color="error.main" sx={{ display: "block", overflowWrap: "anywhere" }}>
        {item.error || "Conversion failed"}
      </Typography>
    );
  }
  if (item.status === "copying") {
    return (
      <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
        Waiting for the copy or download to finish · {bytesToHumanReadable(item.size || 0)} so far
      </Typography>
    );
  }
  return (
    <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
      Waiting
    </Typography>
  );
}

function StatusControl({ item, onRetry, onPause, onResume }) {
  if (item.status === "converting" || item.status === "paused") {
    const paused = item.status === "paused";
    return (
      <Button size="small" onClick={paused ? onResume : onPause}>
        {paused ? "Resume" : "Pause"}
      </Button>
    );
  }
  if (item.status === "failed") {
    return (
      <Button size="small" onClick={onRetry}>
        Retry
      </Button>
    );
  }
  return null;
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

  const queue = pending.length > 0 ? (
    <Box
      data-dnd-scroll="true"
      sx={{
        flex: "1 1 auto",
        height: 0,
        minHeight: 0,
        overflow: "auto",
        touchAction: "pan-y",
        backgroundColor: "rgba(0, 0, 0, 0.1)",
        borderRadius: 1,
        ...moduleScrollbarSx,
      }}
    >
      <List dense sx={{ py: 0.5 }}>
        {pending.map((item) => (
          <ListItem
            key={item.path}
            sx={{ display: "flex", flexDirection: "column", alignItems: "stretch", px: 1, py: 0.5 }}
          >
            <Typography variant="body2" sx={{ overflowWrap: "anywhere" }}>
              {label(item)}
            </Typography>
            {item.changes?.length ? (
              <Typography variant="caption" color="text.secondary" sx={{ display: "block", overflowWrap: "anywhere" }}>
                {item.changes.join(" · ")}
              </Typography>
            ) : null}
            <StatusData item={item} />
            <Box sx={{ display: "flex", alignItems: "center", flexWrap: "wrap" }}>
              {["queued", "converting", "paused", "copying"].includes(item.status) ? (
                <>
                  <IconButton
                    size="small"
                    aria-label="Move to top"
                    disabled={linePlace.get(item.path) === 0}
                    onClick={() => handlePriority(item.path, "top")}
                  >
                    <VerticalAlignTopIcon fontSize="small" />
                  </IconButton>
                  <IconButton
                    size="small"
                    aria-label="Convert sooner"
                    disabled={linePlace.get(item.path) === 0}
                    onClick={() => handlePriority(item.path, "up")}
                  >
                    <ArrowUpwardIcon fontSize="small" />
                  </IconButton>
                  <IconButton
                    size="small"
                    aria-label="Convert later"
                    disabled={linePlace.get(item.path) === line.length - 1}
                    onClick={() => handlePriority(item.path, "down")}
                  >
                    <ArrowDownwardIcon fontSize="small" />
                  </IconButton>
                </>
              ) : null}
              <StatusControl
                item={item}
                onRetry={() => handleRetry(item.path)}
                onPause={() => handleControl(item.path, "pause")}
                onResume={() => handleControl(item.path, "resume")}
              />
            </Box>
          </ListItem>
        ))}
      </List>
    </Box>
  ) : null;

  const Frame = panel ? Box : Module;
  const frameProps = panel
    ? { sx: { display: "flex", flexDirection: "column", minHeight: 0, height: "100%", overflow: "hidden" } }
    : {
        moduleConfig: module,
        online: deviceOnline,
        onDelete: () => onDelete(module.key),
        deleteTooltip: "Remove",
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
            <Box sx={{ display: "flex", justifyContent: "center", py: 2 }}>
              <CircularProgress size={20} />
            </Box>
          ) : (
            <>
              {error ? (
                <Typography variant="body2" color="error.main">
                  {error}
                </Typography>
              ) : null}
              {!ffmpeg ? (
                <Typography variant="body2" color="warning.main">
                  ffmpeg is not installed on the server, so these videos cannot be converted.
                </Typography>
              ) : null}
              <Typography variant="caption" color="text.secondary">
                {pending.length === 0
                  ? "Nothing left to convert"
                  : `${pending.length} left to convert`}
              </Typography>
              {queue}
            </>
          )}
        </Box>
      </InfoCard>
    </Frame>
  );
}
