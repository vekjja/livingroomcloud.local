import React, { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { Alert, Box, Button, Chip, IconButton, InputBase, Tooltip, Typography } from "@mui/material";
import DescriptionIcon from "@mui/icons-material/Description";
import SearchIcon from "@mui/icons-material/Search";
import CloseIcon from "@mui/icons-material/Close";
import WrapTextIcon from "@mui/icons-material/WrapText";
import VerticalAlignTopIcon from "@mui/icons-material/VerticalAlignTop";
import ArrowDownwardRoundedIcon from "@mui/icons-material/ArrowDownwardRounded";
import FileDownloadOutlinedIcon from "@mui/icons-material/FileDownloadOutlined";
import FilterAltOffIcon from "@mui/icons-material/FilterAltOff";
import TuneRoundedIcon from "@mui/icons-material/TuneRounded";
import SettingsModal from "../../common/SettingsModal";
import { moduleScrollbarSx } from "../../modules/moduleConfig";
import { withRememberedLayout } from "../../modules/moduleLayout";
import { useSessionState } from "../../modules/moduleSession";
import { buildApiUrl, getFetchOptions } from "../../../utils/api";
import {
  LOG_LEVELS,
  LEVEL_COLOR,
  fieldStats,
  formatChartTime,
  levelKey,
  lineMatches,
  takeLogChunk,
  volumeBuckets,
} from "../../../utils/logLines";
import LogRow from "./LogRow";

const MAX_LINES = 2000;
const POLL_MS = 2000;
const MUTED = "rgba(255,255,255,0.55)";

const emptyLevels = () => ({ debug: true, info: true, warn: true, error: true });

// Where the times sit under the volume chart, as a share of its width.
const CHART_TICKS = [0, 0.25, 0.5, 0.75, 1];
const JUMP_MARK_MS = 1600;
const NEAR_BOTTOM = 80;

function ToolButton({ title, active, onClick, children, label }) {
  return (
    <Tooltip title={title}>
      <Box
        component="button"
        type="button"
        aria-pressed={active}
        aria-label={label || title}
        onClick={onClick}
        sx={(theme) => ({
          all: "unset",
          display: "inline-flex",
          alignItems: "center",
          gap: 0.5,
          height: 32,
          px: 1,
          borderRadius: 2,
          cursor: "pointer",
          fontSize: "0.8125rem",
          fontWeight: 600,
          color: active ? theme.palette.primary.main : "rgba(255,255,255,0.7)",
          bgcolor: active ? "rgba(71,255,240,0.12)" : "transparent",
          "&:hover": { bgcolor: active ? "rgba(71,255,240,0.18)" : "rgba(255,255,255,0.07)" },
          "&:focus-visible": { outline: "2px solid", outlineColor: "primary.main" },
          "& svg": { fontSize: 18 },
          "@container logs (max-width: 560px)": { "& .tool-label": { display: "none" } },
        })}
      >
        {children}
      </Box>
    </Tooltip>
  );
}

function LiveDot({ on }) {
  return (
    <Box
      component="span"
      sx={{
        width: 8,
        height: 8,
        borderRadius: "50%",
        bgcolor: on ? "success.main" : "rgba(255,255,255,0.35)",
        ...(on
          ? {
              animation: "logLive 1.6s ease-in-out infinite",
              "@keyframes logLive": {
                "0%": { boxShadow: "0 0 0 0 rgba(23,235,157,0.6)" },
                "70%": { boxShadow: "0 0 0 6px rgba(23,235,157,0)" },
                "100%": { boxShadow: "0 0 0 0 rgba(23,235,157,0)" },
              },
            }
          : null),
      }}
    />
  );
}

export default function LogsSettingsModal({
  config,
  saveConfigToDevice,
  open = false,
  onClose,
  saveConfig = null,
  embedded = false,
  docked = false,
}) {
  const [lines, setLines] = useState([]);
  const [logLoading, setLogLoading] = useState(false);
  const [logError, setLogError] = useState("");
  const [auto, setAuto] = useSessionState("logs", "auto", false);
  const [follow, setFollow] = useSessionState("logs", "follow", false);
  const [lineWrap, setLineWrap] = useSessionState("logs", "lineWrap", true);
  const [query, setQuery] = useSessionState("logs", "query", "");
  const [levels, setLevels] = useSessionState("logs", "levels", emptyLevels());
  const [filters, setFilters] = useSessionState("logs", "filters", []);
  const [fieldsOpen, setFieldsOpen] = useSessionState("logs", "fieldsOpen", false);
  const [openField, setOpenField] = useState("");
  const [expanded, setExpanded] = useState(() => new Set());
  const [jumped, setJumped] = useState(-1);
  const [unseen, setUnseen] = useState(0);
  const logContainerRef = useRef(null);
  const nextRef = useRef(null);
  const partialRef = useRef("");
  const genRef = useRef(0);
  const abortRef = useRef(null);
  const idRef = useRef(0);
  const busyRef = useRef(false);
  const scrollingRef = useRef(false);
  const lastSeenRef = useRef(0);

  const pull = useCallback(async (mode) => {
    // A live poll waits for the read in flight. Aborting it instead meant a
    // slow first read (the whole tail) was cancelled every two seconds and
    // never finished.
    if (mode === "new" && busyRef.current) return;
    const ticket = ++genRef.current;
    busyRef.current = true;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLogLoading(true);
    try {
      let pending = mode === "new" ? partialRef.current : "";
      let collected = [];
      let replace = mode !== "new" || nextRef.current == null;
      let next = nextRef.current;
      for (let hop = 0; hop < 8; hop += 1) {
        const params = new URLSearchParams();
        if (!replace && next != null) params.set("offset", String(next));
        else params.set("tail", "262144");
        params.set("max", replace ? "262144" : "65536");
        // eslint-disable-next-line no-await-in-loop
        const response = await fetch(
          buildApiUrl(`/api/logs?${params}`),
          getFetchOptions({ signal: controller.signal })
        );
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }
        // eslint-disable-next-line no-await-in-loop
        const body = await response.json();
        if (ticket !== genRef.current) return;
        if (body?.ok === false) {
          throw new Error(body.error || "Could not read logs");
        }
        if (body?.reset) {
          replace = true;
          pending = "";
          collected = [];
        }
        const taken = takeLogChunk(pending, body?.logs || "", Boolean(body?.eof));
        pending = taken.pending;
        collected = collected.concat(taken.lines.map((line) => ({ ...line, id: ++idRef.current })));
        if (Number.isFinite(body?.next)) next = body.next;
        if (body?.eof || !body?.logs) break;
        replace = false;
      }
      if (ticket !== genRef.current) return;
      partialRef.current = pending;
      nextRef.current = next;
      setLines((prev) => {
        const merged = replace ? collected : prev.concat(collected);
        return merged.length > MAX_LINES ? merged.slice(merged.length - MAX_LINES) : merged;
      });
      setLogError("");
    } catch (error) {
      if (error?.name === "AbortError" || ticket !== genRef.current) return;
      setLogError(error?.message || "Could not read logs");
    } finally {
      if (ticket === genRef.current) {
        busyRef.current = false;
        setLogLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    partialRef.current = "";
    nextRef.current = null;
    pull("tail");
    return () => abortRef.current?.abort();
  }, [open, pull]);

  useEffect(() => {
    if (!open || !auto) return undefined;
    pull("new");
    const id = setInterval(() => pull("new"), POLL_MS);
    return () => clearInterval(id);
  }, [open, auto, pull]);

  useEffect(() => {
    if (!open) return undefined;
    partialRef.current = "";
    nextRef.current = null;
    pull("tail");
    return () => abortRef.current?.abort();
  }, [open, pull]);

  useEffect(() => {
    if (!open || !auto) return undefined;
    pull("new");
    const id = setInterval(() => pull("new"), POLL_MS);
    return () => clearInterval(id);
  }, [open, auto, pull]);

  const searched = useMemo(
    () => lines.filter((line) => lineMatches(line, { levels, query, filters: [] })),
    [lines, levels, query]
  );
  const shown = useMemo(
    () => (filters.length ? searched.filter((line) => lineMatches(line, { levels, query, filters })) : searched),
    [searched, levels, query, filters]
  );
  const stats = useMemo(() => (fieldsOpen ? fieldStats(searched) : []), [searched, fieldsOpen]);
  const buckets = useMemo(() => volumeBuckets(shown), [shown]);
  const peak = buckets.reduce((max, bucket) => Math.max(max, bucket.total), 0);
  const chartStart = buckets.length ? buckets[0].start : 0;
  const chartSpan = buckets.length ? buckets[buckets.length - 1].end - chartStart : 0;
  const filterKeys = useMemo(() => new Set(filters.map((item) => `${item.key}=${item.value}`)), [filters]);

  const levelCounts = useMemo(() => {
    const counts = { debug: 0, info: 0, warn: 0, error: 0 };
    for (const line of lines) {
      if (query && !lineMatches(line, { levels: null, query, filters })) continue;
      const key = levelKey(line.level);
      if (key) counts[key] += 1;
    }
    return counts;
  }, [lines, query, filters]);

  // Following keeps the newest line in view. Lines that arrive while the
  // view is scrolled up are counted for the "new lines" button instead.
  const newestId = shown.length ? shown[shown.length - 1].id : 0;
  useEffect(() => {
    const el = logContainerRef.current;
    if (!el) return undefined;
    if (follow) {
      scrollingRef.current = true;
      el.scrollTop = el.scrollHeight;
      lastSeenRef.current = newestId;
      setUnseen(0);
      const frame = requestAnimationFrame(() => {
        scrollingRef.current = false;
      });
      return () => cancelAnimationFrame(frame);
    }
    // The first lines open at the newest, the way a terminal tail does.
    if (!lastSeenRef.current && newestId) {
      lastSeenRef.current = newestId;
      el.scrollTop = el.scrollHeight;
      return undefined;
    }
    if (auto && newestId > lastSeenRef.current) {
      const count = shown.reduce((n, line) => (line.id > lastSeenRef.current ? n + 1 : n), 0);
      setUnseen(count);
    }
    return undefined;
  }, [newestId, follow, shown, auto]);

  const handleLogScroll = () => {
    if (scrollingRef.current) return;
    const el = logContainerRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (distance > NEAR_BOTTOM && follow) setFollow(false);
    if (distance <= NEAR_BOTTOM && !follow) {
      lastSeenRef.current = newestId;
      setUnseen(0);
      if (auto) setFollow(true);
    }
  };

  const toBottom = () => {
    setFollow(true);
    const el = logContainerRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  };

  const scrollToTop = () => {
    const el = logContainerRef.current;
    if (!el) return;
    setFollow(false);
    el.scrollTop = 0;
  };

  const toggleLive = () => {
    const next = !auto;
    setAuto(next);
    if (next) toBottom();
  };

  // A bar leads to its first line. An empty stretch leads to the next line
  // after it, or to the last one before it.
  const jumpToBucket = (index) => {
    const after = buckets.slice(index).find((bucket) => bucket.first >= 0);
    const before = buckets.slice(0, index).reverse().find((bucket) => bucket.first >= 0);
    const target = after ? after.first : before ? before.first : -1;
    const line = target < 0 ? null : shown[target];
    const el = logContainerRef.current;
    const row = line ? el?.querySelector(`[data-line="${line.id}"]`) : null;
    if (!el || !row) return;
    setFollow(false);
    el.scrollTop += row.getBoundingClientRect().top - el.getBoundingClientRect().top - 6;
    setJumped(line.id);
  };

  useEffect(() => {
    if (jumped < 0) return undefined;
    const timer = setTimeout(() => setJumped(-1), JUMP_MARK_MS);
    return () => clearTimeout(timer);
  }, [jumped]);

  const toggleLevel = (key) => {
    setLevels((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  // Clicking a level that is the only one shown brings every level back;
  // otherwise it shows only that level. Holding a modifier toggles it.
  const soloLevel = (key, event) => {
    if (event?.shiftKey || event?.metaKey || event?.ctrlKey || event?.altKey) {
      toggleLevel(key);
      return;
    }
    setLevels((prev) => {
      const only = LOG_LEVELS.every((level) => (level.key === key ? prev[level.key] : !prev[level.key]));
      if (only) return emptyLevels();
      return Object.fromEntries(LOG_LEVELS.map((level) => [level.key, level.key === key]));
    });
  };

  const toggleFilter = useCallback(
    (key, value) => {
      setFilters((prev) => {
        const exists = prev.some((item) => item.key === key && item.value === value);
        if (exists) return prev.filter((item) => !(item.key === key && item.value === value));
        return [...prev, { key, value }];
      });
    },
    [setFilters]
  );

  const toggleExpand = useCallback((id) => {
    if (window.getSelection?.()?.toString()) return;
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const download = () => {
    const text = shown.map((line) => line.raw).join("\n");
    const blob = new Blob([`${text}\n`], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    link.href = url;
    link.download = `livingroom-${stamp}.log`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const addToDashboard = () => {
    if (!config || embedded) return;
    const existing = Array.isArray(config.modules) ? config.modules : [];
    if (!existing.some((mod) => mod.type === "logs")) {
      const maxKey = existing.reduce((max, mod) => {
        const key = typeof mod.key === "number" ? mod.key : -1;
        return Math.max(max, key);
      }, -1);
      const updated = {
        modules: [...existing, withRememberedLayout({ type: "logs", name: "Logs", key: maxKey + 1 })],
      };
      if (typeof saveConfig === "function") saveConfig(updated);
      if (typeof saveConfigToDevice === "function") saveConfigToDevice(updated);
    }
    if (typeof onClose === "function") onClose();
  };

  const filtersActive =
    filters.length > 0 || query.trim() !== "" || LOG_LEVELS.some((level) => !levels[level.key]);

  const clearFilters = () => {
    setFilters([]);
    setQuery("");
    setLevels(emptyLevels());
  };

  const toolbar = (
    <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 1, flex: "0 0 auto" }}>
      <Box
        sx={{
          display: "flex",
          alignItems: "center",
          gap: 1,
          px: 1.25,
          height: 34,
          borderRadius: 5,
          bgcolor: "rgba(255,255,255,0.07)",
          border: "1px solid transparent",
          flex: "1 1 200px",
          minWidth: 160,
          maxWidth: 420,
          "&:focus-within": { borderColor: "primary.main" },
        }}
      >
        <SearchIcon sx={{ fontSize: 18, color: MUTED }} />
        <InputBase
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") setQuery("");
          }}
          placeholder="Search logs"
          inputProps={{ "aria-label": "Search logs" }}
          sx={{ flex: "1 1 auto", fontSize: "0.875rem", minWidth: 0 }}
        />
        {query ? (
          <IconButton size="small" aria-label="Clear search" onClick={() => setQuery("")} sx={{ mr: -0.75 }}>
            <CloseIcon sx={{ fontSize: 16 }} />
          </IconButton>
        ) : null}
      </Box>

      <Box sx={{ display: "flex", gap: 0.5, flexWrap: "wrap" }}>
        {LOG_LEVELS.map((level) => {
          const on = levels[level.key];
          const color = LEVEL_COLOR[level.key];
          return (
            <Tooltip key={level.key} title={`Show only ${level.label.toLowerCase()} · shift-click to toggle`}>
              <Box
                component="button"
                type="button"
                aria-pressed={on}
                onClick={(event) => soloLevel(level.key, event)}
                sx={{
                  all: "unset",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 0.75,
                  height: 28,
                  px: 1.1,
                  borderRadius: 14,
                  cursor: "pointer",
                  fontSize: "0.75rem",
                  fontWeight: 700,
                  fontVariantNumeric: "tabular-nums",
                  color: on ? "#fff" : "rgba(255,255,255,0.4)",
                  bgcolor: on ? "rgba(255,255,255,0.08)" : "transparent",
                  border: "1px solid",
                  borderColor: on ? "rgba(255,255,255,0.12)" : "rgba(255,255,255,0.08)",
                  "&:hover": { bgcolor: "rgba(255,255,255,0.12)" },
                  "&:focus-visible": { outline: "2px solid", outlineColor: "primary.main" },
                }}
              >
                <Box component="span" sx={{ width: 8, height: 8, borderRadius: "50%", bgcolor: on ? color : "transparent", border: `1.5px solid ${color}` }} />
                {level.label}
                <Box component="span" sx={{ color: MUTED, fontWeight: 600 }}>
                  {levelCounts[level.key]}
                </Box>
              </Box>
            </Tooltip>
          );
        })}
      </Box>

      <Box sx={{ display: "flex", alignItems: "center", gap: 0.25, ml: "auto" }}>
        <ToolButton title={auto ? "Stop live updates" : "Show new lines as they arrive"} label="Live" active={auto} onClick={toggleLive}>
          <LiveDot on={auto} />
          <span className="tool-label">Live</span>
        </ToolButton>
        <ToolButton title={lineWrap ? "Turn line wrap off" : "Wrap long lines"} label="Wrap" active={lineWrap} onClick={() => setLineWrap((value) => !value)}>
          <WrapTextIcon />
          <span className="tool-label">Wrap</span>
        </ToolButton>
        <ToolButton title={fieldsOpen ? "Hide fields" : "Browse fields to filter by"} label="Fields" active={fieldsOpen} onClick={() => setFieldsOpen((value) => !value)}>
          <TuneRoundedIcon />
          <span className="tool-label">Fields</span>
        </ToolButton>
        <ToolButton title="Scroll to the oldest line" label="Top" onClick={scrollToTop}>
          <VerticalAlignTopIcon />
        </ToolButton>
        <ToolButton title="Download the lines shown" label="Download" onClick={download}>
          <FileDownloadOutlinedIcon />
        </ToolButton>
      </Box>
    </Box>
  );

  const activeFilters = filtersActive ? (
    <Box sx={{ display: "flex", flexWrap: "wrap", gap: 0.5, alignItems: "center", flex: "0 0 auto" }}>
      <Typography sx={{ fontSize: "0.75rem", color: MUTED, mr: 0.5 }}>
        {shown.length} of {lines.length} lines
      </Typography>
      {filters.map((filter) => (
        <Chip
          key={`${filter.key}=${filter.value}`}
          label={`${filter.key} = ${filter.value}`}
          size="small"
          onDelete={() => toggleFilter(filter.key, filter.value)}
          sx={{ height: 24, fontFamily: "'Source Code Pro', monospace", fontSize: "0.75rem", bgcolor: "rgba(71,255,240,0.12)", color: "primary.main", "& .MuiChip-deleteIcon": { color: "primary.main" } }}
        />
      ))}
      <Button size="small" startIcon={<FilterAltOffIcon />} onClick={clearFilters} sx={{ textTransform: "none", height: 24, color: MUTED }}>
        Clear all
      </Button>
    </Box>
  ) : null;

  const chart =
    buckets.length > 0 ? (
      <Box sx={{ flex: "0 0 auto", px: 1.5, pt: 1.25, pb: 0.5, borderBottom: "1px solid rgba(255,255,255,0.06)" }}>
        <Box sx={{ display: "flex", alignItems: "flex-end", gap: "3px", height: 44 }}>
          {buckets.map((bucket, index) => (
            <Box
              key={index}
              data-no-dnd="true"
              onClick={() => jumpToBucket(index)}
              title={`${formatChartTime(bucket.start, chartSpan / buckets.length)} – ${formatChartTime(bucket.end, chartSpan / buckets.length)} · ${bucket.total} ${bucket.total === 1 ? "line" : "lines"}`}
              sx={{
                flex: "1 1 0",
                minWidth: 0,
                height: "100%",
                display: "flex",
                alignItems: "flex-end",
                cursor: "pointer",
                borderRadius: "3px",
                "&:hover": { bgcolor: "rgba(255,255,255,0.06)" },
              }}
            >
              <Box
                sx={{
                  width: "100%",
                  height: peak ? `${Math.max((bucket.total / peak) * 100, bucket.total ? 8 : 0)}%` : 0,
                  display: "flex",
                  flexDirection: "column",
                  justifyContent: "flex-end",
                  borderRadius: "3px",
                  overflow: "hidden",
                }}
              >
                {["error", "warn", "info", "debug"].map((name) =>
                  bucket[name] ? (
                    <Box key={name} sx={{ height: `${(bucket[name] / bucket.total) * 100}%`, bgcolor: LEVEL_COLOR[name], opacity: name === "debug" ? 0.55 : 0.9, minHeight: 2 }} />
                  ) : null
                )}
              </Box>
            </Box>
          ))}
        </Box>
        <Box sx={{ position: "relative", height: 16, mt: 0.5, color: MUTED, fontSize: "0.6875rem", lineHeight: "16px", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
          {CHART_TICKS.map((at, index) => (
            <Box
              key={at}
              component="span"
              sx={{
                position: "absolute",
                left: `${at * 100}%`,
                transform: `translateX(-${at * 100}%)`,
                ...(index % 2 === 1 ? { "@container logs (max-width: 560px)": { display: "none" } } : null),
              }}
            >
              {formatChartTime(chartStart + chartSpan * at, chartSpan)}
            </Box>
          ))}
        </Box>
      </Box>
    ) : null;

  const fieldsPanel = fieldsOpen ? (
    <Box
      sx={{
        flex: "0 0 auto",
        width: "clamp(180px, 26cqw, 260px)",
        minHeight: 0,
        overflow: "auto",
        borderRadius: 2,
        bgcolor: "rgba(255,255,255,0.03)",
        border: "1px solid rgba(255,255,255,0.06)",
        p: 1,
        textAlign: "left",
        ...moduleScrollbarSx,
        "@container logs (max-width: 560px)": { width: "100%", maxHeight: "38%" },
      }}
    >
      <Typography sx={{ fontSize: "0.6875rem", fontWeight: 700, letterSpacing: 0.8, textTransform: "uppercase", color: MUTED, px: 0.5, mb: 0.5 }}>
        Fields
      </Typography>
      {stats.length === 0 ? (
        <Typography sx={{ fontSize: "0.8125rem", color: MUTED, px: 0.5 }}>No fields in these lines</Typography>
      ) : (
        stats.map((field) => (
          <Box key={field.key}>
            <Box
              role="button"
              onClick={() => setOpenField((current) => (current === field.key ? "" : field.key))}
              sx={{
                display: "flex",
                alignItems: "center",
                gap: 1,
                px: 0.75,
                py: 0.6,
                cursor: "pointer",
                borderRadius: 1,
                bgcolor: openField === field.key ? "rgba(255,255,255,0.06)" : "transparent",
                "&:hover": { bgcolor: "rgba(255,255,255,0.06)" },
              }}
            >
              <Typography noWrap sx={{ fontSize: "0.8125rem", fontFamily: "'Source Code Pro', monospace", flex: "1 1 auto", minWidth: 0 }}>
                {field.key}
              </Typography>
              <Box sx={{ width: 36, height: 4, borderRadius: 2, bgcolor: "rgba(255,255,255,0.08)", overflow: "hidden", flex: "0 0 auto" }}>
                <Box sx={{ width: `${field.percent}%`, height: "100%", bgcolor: "primary.main" }} />
              </Box>
              <Typography sx={{ fontSize: "0.6875rem", color: MUTED, width: 30, textAlign: "right", flex: "0 0 auto" }}>{field.percent}%</Typography>
            </Box>
            {openField === field.key
              ? field.values.map((item) => {
                  const selected = filterKeys.has(`${field.key}=${item.value}`);
                  return (
                    <Box
                      key={`${field.key}:${item.value}`}
                      role="button"
                      onClick={() => toggleFilter(field.key, item.value)}
                      sx={{
                        display: "flex",
                        justifyContent: "space-between",
                        gap: 1,
                        pl: 2,
                        pr: 0.75,
                        py: 0.4,
                        cursor: "pointer",
                        borderRadius: 1,
                        color: selected ? "primary.main" : "rgba(255,255,255,0.75)",
                        "&:hover": { bgcolor: "rgba(255,255,255,0.05)" },
                      }}
                    >
                      <Typography noWrap sx={{ fontSize: "0.8125rem", fontFamily: "'Source Code Pro', monospace" }}>
                        {item.value || "—"}
                      </Typography>
                      <Typography sx={{ fontSize: "0.75rem", color: MUTED, flex: "0 0 auto" }}>{item.count}</Typography>
                    </Box>
                  );
                })
              : null}
          </Box>
        ))
      )}
    </Box>
  ) : null;

  const body = (
    <Box
      data-dnd-scroll="true"
      sx={{
        display: "flex",
        flexDirection: "column",
        gap: 1.25,
        height: "100%",
        flex: "1 1 auto",
        minHeight: 0,
        minWidth: 0,
        width: "100%",
        overflow: "hidden",
      }}
    >
      {toolbar}
      {activeFilters}
      {logError ? <Alert severity="error" sx={{ flex: "0 0 auto" }}>{logError}</Alert> : null}
      <Box
        sx={{
          display: "flex",
          gap: 1.25,
          flex: "1 1 auto",
          minHeight: 0,
          "@container logs (max-width: 560px)": { flexDirection: "column" },
        }}
      >
        <Box
          sx={{
            position: "relative",
            flex: "1 1 auto",
            minWidth: 0,
            minHeight: 0,
            display: "flex",
            flexDirection: "column",
            borderRadius: 2,
            bgcolor: "#0d0f10",
            border: "1px solid rgba(255,255,255,0.06)",
            overflow: "hidden",
          }}
        >
          {chart}
          <Box
            ref={logContainerRef}
            onScroll={handleLogScroll}
            sx={{
              flex: "1 1 auto",
              minHeight: 0,
              overflow: "auto",
              overflowAnchor: "none",
              px: 0.5,
              py: 0.75,
              ...moduleScrollbarSx,
            }}
          >
            {shown.length === 0 ? (
              <Box sx={{ py: 5, textAlign: "center", color: MUTED }}>
                <Typography sx={{ fontWeight: 600, color: "text.primary" }}>
                  {logLoading ? "Loading logs…" : lines.length ? "No lines match" : "No log lines yet"}
                </Typography>
                {!logLoading && lines.length && filtersActive ? (
                  <Button size="small" onClick={clearFilters} sx={{ mt: 1, textTransform: "none" }}>
                    Clear filters
                  </Button>
                ) : null}
              </Box>
            ) : (
              shown.map((line) => (
                <LogRow
                  key={line.id}
                  line={line}
                  wrap={lineWrap}
                  expanded={expanded.has(line.id)}
                  flash={line.id === jumped}
                  filterKeys={filterKeys}
                  onToggleField={toggleFilter}
                  onToggleExpand={toggleExpand}
                />
              ))
            )}
          </Box>
          {!follow && unseen > 0 ? (
            <Button
              size="small"
              variant="contained"
              startIcon={<ArrowDownwardRoundedIcon />}
              onClick={toBottom}
              sx={{
                position: "absolute",
                bottom: 12,
                left: "50%",
                transform: "translateX(-50%)",
                borderRadius: 5,
                textTransform: "none",
                fontWeight: 700,
                color: "#000",
                boxShadow: "0 6px 20px rgba(0,0,0,0.5)",
              }}
            >
              {unseen} new {unseen === 1 ? "line" : "lines"}
            </Button>
          ) : null}
        </Box>
        {fieldsPanel}
      </Box>
    </Box>
  );

  if (embedded) {
    return (
      <Box
        sx={{
          flex: "1 1 auto",
          minHeight: 0,
          minWidth: 0,
          width: "100%",
          height: "100%",
          display: "flex",
          overflow: "hidden",
          containerType: "inline-size",
          containerName: "logs",
          bgcolor: "background.paper",
          borderRadius: 1.5,
          p: 1.25,
          boxSizing: "border-box",
        }}
      >
        {body}
      </Box>
    );
  }

  return (
    <SettingsModal
      open={open}
      docked={docked}
      onClose={onClose}
      closeButton
      onAddToDashboard={addToDashboard}
      title={
        <Box sx={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 1, width: "100%" }}>
          <DescriptionIcon color="primary" />
          <span>Logs</span>
        </Box>
      }
      maxWidth={false}
      paperSx={{
        width: { xs: "99%", sm: "99vw" },
        minWidth: { xs: "90%", sm: "650px" },
        maxWidth: { xs: "99%", sm: "95vw" },
        height: { xs: "90%", sm: "88vh" },
        maxHeight: { xs: "90%", sm: "88vh" },
      }}
      contentSx={{
        overflowY: "hidden",
        p: { xs: 2, sm: 1.5 },
        pt: { xs: 1.5, sm: 1.25 },
        pb: { xs: 1.5, sm: 1.25 },
      }}
    >
      <Box
        sx={{
          height: "100%",
          minHeight: 0,
          display: "flex",
          containerType: "inline-size",
          containerName: "logs",
        }}
      >
        {body}
      </Box>
    </SettingsModal>
  );
}
