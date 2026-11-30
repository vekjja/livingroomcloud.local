import React, { useEffect, useState } from "react";
import {
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  LinearProgress,
  List,
  ListItem,
  Typography,
  useMediaQuery,
} from "@mui/material";
import ArrowDownwardIcon from "@mui/icons-material/ArrowDownward";
import ArrowUpwardIcon from "@mui/icons-material/ArrowUpward";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import PauseIcon from "@mui/icons-material/Pause";
import PlayArrowIcon from "@mui/icons-material/PlayArrow";
import StopIcon from "@mui/icons-material/Stop";
import Module from "../Module";
import InfoCard from "../../common/InfoCard";
import { SECTIONS } from "../../common/SectionTitle";
import { moduleScrollbarSx } from "../moduleConfig";
import { bytesToHumanReadable } from "../../../utils/format";
import { controlTorrent, fetchTorrents, prioritizeTorrent } from "../../../utils/torrents";

function resultName(name) {
  return String(name || "").replace(/\.[^./]+$/, "");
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

function statusLine(item) {
  if (item.stopped) return "Stopped";
  if (item.paused) return "Paused";
  if (!item.active) return "Queued";
  const speed = `${bytesToHumanReadable(item.speed || 0)}/s`;
  const eta = formatEta(item.eta);
  return eta ? `Downloading · ${speed} · ${eta} left` : `Downloading · ${speed}`;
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

  const narrow = useMediaQuery("(max-width: 599.95px)", { noSsr: true });
  const customSize = module?.size === "custom" && Number(module.width) > 0;
  const Frame = panel ? Box : Module;
  const frameProps = panel
    ? { sx: { display: "flex", flexDirection: "column", minHeight: 0, height: "100%", overflow: "hidden" } }
    : {
        moduleConfig: module,
        online: deviceOnline,
        onDelete: () => onDelete?.(module.key),
        deleteTooltip: "Remove",
        onResize: ({ width, height }) => onUpdate?.(module.key, { size: "custom", width, height }),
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
          <Typography variant="body2" color="error.main" sx={{ mb: 1 }}>
            {error}
          </Typography>
        ) : null}
        {!configured ? null : (
          <Box>
            {downloads.length === 0 ? (
              <Typography variant="body2" color="text.secondary" sx={{ textAlign: "center" }}>
                No downloads
              </Typography>
            ) : (
              <List dense sx={{ py: 0 }}>
                {downloads.map((item, index) => {
                  const controls = (
                    <>
                      {(item.active || item.paused || item.stopped) ? (
                        <>
                          <IconButton
                            size="small"
                            aria-label="Pause"
                            disabled={item.paused || item.stopped || busy.startsWith(item.hash)}
                            onClick={() => control(item.hash, "pause")}
                          >
                            <PauseIcon fontSize="small" />
                          </IconButton>
                          <IconButton
                            size="small"
                            aria-label="Resume"
                            disabled={(!item.paused && !item.stopped) || busy.startsWith(item.hash)}
                            onClick={() => control(item.hash, "resume")}
                          >
                            <PlayArrowIcon fontSize="small" />
                          </IconButton>
                          <IconButton
                            size="small"
                            aria-label="Stop and delete downloaded files"
                            disabled={item.stopped || busy.startsWith(item.hash)}
                            onClick={() => control(item.hash, "stop")}
                          >
                            <StopIcon fontSize="small" />
                          </IconButton>
                          <IconButton
                            size="small"
                            aria-label="Remove and delete files"
                            disabled={busy.startsWith(item.hash)}
                            onClick={() => setPendingRemove(item)}
                          >
                            <DeleteOutlineIcon fontSize="small" />
                          </IconButton>
                        </>
                      ) : null}
                      <IconButton
                        size="small"
                        aria-label="Download sooner"
                        disabled={index === 0}
                        onClick={() => prioritize(item.hash, "up")}
                      >
                        <ArrowUpwardIcon fontSize="small" />
                      </IconButton>
                      <IconButton
                        size="small"
                        aria-label="Download later"
                        disabled={index === downloads.length - 1}
                        onClick={() => prioritize(item.hash, "down")}
                      >
                        <ArrowDownwardIcon fontSize="small" />
                      </IconButton>
                    </>
                  );
                  const progress = item.active || item.paused || item.stopped || (item.progress || 0) > 0 ? (
                    <Box sx={{ display: "flex", alignItems: "center", gap: 1, mt: 0.5 }}>
                      <LinearProgress
                        variant="determinate"
                        value={Math.round((item.progress || 0) * 100)}
                        sx={{ flex: 1, height: 6, borderRadius: 1 }}
                      />
                      <Typography variant="caption">
                        {Math.round((item.progress || 0) * 100)}%
                      </Typography>
                    </Box>
                  ) : null;
                  return (
                    <ListItem
                      key={item.hash || item.name}
                      sx={{
                        display: "block",
                        px: 0,
                        py: narrow ? 1.25 : 0.5,
                        borderBottom: narrow ? "1px solid" : "none",
                        borderColor: "divider",
                      }}
                    >
                      {narrow ? (
                        <>
                          <Typography variant="body2" sx={{ overflowWrap: "anywhere" }}>
                            {resultName(item.name)}
                          </Typography>
                          <Box sx={{ display: "flex", alignItems: "center", mx: -0.5 }}>{controls}</Box>
                          <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
                            {statusLine(item)}
                          </Typography>
                          {progress}
                        </>
                      ) : (
                        <>
                          <Box sx={{ display: "flex", gap: 1, alignItems: "center" }}>
                            <Box sx={{ flex: 1, minWidth: 0 }}>
                              <Typography variant="body2" sx={{ overflowWrap: "anywhere" }}>
                                {resultName(item.name)}
                              </Typography>
                              <Typography variant="caption" color="text.secondary">
                                {statusLine(item)}
                              </Typography>
                            </Box>
                            {controls}
                          </Box>
                          {progress}
                        </>
                      )}
                    </ListItem>
                  );
                })}
              </List>
            )}
          </Box>
        )}
        </Box>
        <Dialog open={Boolean(pendingRemove)} onClose={() => setPendingRemove(null)}>
          <DialogTitle>Remove download</DialogTitle>
          <DialogContent>
            <Typography variant="body2">
              Remove {resultName(pendingRemove?.name)} and delete its files?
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
