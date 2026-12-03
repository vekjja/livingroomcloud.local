import React, { useEffect, useMemo, useState } from "react";
import { Box, Button, ButtonBase, Chip, IconButton, InputBase, LinearProgress, ListItemIcon, Menu, MenuItem, Skeleton, Typography } from "@mui/material";
import { alpha } from "@mui/material/styles";
import CheckRoundedIcon from "@mui/icons-material/CheckRounded";
import CloseIcon from "@mui/icons-material/Close";
import CloudOffRoundedIcon from "@mui/icons-material/CloudOffRounded";
import DownloadRoundedIcon from "@mui/icons-material/DownloadRounded";
import FilterListRoundedIcon from "@mui/icons-material/FilterListRounded";
import HistoryRoundedIcon from "@mui/icons-material/HistoryRounded";
import SearchIcon from "@mui/icons-material/Search";
import SortRoundedIcon from "@mui/icons-material/SortRounded";
import TravelExploreRoundedIcon from "@mui/icons-material/TravelExploreRounded";
import { DownloadOptions } from "./DownloadOptionsModule";
import Module from "../Module";
import InfoCard from "../../common/InfoCard";
import { SECTIONS } from "../../common/SectionTitle";
import { QualityTags } from "../../common/QueueRow";
import { moduleScrollbarSx, resizedModule } from "../moduleConfig";
import { bytesToHumanReadable } from "../../../utils/format";
import { releaseName } from "../../../utils/releaseName";
import { safeGetItem, safeSetItem } from "../../../utils/storage";
import { fetchTorrents, searchTorrents, torrentSearchResults } from "../../../utils/torrents";
import { useSessionState } from "../moduleSession";

const MUTED = "rgba(255, 255, 255, 0.62)";
const RECENT_KEY = "livingroom.torrentSearches";
const RECENT_MAX = 6;
const QUALITIES = ["4K", "1080p", "720p", "SD"];
const SORTS = [
  { key: "seeders", label: "Most seeders" },
  { key: "largest", label: "Largest" },
  { key: "smallest", label: "Smallest" },
  { key: "name", label: "Name" },
];

function readRecent() {
  try {
    const list = JSON.parse(safeGetItem(RECENT_KEY) || "[]");
    return Array.isArray(list) ? list.filter((item) => typeof item === "string").slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
}

// How likely a download is to finish: plenty of seeders, a few, or none.
function seedTone(seeders) {
  const n = Number(seeders) || 0;
  if (n >= 20) return "success.main";
  if (n >= 5) return "#ffb020";
  if (n >= 1) return "error.main";
  return "rgba(255,255,255,0.35)";
}

function compactCount(n) {
  const value = Number(n) || 0;
  if (value >= 10000) return `${Math.round(value / 1000)}k`;
  if (value >= 1000) return `${(value / 1000).toFixed(1)}k`;
  return String(value);
}

// A touch screen would raise its keyboard over the window, so only a mouse gets the cursor placed.
const finePointer = () =>
  typeof window !== "undefined" && !!window.matchMedia?.("(hover: hover) and (pointer: fine)").matches;

function resultName(name) {
  return String(name || "").replace(/\.[^./]+$/, "");
}

function bySeeders(a, b) {
  return (b.seeders || 0) - (a.seeders || 0);
}

function parseEpisodeFilter(filter) {
  const match = String(filter || "")
    .trim()
    .toLowerCase()
    .match(/^s?(\d{1,2})(?:e|x)(\d{1,3})$/);
  if (!match) return null;
  const season = Number(match[1]);
  const episode = Number(match[2]);
  if (season <= 0 || episode <= 0) return null;
  return { season, episode };
}

function titleHasEpisode(title, season, episode) {
  const text = String(title || "").toLowerCase();
  const gap = "[\\s._-]*";
  const patterns = [
    new RegExp(`(?:^|[^0-9])s${gap}0*${season}${gap}e${gap}0*${episode}(?![0-9])`),
    new RegExp(`(?:^|[^0-9])0*${season}${gap}x${gap}0*${episode}(?![0-9])`),
  ];
  return patterns.some((pattern) => pattern.test(text));
}

function matchesResultFilter(name, filter) {
  const query = String(filter || "").trim().toLowerCase();
  if (!query) return true;
  const title = String(name || "").toLowerCase();
  const episode = parseEpisodeFilter(query);
  if (episode) return titleHasEpisode(title, episode.season, episode.episode);
  return title.includes(query);
}

export default function TorrentModule({
  module,
  deviceOnline = true,
  onDelete,
  onUpdate,
  panel = false,
}) {
  const [query, setQuery] = useSessionState("torrents", "query", "");
  const [filter, setFilter] = useSessionState("torrents", "filter", "");
  const [search, setSearch] = useSessionState("torrents", "search", null);
  const [searching, setSearching] = useState(false);
  const [configured, setConfigured] = useState(true);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(null);
  const [sort, setSort] = useSessionState("torrents", "sort", "seeders");
  const [quality, setQuality] = useSessionState("torrents", "quality", "");
  const [sortMenu, setSortMenu] = useState(null);
  const [recent, setRecent] = useState(readRecent);
  // The results already sent to the downloads list from this search.
  const [started, setStarted] = useSessionState("torrents", "started", []);

  useEffect(() => {
    if (!deviceOnline) return undefined;
    let cancelled = false;
    const load = async () => {
      try {
        const next = await fetchTorrents();
        if (cancelled) return;
        setConfigured(next.configured);
        if (!next.configured) setError(next.error || "qBittorrent is not configured");
      } catch (err) {
        if (!cancelled) {
          console.warn("🧲 Could not list downloads:", err?.message || err);
          setError(err?.message || "Could not list downloads");
        }
      }
    };
    load();
    const timer = setInterval(load, 10000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [deviceOnline]);

  useEffect(() => {
    if (!search || search.status !== "Running") return undefined;
    let cancelled = false;
    const load = async () => {
      try {
        const next = await torrentSearchResults(search.id);
        if (cancelled) return;
        const results = Array.isArray(next.results) ? [...next.results].sort(bySeeders) : [];
        setSearch({ ...next, results });
      } catch (err) {
        if (!cancelled) setError(err?.message || "qBittorrent could not search");
      }
    };
    load();
    const timer = setInterval(load, 1000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [search?.id, search?.status]);

  const remember = (text) => {
    setRecent((current) => {
      const next = [text, ...current.filter((item) => item.toLowerCase() !== text.toLowerCase())].slice(0, RECENT_MAX);
      safeSetItem(RECENT_KEY, JSON.stringify(next));
      return next;
    });
  };

  const runSearch = async (event, typed) => {
    event?.preventDefault();
    const text = String(typed ?? query).trim();
    if (!text) return;
    if (typed != null) setQuery(text);
    remember(text);
    setStarted([]);
    setPending(null);
    setQuality("");
    setSearching(true);
    setSearch(null);
    setError("");
    try {
      const next = await searchTorrents(text);
      const results = Array.isArray(next.results) ? [...next.results].sort(bySeeders) : [];
      setSearch({ ...next, results });
      console.log("🧲 torrent search:", text, next.results?.length || 0);
    } catch (err) {
      console.error("🧲 torrent search failed:", err);
      setError(err?.message || "qBittorrent could not search");
    } finally {
      setSearching(false);
    }
  };

  const clearSearch = () => {
    setQuery("");
    setSearch(null);
    setError("");
  };

  const openHit = (hit) => {
    if (!hit?.url) return;
    // Choosing the files is the next step in this same view, on the
    // dashboard card and in the toolbar window alike.
    setPending(hit);
  };

  const results = useMemo(
    () => (search?.results || []).map((hit) => ({ ...hit, parsed: releaseName(hit.name) })),
    [search?.results]
  );
  const qualityCounts = useMemo(() => {
    const counts = {};
    results.forEach((hit) => {
      QUALITIES.forEach((tag) => {
        if (hit.parsed.tags.includes(tag)) counts[tag] = (counts[tag] || 0) + 1;
      });
    });
    return counts;
  }, [results]);
  const visible = useMemo(() => {
    const list = results.filter(
      (hit) => matchesResultFilter(hit.name, filter) && (!quality || hit.parsed.tags.includes(quality))
    );
    const byName = (a, b) => a.parsed.title.localeCompare(b.parsed.title, undefined, { numeric: true, sensitivity: "base" });
    if (sort === "largest") list.sort((a, b) => (b.size || 0) - (a.size || 0));
    else if (sort === "smallest") list.sort((a, b) => (a.size || 0) - (b.size || 0));
    else if (sort === "name") list.sort((a, b) => byName(a, b) || bySeeders(a, b));
    else list.sort(bySeeders);
    return list;
  }, [results, filter, quality, sort]);
  const running = search?.status === "Running";
  const narrowed = Boolean(filter.trim()) || Boolean(quality);
  const sortLabel = (SORTS.find((item) => item.key === sort) || SORTS[0]).label;

  const pillSx = {
    display: "flex",
    alignItems: "center",
    gap: 1,
    px: 1.5,
    borderRadius: 5,
    bgcolor: "rgba(255,255,255,0.07)",
    border: "1px solid transparent",
    minWidth: 0,
    "&:focus-within": { borderColor: "primary.main", bgcolor: "rgba(255,255,255,0.1)" },
  };

  const emptyState = (Icon, title, detail, extra) => (
    <Box sx={{ py: 5, px: 2, textAlign: "center", color: MUTED }}>
      <Icon sx={{ fontSize: 44, opacity: 0.6, mb: 1 }} />
      <Typography sx={{ fontWeight: 600, color: "text.primary" }}>{title}</Typography>
      {detail ? <Typography sx={{ fontSize: "0.875rem", mt: 0.5 }}>{detail}</Typography> : null}
      {extra}
    </Box>
  );

  const searchView = (
    <Box sx={{ display: "flex", flexDirection: "column", flex: "1 1 auto", minHeight: 0, minWidth: 0, textAlign: "left" }}>
      <Box component="form" onSubmit={runSearch} sx={{ display: "flex", gap: 1, mb: 1.25, flex: "0 0 auto" }}>
        <Box sx={{ ...pillSx, height: 40, flex: "1 1 auto" }}>
          <SearchIcon sx={{ fontSize: 20, color: MUTED }} />
          <InputBase
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search movies, shows, music"
            autoFocus={panel && finePointer()}
            data-no-dnd="true"
            inputProps={{ "aria-label": "Search torrents", enterKeyHint: "search" }}
            sx={{ flex: "1 1 auto", minWidth: 0, fontSize: "0.9375rem" }}
          />
          {query ? (
            <IconButton aria-label="Clear search" size="small" onClick={clearSearch} sx={{ mr: -0.75 }}>
              <CloseIcon fontSize="small" />
            </IconButton>
          ) : null}
        </Box>
        <Button
          type="submit"
          variant="contained"
          disabled={searching || !query.trim() || !configured}
          sx={{ textTransform: "none", fontWeight: 700, borderRadius: 5, px: 2.25, color: "#000", boxShadow: "none", flex: "0 0 auto" }}
        >
          {searching ? "Searching" : "Search"}
        </Button>
      </Box>

      {search ? (
        <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 0.75, mb: 1, flex: "0 0 auto" }}>
          <Box sx={{ ...pillSx, height: 32, px: 1.25, flex: "1 1 150px", maxWidth: 260 }}>
            <FilterListRoundedIcon sx={{ fontSize: 18, color: filter.trim() ? "primary.main" : MUTED }} />
            <InputBase
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
              placeholder="Filter, e.g. S02E03"
              data-no-dnd="true"
              inputProps={{ "aria-label": "Filter results" }}
              sx={{ flex: "1 1 auto", minWidth: 0, fontSize: "0.8125rem" }}
            />
            {filter ? (
              <IconButton aria-label="Clear filter" size="small" onClick={() => setFilter("")} sx={{ mr: -0.75 }}>
                <CloseIcon sx={{ fontSize: 16 }} />
              </IconButton>
            ) : null}
          </Box>
          {QUALITIES.filter((tag) => qualityCounts[tag]).map((tag) => {
            const active = quality === tag;
            return (
              <Chip
                key={tag}
                label={`${tag} ${qualityCounts[tag]}`}
                size="small"
                onClick={() => setQuality(active ? "" : tag)}
                color={active ? "primary" : "default"}
                variant={active ? "filled" : "outlined"}
                sx={{ height: 28, fontWeight: 600, ...(active ? { color: "#000" } : { borderColor: "rgba(255,255,255,0.2)" }) }}
              />
            );
          })}
          <Button
            size="small"
            startIcon={<SortRoundedIcon />}
            onClick={(event) => setSortMenu(event.currentTarget)}
            aria-label={`Sort: ${sortLabel}`}
            sx={{ textTransform: "none", color: MUTED, ml: "auto", whiteSpace: "nowrap", minWidth: 0 }}
          >
            {sortLabel}
          </Button>
        </Box>
      ) : null}

      {running ? <LinearProgress sx={{ height: 2, borderRadius: 1, mb: 0.75, flex: "0 0 auto", bgcolor: "rgba(255,255,255,0.08)" }} /> : null}
      {search ? (
        <Typography sx={{ fontSize: "0.75rem", color: MUTED, mb: 0.75, flex: "0 0 auto" }}>
          {running ? "Searching the web… " : ""}
          {narrowed ? `${visible.length} of ${results.length}` : results.length} {results.length === 1 ? "result" : "results"}
          {running ? " so far" : ""}
        </Typography>
      ) : null}
      {error && configured ? (
        <Typography sx={{ fontSize: "0.8125rem", color: "error.main", mb: 1, flex: "0 0 auto" }}>{error}</Typography>
      ) : null}

      <Box data-dnd-scroll="true" sx={{ flex: "1 1 auto", minHeight: 0, overflowY: "auto", overflowX: "hidden", pr: 0.5, ...moduleScrollbarSx }}>
        {!configured ? (
          emptyState(CloudOffRoundedIcon, "Search is not available", error || "qBittorrent is not connected on this device.")
        ) : searching && !search ? (
          <Box sx={{ display: "flex", flexDirection: "column", gap: 0.75 }}>
            {[0, 1, 2, 3, 4].map((key) => (
              <Skeleton key={key} variant="rounded" height={64} sx={{ borderRadius: 2 }} />
            ))}
          </Box>
        ) : !search ? (
          emptyState(
            TravelExploreRoundedIcon,
            "Find something to watch",
            "Search by name, then pick the files you want.",
            recent.length ? (
              <Box sx={{ display: "flex", flexWrap: "wrap", justifyContent: "center", gap: 0.75, mt: 2 }}>
                {recent.map((item) => (
                  <Chip
                    key={item}
                    icon={<HistoryRoundedIcon />}
                    label={item}
                    size="small"
                    variant="outlined"
                    onClick={() => runSearch(null, item)}
                    sx={{ borderColor: "rgba(255,255,255,0.2)", color: "text.primary", maxWidth: "100%" }}
                  />
                ))}
              </Box>
            ) : null
          )
        ) : visible.length === 0 && !running ? (
          emptyState(
            SearchIcon,
            results.length ? "Nothing matches your filters" : "No results",
            results.length ? "" : `Nothing was found for “${query.trim()}”.`,
            results.length ? (
              <Button
                size="small"
                onClick={() => {
                  setFilter("");
                  setQuality("");
                }}
                sx={{ mt: 1, textTransform: "none" }}
              >
                Clear filters
              </Button>
            ) : null
          )
        ) : (
          <Box role="list" sx={{ display: "flex", flexDirection: "column", gap: 0.5 }}>
            {visible.map((hit) => {
              const tone = seedTone(hit.seeders);
              const added = started.includes(hit.url);
              return (
                <ButtonBase
                  key={hit.url}
                  role="listitem"
                  title={resultName(hit.name)}
                  aria-label={`${added ? "Added. Download again" : "Download"} ${hit.parsed.title}${hit.parsed.detail ? `, ${hit.parsed.detail}` : ""}`}
                  onClick={() => openHit(hit)}
                  sx={(theme) => ({
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "flex-start",
                    gap: 1.25,
                    width: "100%",
                    p: 1,
                    borderRadius: 2,
                    textAlign: "left",
                    bgcolor: "rgba(255,255,255,0.03)",
                    border: "1px solid rgba(255,255,255,0.06)",
                    transition: "background-color 120ms ease, border-color 120ms ease",
                    "&:hover": { bgcolor: "rgba(255,255,255,0.06)", borderColor: alpha(theme.palette.primary.main, 0.4) },
                    "&:hover .hit-get": { bgcolor: "primary.main", color: "#000" },
                    "&:focus-visible": { outline: "2px solid", outlineColor: "primary.main", outlineOffset: -2 },
                  })}
                >
                  <Box
                    sx={{
                      flex: "0 0 auto",
                      width: 46,
                      textAlign: "center",
                      lineHeight: 1,
                    }}
                  >
                    <Typography sx={{ fontSize: "0.9375rem", fontWeight: 800, color: tone, fontVariantNumeric: "tabular-nums", lineHeight: 1.2 }}>
                      {compactCount(hit.seeders)}
                    </Typography>
                    <Typography sx={{ fontSize: "0.625rem", color: MUTED, textTransform: "uppercase", letterSpacing: 0.5 }}>
                      seeders
                    </Typography>
                  </Box>
                  <Box sx={{ minWidth: 0, flex: "1 1 auto" }}>
                    <Typography sx={{ fontSize: "0.9375rem", fontWeight: 600, lineHeight: 1.3, overflowWrap: "anywhere" }}>
                      {hit.parsed.title}
                    </Typography>
                    <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 0.5, mt: 0.25 }}>
                      {hit.parsed.detail ? (
                        <Typography component="span" sx={{ fontSize: "0.8125rem", color: MUTED, mr: 0.25, overflowWrap: "anywhere" }}>
                          {hit.parsed.detail}
                        </Typography>
                      ) : null}
                      <QualityTags tags={hit.parsed.tags} />
                    </Box>
                  </Box>
                  <Typography sx={{ fontSize: "0.8125rem", color: MUTED, flex: "0 0 auto", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
                    {bytesToHumanReadable(hit.size || 0)}
                  </Typography>
                  <Box
                    className="hit-get"
                    sx={{
                      flex: "0 0 auto",
                      width: 32,
                      height: 32,
                      borderRadius: "50%",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      bgcolor: "rgba(255,255,255,0.08)",
                      color: added ? "success.main" : "primary.main",
                      transition: "background-color 120ms ease, color 120ms ease",
                    }}
                  >
                    {added ? <CheckRoundedIcon sx={{ fontSize: 18 }} /> : <DownloadRoundedIcon sx={{ fontSize: 18 }} />}
                  </Box>
                </ButtonBase>
              );
            })}
          </Box>
        )}
      </Box>
      <Menu anchorEl={sortMenu} open={Boolean(sortMenu)} onClose={() => setSortMenu(null)}>
        {SORTS.map((item) => (
          <MenuItem
            key={item.key}
            selected={item.key === sort}
            onClick={() => {
              setSort(item.key);
              setSortMenu(null);
            }}
            sx={{ fontSize: "0.875rem" }}
          >
            <ListItemIcon sx={{ minWidth: 28, color: "primary.main" }}>
              {item.key === sort ? <CheckRoundedIcon fontSize="small" /> : null}
            </ListItemIcon>
            {item.label}
          </MenuItem>
        ))}
      </Menu>
    </Box>
  );

  const content = pending ? (
    <DownloadOptions inline key={pending.url} url={pending.url} name={pending.name || ""} onClose={(began) => {
        if (began) setStarted([...started.filter((item) => item !== pending.url), pending.url]);
        setPending(null);
      }}
    />
  ) : (
    searchView
  );

  if (panel) {
    return (
      <Box sx={{ position: "relative", display: "flex", flexDirection: "column", minHeight: 0, height: "100%", overflow: "hidden" }}>
        {content}
      </Box>
    );
  }

  const customSize = module?.size === "custom" && Number(module.width) > 0;

  return (
    <Module
      moduleConfig={module}
      online={deviceOnline}
      onDelete={() => onDelete?.(module.key)}
      onResize={(size) => onUpdate?.(module.key, resizedModule(size))}
      onToggleWide={() => onUpdate?.(module.key, { maximized: !module.maximized })}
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
        title={SECTIONS.torrents.title}
        icon={SECTIONS.torrents.icon}
      >
        {content}
      </InfoCard>
    </Module>
  );
}
