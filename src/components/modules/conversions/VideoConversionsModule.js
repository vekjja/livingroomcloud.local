import React, { useEffect, useState } from "react";
import {
  Box,
  Button,
  CircularProgress,
  LinearProgress,
  List,
  ListItem,
  Typography,
} from "@mui/material";
import Module from "../Module";
import InfoCard from "../../common/InfoCard";
import { SECTIONS } from "../../common/SectionTitle";
import { moduleScrollbarSx } from "../moduleConfig";
import { fetchVideos, retryVideo } from "../../../utils/videoLibrary";
import { bytesToHumanReadable } from "../../../utils/format";

const BUSY_MS = 2000;
const IDLE_MS = 15000;

function label(item) {
  return String(item.path || item.name).replace(/^\/[^/]+\//, "");
}

function StatusLine({ item, onRetry }) {
  if (item.status === "converting") {
    const percent = Math.round((item.progress || 0) * 100);
    return (
      <Box sx={{ display: "flex", alignItems: "center", gap: 1, width: "100%" }}>
        <LinearProgress
          variant="determinate"
          value={percent}
          sx={{ flex: 1, height: 6, borderRadius: 1, backgroundColor: "background.paper" }}
        />
        <Typography variant="caption" sx={{ minWidth: 34, textAlign: "right" }}>
          {percent}%
        </Typography>
      </Box>
    );
  }
  if (item.status === "failed") {
    return (
      <Box sx={{ display: "flex", alignItems: "center", gap: 1, width: "100%" }}>
        <Typography
          variant="caption"
          color="error.main"
          sx={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}
        >
          {item.error || "Conversion failed"}
        </Typography>
        <Button size="small" onClick={onRetry}>
          Retry
        </Button>
      </Box>
    );
  }
  if (item.status === "copying") {
    return (
      <Typography variant="caption" color="text.secondary">
        Waiting for the copy or download to finish · {bytesToHumanReadable(item.size || 0)} so far
      </Typography>
    );
  }
  return (
    <Typography variant="caption" color="text.secondary">
      Waiting
    </Typography>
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

  const pending = (items || []).filter((item) => item.status !== "ready");
  const busy = pending.some((item) =>
    ["converting", "queued", "copying"].includes(item.status)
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

  const readyCount = (items || []).length - pending.length;
  const customSize = module?.size === "custom" && Number(module.width) > 0;

  let body;
  if (items === null && !error) {
    body = (
      <Box sx={{ display: "flex", justifyContent: "center", py: 2 }}>
        <CircularProgress size={20} />
      </Box>
    );
  } else {
    body = (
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
            ? `All ${readyCount} ${readyCount === 1 ? "video is" : "videos are"} ready to stream`
            : `${pending.length} to convert · ${readyCount} ready to stream`}
        </Typography>
        {pending.length > 0 ? (
          <Box
            data-no-dnd="true"
            sx={{
              flex: "1 1 auto",
              minHeight: 0,
              maxHeight: 420,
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
                  sx={{ flexDirection: "column", alignItems: "flex-start", gap: 0.25 }}
                >
                  <Typography variant="body2" sx={{ overflowWrap: "anywhere" }}>
                    {label(item)}
                  </Typography>
                  {item.changes?.length ? (
                    <Typography variant="caption" color="text.secondary">
                      {item.changes.join(" · ")}
                    </Typography>
                  ) : null}
                  <StatusLine item={item} onRetry={() => handleRetry(item.path)} />
                </ListItem>
              ))}
            </List>
          </Box>
        ) : null}
      </>
    );
  }

  return (
    <Module
      moduleConfig={module}
      online={deviceOnline}
      onDelete={() => onDelete(module.key)}
      deleteTooltip="Remove"
      onResize={({ width, height }) =>
        onUpdate?.(module.key, { size: "custom", width, height })
      }
      onToggleWide={() => onUpdate?.(module.key, { wide: !module.wide })}
      sx={{
        ...(customSize
          ? null
          : { width: "calc(100% - 20px)", maxWidth: "calc(100% - 20px)", minWidth: 0 }),
        boxSizing: "border-box",
      }}
    >
      <InfoCard
        embedded
        fluid
        minHeight="auto"
        title={SECTIONS.conversions.title}
        icon={SECTIONS.conversions.icon}
      >
        <Box sx={{ display: "flex", flexDirection: "column", gap: 1, minHeight: 0, width: "100%" }}>
          {body}
        </Box>
      </InfoCard>
    </Module>
  );
}
