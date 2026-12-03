import React, { useState, useEffect, useRef, useCallback, useMemo } from "react";
import {
  Box,
  Alert,
  Typography,
  Card,
  CardContent,
  Paper,
  IconButton,
  Tooltip,
  TextField,
  Chip,
} from "@mui/material";
import DescriptionIcon from "@mui/icons-material/Description";
import AutorenewIcon from "@mui/icons-material/Autorenew";
import VerticalAlignBottomIcon from "@mui/icons-material/VerticalAlignBottom";
import VerticalAlignBottomOutlinedIcon from "@mui/icons-material/VerticalAlignBottomOutlined";
import VerticalAlignTopIcon from "@mui/icons-material/VerticalAlignTop";
import WrapTextIcon from "@mui/icons-material/WrapText";
import NotesIcon from "@mui/icons-material/Notes";
import AddToDashboardButton from "../../common/AddToDashboardButton";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import ChevronRightIcon from "@mui/icons-material/ChevronRight";
import FilterAltOffIcon from "@mui/icons-material/FilterAltOff";
import SettingsModal from "../../common/SettingsModal";
import { moduleScrollbarSx } from "../../modules/moduleConfig";
import { withRememberedLayout } from "../../modules/moduleLayout";
import { useSessionState } from "../../modules/moduleSession";
import { buildApiUrl, getFetchOptions } from "../../../utils/api";
import {
  LOG_LEVELS,
  LEVEL_COLOR,
  fieldStats,
  fieldText,
  formatChartTime,
  formatLogTime,
  levelKey,
  lineMatches,
  takeLogChunk,
  volumeBuckets,
} from "../../../utils/logLines";

const MAX_LINES = 2000;
const POLL_MS = 2000;

const emptyLevels = () => ({ debug: true, info: true, warn: true, error: true });

// Where the times sit under the volume chart, as a share of its width.
const CHART_TICKS = [0, 0.25, 0.5, 0.75, 1];
const JUMP_MARK_MS = 1600;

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
  const [fieldsOpen, setFieldsOpen] = useState(false);
  const [openField, setOpenField] = useState("");
  const [jumped, setJumped] = useState(-1);
  const logContainerRef = useRef(null);
  const nextRef = useRef(null);
  const partialRef = useRef("");
  const genRef = useRef(0);
  const abortRef = useRef(null);
  const scrollingRef = useRef(false);

  const menuRowSx = (extra = {}) => ({
    display: "grid",
    gridTemplateColumns: "calc(28px * var(--module-scale, 1)) minmax(0, 1fr)",
    alignItems: "center",
    justifyItems: "start",
    columnGap: "calc(6px * var(--module-scale, 1))",
    cursor: "pointer",
    width: "100%",
    minWidth: 0,
    overflow: "hidden",
    px: "calc(4px * var(--module-scale, 1))",
    py: "calc(2px * var(--module-scale, 1))",
    borderRadius: 1,
    "&:hover": { opacity: 0.9, backgroundColor: "action.hover" },
    "@container logs (max-width: 560px)": {
      gridTemplateColumns: "1fr",
      justifyItems: "center",
      width: "auto",
      flex: "0 0 auto",
      px: "calc(2px * var(--module-scale, 1))",
    },
    ...extra,
  });

  const menuIconSx = (color) => ({
    color,
    pointerEvents: "none",
    p: "calc(4px * var(--module-scale, 1))",
    justifySelf: "center",
    "& svg": { fontSize: "calc(22px * var(--module-scale, 1))" },
  });

  const menuLabelSx = (color, extra = {}) => ({
    color,
    pointerEvents: "none",
    fontSize: "calc(0.9rem * var(--module-scale, 1))",
    minWidth: 0,
    display: "block",
    whiteSpace: "nowrap",
    overflow: "hidden",
    textOverflow: "ellipsis",
    "@container logs (max-width: 560px)": { display: "none" },
    ...extra,
  });

  const pull = useCallback(async (mode) => {
    const ticket = ++genRef.current;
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
        collected = collected.concat(taken.lines);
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
      if (ticket === genRef.current) setLogLoading(false);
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

  const searched = useMemo(
    () => lines.filter((line) => lineMatches(line, { levels, query, filters: [] })),
    [lines, levels, query]
  );
  const shown = useMemo(
    () => searched.filter((line) => lineMatches(line, { levels, query, filters })),
    [searched, levels, query, filters]
  );
  const stats = useMemo(() => fieldStats(searched), [searched]);
  const buckets = useMemo(() => volumeBuckets(shown), [shown]);
  const peak = buckets.reduce((max, bucket) => Math.max(max, bucket.total), 0);
  const chartStart = buckets.length ? buckets[0].start : 0;
  const chartSpan = buckets.length ? buckets[buckets.length - 1].end - chartStart : 0;

  useEffect(() => {
    if (!follow) return undefined;
    const el = logContainerRef.current;
    if (!el) return undefined;
    scrollingRef.current = true;
    el.scrollTop = el.scrollHeight;
    const frame = requestAnimationFrame(() => {
      scrollingRef.current = false;
    });
    return () => cancelAnimationFrame(frame);
  }, [shown, follow]);

  const handleLogScroll = () => {
    if (!follow || scrollingRef.current) return;
    const el = logContainerRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (distance > 80) setFollow(false);
  };

  const scrollToTop = () => {
    const el = logContainerRef.current;
    if (!el) return;
    el.scrollTop = 0;
    setFollow(false);
  };

  // A bar leads to its first line. An empty stretch leads to the next line
  // after it, or to the last one before it.
  const jumpToBucket = (index) => {
    const after = buckets.slice(index).find((bucket) => bucket.first >= 0);
    const before = buckets.slice(0, index).reverse().find((bucket) => bucket.first >= 0);
    const target = after ? after.first : before ? before.first : -1;
    const el = logContainerRef.current;
    const row = target < 0 ? null : el?.querySelector(`[data-line="${target}"]`);
    if (!el || !row) return;
    setFollow(false);
    el.scrollTop += row.getBoundingClientRect().top - el.getBoundingClientRect().top - 6;
    setJumped(target);
  };

  useEffect(() => {
    if (jumped < 0) return undefined;
    const timer = setTimeout(() => setJumped(-1), JUMP_MARK_MS);
    return () => clearTimeout(timer);
  }, [jumped]);

  const toggleLevel = (key) => {
    setLevels((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const toggleFilter = (key, value) => {
    setFilters((prev) => {
      const exists = prev.some((item) => item.key === key && item.value === value);
      if (exists) return prev.filter((item) => !(item.key === key && item.value === value));
      return [...prev, { key, value }];
    });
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
    filters.length > 0 ||
    query.trim() !== "" ||
    LOG_LEVELS.some((level) => !levels[level.key]);

  const clearFilters = () => {
    setFilters([]);
    setQuery("");
    setLevels(emptyLevels());
  };

  const levelCounts = { debug: 0, info: 0, warn: 0, error: 0 };
  for (const line of shown) {
    const key = levelKey(line.level);
    if (key) levelCounts[key] += 1;
  }

  const body = (
    <Box
      data-dnd-scroll="true"
      sx={{
        display: "flex",
        flexDirection: "row",
        gap: "calc(6px * var(--module-scale, 1))",
        alignItems: "stretch",
        height: "100%",
        flex: "1 1 auto",
        minHeight: 0,
        minWidth: 0,
        width: "100%",
        overflow: "hidden",
        "@container logs (max-width: 560px)": { flexDirection: "column" },
      }}
    >
      <Card
        sx={{
          bgcolor: "background.paper",
          boxShadow: 2,
          flex: "0 0 auto",
          width: "clamp(168px, 28cqw, 240px)",
          height: "100%",
          minHeight: 0,
          minWidth: 0,
          maxHeight: "100%",
          overflow: "hidden",
          display: "flex",
          flexDirection: "column",
          "@container logs (max-width: 560px)": {
            width: "100%",
            height: "auto",
            maxHeight: "42%",
          },
        }}
      >
        <CardContent
          sx={{
            py: "calc(8px * var(--module-scale, 1))",
            px: "calc(8px * var(--module-scale, 1))",
            flex: "1 1 auto",
            minHeight: 0,
            overflow: "auto",
            display: "flex",
            flexDirection: "column",
            gap: 1,
            ...moduleScrollbarSx,
            "&:last-child": { paddingBottom: "calc(8px * var(--module-scale, 1))" },
          }}
        >
          <Box
            sx={{
              display: "flex",
              flexDirection: "column",
              gap: 0.5,
              "@container logs (max-width: 560px)": {
                flexDirection: "row",
                flexWrap: "wrap",
                justifyContent: "space-evenly",
              },
            }}
          >
            <Tooltip title={follow ? "Stop following the newest lines" : "Follow the newest lines"}>
              <Box role="button" aria-label={follow ? "Stop following" : "Follow"} onClick={() => setFollow((value) => !value)} sx={menuRowSx()}>
                <IconButton size="small" sx={menuIconSx(follow ? "primary.main" : "text.disabled")}>
                  {follow ? <VerticalAlignBottomIcon /> : <VerticalAlignBottomOutlinedIcon />}
                </IconButton>
                <Typography variant="body2" sx={menuLabelSx(follow ? "primary.main" : "text.disabled")}>
                  Follow
                </Typography>
              </Box>
            </Tooltip>

            <Tooltip title="Scroll to the oldest line">
              <Box role="button" aria-label="Top" onClick={scrollToTop} sx={menuRowSx()}>
                <IconButton size="small" sx={menuIconSx("primary.main")}>
                  <VerticalAlignTopIcon />
                </IconButton>
                <Typography variant="body2" sx={menuLabelSx("primary.main")}>
                  Top
                </Typography>
              </Box>
            </Tooltip>

            <Tooltip title={auto ? "Stop auto refresh" : "Poll for new lines every 2 seconds"}>
              <Box role="button" aria-label={auto ? "Stop auto refresh" : "Auto refresh"} onClick={() => setAuto((value) => !value)} sx={menuRowSx()}>
                <IconButton size="small" sx={menuIconSx(auto ? "primary.main" : "text.disabled")}>
                  <AutorenewIcon />
                </IconButton>
                <Typography variant="body2" sx={menuLabelSx(auto ? "primary.main" : "text.disabled")}>
                  {auto ? "Auto (2s)" : "Auto refresh"}
                </Typography>
              </Box>
            </Tooltip>

            <Tooltip title={lineWrap ? "Turn wrapping off" : "Wrap long lines"}>
              <Box role="button" aria-label="Line wrap" onClick={() => setLineWrap((value) => !value)} sx={menuRowSx()}>
                <IconButton size="small" sx={menuIconSx(lineWrap ? "primary.main" : "text.disabled")}>
                  {lineWrap ? <WrapTextIcon /> : <NotesIcon />}
                </IconButton>
                <Typography variant="body2" sx={menuLabelSx(lineWrap ? "primary.main" : "text.disabled")}>
                  Line wrap
                </Typography>
              </Box>
            </Tooltip>

            {filtersActive && (
              <Tooltip title="Clear search, levels, and field filters">
                <Box role="button" aria-label="Clear filters" onClick={clearFilters} sx={menuRowSx()}>
                  <IconButton size="small" sx={menuIconSx("primary.main")}>
                    <FilterAltOffIcon />
                  </IconButton>
                  <Typography variant="body2" sx={menuLabelSx("primary.main")}>
                    Clear filters
                  </Typography>
                </Box>
              </Tooltip>
            )}

            {!embedded && <AddToDashboardButton onClick={addToDashboard} />}
          </Box>

          <Box
            role="button"
            aria-expanded={fieldsOpen}
            aria-label={fieldsOpen ? "Hide fields" : "Show fields"}
            onClick={() => setFieldsOpen((value) => !value)}
            sx={{
              display: "flex",
              alignItems: "center",
              gap: 0.5,
              px: 0.5,
              pt: 0.5,
              cursor: "pointer",
              color: "text.secondary",
              "&:hover": { color: "text.primary" },
            }}
          >
            {fieldsOpen ? <ExpandMoreIcon sx={{ fontSize: 18 }} /> : <ChevronRightIcon sx={{ fontSize: 18 }} />}
            <Typography variant="caption">Fields</Typography>
          </Box>
          {fieldsOpen && stats.length === 0 ? (
            <Typography variant="body2" sx={{ color: "text.disabled", px: 0.5 }}>
              No fields yet
            </Typography>
          ) : fieldsOpen ? (
            stats.map((field) => (
              <Box key={field.key}>
                <Box
                  onClick={() => setOpenField((current) => (current === field.key ? "" : field.key))}
                  sx={{
                    display: "flex",
                    justifyContent: "space-between",
                    gap: 1,
                    px: 0.5,
                    py: 0.75,
                    cursor: "pointer",
                    borderRadius: 1,
                    "&:hover": { backgroundColor: "action.hover" },
                  }}
                >
                  <Typography noWrap sx={{ fontSize: "0.9375rem" }}>
                    {field.key}
                  </Typography>
                  <Typography sx={{ fontSize: "0.8125rem", color: "text.secondary", flex: "0 0 auto" }}>
                    {field.percent}%
                  </Typography>
                </Box>
                {openField === field.key &&
                  field.values.map((item) => {
                    const selected = filters.some(
                      (filter) => filter.key === field.key && filter.value === item.value
                    );
                    return (
                      <Box
                        key={`${field.key}:${item.value}`}
                        onClick={() => toggleFilter(field.key, item.value)}
                        sx={{
                          display: "flex",
                          justifyContent: "space-between",
                          gap: 1,
                          pl: 1.5,
                          pr: 0.5,
                          py: 0.5,
                          cursor: "pointer",
                          borderRadius: 1,
                          color: selected ? "primary.main" : "text.secondary",
                          "&:hover": { backgroundColor: "action.hover" },
                        }}
                      >
                        <Typography noWrap sx={{ fontSize: "0.875rem" }}>
                          {item.value || "—"}
                        </Typography>
                        <Typography sx={{ fontSize: "0.8125rem", flex: "0 0 auto" }}>
                          {item.count}
                        </Typography>
                      </Box>
                    );
                  })}
              </Box>
            ))
          ) : null}
        </CardContent>
      </Card>

      <Card
        sx={{
          flex: "1 1 auto",
          alignSelf: "stretch",
          minWidth: 0,
          minHeight: 0,
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
        }}
      >
        <CardContent
          sx={{
            flex: "1 1 auto",
            minHeight: 0,
            display: "flex",
            flexDirection: "column",
            gap: 1,
            p: "calc(12px * var(--module-scale, 1))",
            "&:last-child": { paddingBottom: "calc(12px * var(--module-scale, 1))" },
          }}
        >
          <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1, alignItems: "center" }}>
            <TextField
              size="small"
              placeholder="Search logs"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              sx={{ flex: "1 1 180px", minWidth: 140 }}
            />
            {LOG_LEVELS.map((level) => (
              <Chip
                key={level.key}
                label={`${level.label} ${levelCounts[level.key]}`}
                size="small"
                onClick={() => toggleLevel(level.key)}
                variant={levels[level.key] ? "filled" : "outlined"}
                sx={{
                  bgcolor: levels[level.key] ? LEVEL_COLOR[level.key] : "transparent",
                  color: levels[level.key] ? "#102027" : LEVEL_COLOR[level.key],
                  borderColor: LEVEL_COLOR[level.key],
                  fontWeight: 700,
                }}
              />
            ))}
            <Typography variant="caption" sx={{ color: "text.secondary" }}>
              {shown.length} {shown.length === 1 ? "line" : "lines"}
            </Typography>
          </Box>

          {filtersActive && (
            <Box sx={{ display: "flex", flexWrap: "wrap", gap: 0.5, alignItems: "center", justifyContent: "flex-start" }}>
              {filters.map((filter) => (
                <Chip
                  key={`${filter.key}=${filter.value}`}
                  label={`${filter.key}=${filter.value}`}
                  size="small"
                  onDelete={() => toggleFilter(filter.key, filter.value)}
                />
              ))}
              <Chip
                label="Clear filters"
                size="small"
                variant="outlined"
                onClick={clearFilters}
              />
            </Box>
          )}

          {logError && <Alert severity="error">{logError}</Alert>}

          <Paper
            sx={{
              flex: "1 1 auto",
              minHeight: 0,
              bgcolor: "grey.900",
              color: "grey.100",
              fontFamily: "monospace",
              textAlign: "left",
              display: "flex",
              flexDirection: "column",
              overflow: "hidden",
            }}
          >
            {/* The chart sits above the scrolling lines so it stays in view. */}
            {buckets.length > 0 && (
              <Box
                sx={{
                  flex: "0 0 auto",
                  px: "calc(10px * var(--module-scale, 1))",
                  pt: "calc(8px * var(--module-scale, 1))",
                }}
              >
                <Box sx={{ display: "flex", alignItems: "stretch", gap: "2px", height: 52 }}>
                  {buckets.map((bucket, index) => (
                    <Box
                      key={index}
                      data-no-dnd="true"
                      onClick={() => jumpToBucket(index)}
                      title={`${formatChartTime(bucket.start, chartSpan / buckets.length)} – ${formatChartTime(bucket.end, chartSpan / buckets.length)} · ${bucket.total} ${bucket.total === 1 ? "line" : "lines"}`}
                      sx={{
                        flex: "1 1 0",
                        minWidth: 0,
                        display: "flex",
                        alignItems: "flex-end",
                        cursor: "pointer",
                        borderRadius: "2px",
                        "&:hover": { backgroundColor: "action.hover" },
                      }}
                    >
                      <Box
                        sx={{
                          width: "100%",
                          height: peak ? `${Math.max((bucket.total / peak) * 100, bucket.total ? 6 : 0)}%` : 0,
                          display: "flex",
                          flexDirection: "column",
                          justifyContent: "flex-end",
                        }}
                      >
                        {["debug", "info", "warn", "error"].map((name) =>
                          bucket[name] ? (
                            <Box
                              key={name}
                              sx={{
                                height: `${(bucket[name] / bucket.total) * 100}%`,
                                bgcolor: LEVEL_COLOR[name],
                                minHeight: 1,
                              }}
                            />
                          ) : null
                        )}
                      </Box>
                    </Box>
                  ))}
                </Box>
                <Box
                  sx={{
                    position: "relative",
                    height: 16,
                    mt: "2px",
                    color: "grey.500",
                    fontSize: "0.6875rem",
                    lineHeight: "16px",
                    fontVariantNumeric: "tabular-nums",
                    whiteSpace: "nowrap",
                  }}
                >
                  {CHART_TICKS.map((at, index) => (
                    <Box
                      key={at}
                      component="span"
                      sx={{
                        position: "absolute",
                        left: `${at * 100}%`,
                        transform: `translateX(-${at * 100}%)`,
                        // A narrow chart keeps the start, middle, and end.
                        ...(index % 2 === 1
                          ? { "@container logs (max-width: 560px)": { display: "none" } }
                          : null),
                      }}
                    >
                      {formatChartTime(chartStart + chartSpan * at, chartSpan)}
                    </Box>
                  ))}
                </Box>
              </Box>
            )}

            <Box
              ref={logContainerRef}
              onScroll={handleLogScroll}
              sx={{
                flex: "1 1 auto",
                minHeight: 0,
                overflow: "auto",
                ...moduleScrollbarSx,
                px: "calc(10px * var(--module-scale, 1))",
                py: "calc(8px * var(--module-scale, 1))",
              }}
            >
              {shown.length === 0 ? (
                <Typography color="text.secondary">
                  {logLoading ? "Loading logs…" : "No log lines."}
                </Typography>
              ) : (
                shown.map((line, index) => {
                  const key = levelKey(line.level);
                  const entries = Object.entries(line.fields || {});
                  return (
                    <Box
                      key={`${line.time}-${index}`}
                      data-line={index}
                      sx={{
                        display: "flex",
                        gap: 1,
                        alignItems: "baseline",
                        justifyContent: "flex-start",
                        width: "100%",
                        py: "3px",
                        fontSize: "clamp(0.8125rem, 2.6cqw, 0.9375rem)",
                        lineHeight: 1.5,
                        textAlign: "left",
                        whiteSpace: lineWrap ? "pre-wrap" : "pre",
                        wordBreak: lineWrap ? "break-word" : "normal",
                        backgroundColor: index === jumped ? "action.selected" : "transparent",
                        transition: "background-color 300ms ease",
                      }}
                    >
                      <Box sx={{ color: "grey.500", flex: "0 0 auto" }} title={line.time}>
                        {formatLogTime(line.time) || "—"}
                      </Box>
                      <Box
                        sx={{
                          color: LEVEL_COLOR[key] || "grey.400",
                          fontWeight: 700,
                          flex: "0 0 3.4rem",
                          textTransform: "uppercase",
                        }}
                      >
                        {line.level || "log"}
                      </Box>
                      <Box sx={{ flex: "1 1 auto", minWidth: 0, textAlign: "left" }}>
                        <Box component="span">{line.msg}</Box>
                        {entries.map(([name, value]) => {
                          const text = fieldText(value);
                          const selected = filters.some(
                            (filter) => filter.key === name && filter.value === text
                          );
                          return (
                            <Box
                              key={name}
                              component="span"
                              onClick={() => toggleFilter(name, text)}
                              sx={{
                                ml: 1,
                                color: selected ? "primary.main" : "grey.500",
                                cursor: "pointer",
                                "&:hover": { color: "grey.300" },
                              }}
                              title={`${name}=${text}`}
                            >
                              {` ${name}=${text}`}
                            </Box>
                          );
                        })}
                      </Box>
                    </Box>
                  );
                })
              )}
            </Box>
          </Paper>
        </CardContent>
      </Card>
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
