import React, { useEffect, useMemo, useState } from "react";
import {
  Box,
  Button,
  CircularProgress,
  IconButton,
  InputAdornment,
  List,
  ListItem,
  TextField,
  Typography,
} from "@mui/material";
import DownloadOptionsModule from "./DownloadOptionsModule";
import CloseIcon from "@mui/icons-material/Close";
import FilterAltIcon from "@mui/icons-material/FilterAlt";
import Module from "../Module";
import InfoCard from "../../common/InfoCard";
import { SECTIONS } from "../../common/SectionTitle";
import { moduleScrollbarSx, resizedModule } from "../moduleConfig";
import { bytesToHumanReadable } from "../../../utils/format";
import { fetchTorrents, searchTorrents, torrentSearchResults } from "../../../utils/torrents";
import { useSessionState } from "../moduleSession";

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
  onOpenDownload,
  panel = false,
}) {
  const [query, setQuery] = useSessionState("torrents", "query", "");
  const [filter, setFilter] = useSessionState("torrents", "filter", "");
  const [search, setSearch] = useSessionState("torrents", "search", null);
  const [searching, setSearching] = useState(false);
  const [configured, setConfigured] = useState(true);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(null);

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

  const runSearch = async (event) => {
    event?.preventDefault();
    const text = query.trim();
    if (!text) return;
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
    // The toolbar search is not a dashboard card. Keep file selection in that
    // view instead of opening a separate module behind it.
    if (panel) setPending(hit);
    else onOpenDownload?.(hit);
  };

  const results = search?.results || [];
  const visible = useMemo(
    () => results.filter((hit) => matchesResultFilter(hit.name, filter)),
    [results, filter]
  );
  const filtering = Boolean(filter.trim()) && Boolean(search);
  const options = pending ? (
    <DownloadOptionsModule
      overlay
      module={{
        url: pending.url,
        torrentName: pending.name || "",
        key: "overlay",
      }}
      onDelete={() => setPending(null)}
    />
  ) : null;
  const searchBox = (
    <>
      <Box component="form" onSubmit={runSearch} sx={{ display: "flex", gap: 1, mb: 1 }}>
        <TextField
          size="small"
          fullWidth
          placeholder="Search torrents"
          autoFocus={panel && finePointer()}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          data-no-dnd="true"
          InputProps={{
            endAdornment: query ? (
              <InputAdornment position="end">
                <IconButton aria-label="Clear search" size="small" onClick={clearSearch}>
                  <CloseIcon fontSize="small" />
                </IconButton>
              </InputAdornment>
            ) : null,
          }}
        />
        <Button type="submit" variant="contained" disabled={searching || !query.trim()}>
          {searching ? "Searching" : "Search"}
        </Button>
      </Box>
      <TextField
        size="small"
        fullWidth
        placeholder="Filter, e.g. S02E03"
        value={filter}
        onChange={(event) => setFilter(event.target.value)}
        data-no-dnd="true"
        sx={{ mb: filtering ? 0.25 : 1 }}
        InputProps={{
          startAdornment: (
            <InputAdornment position="start">
              <FilterAltIcon fontSize="small" sx={{ color: filter.trim() ? "secondary.main" : "text.secondary" }} />
            </InputAdornment>
          ),
          endAdornment: filter ? (
            <InputAdornment position="end">
              <IconButton aria-label="Clear filter" size="small" onClick={() => setFilter("")}>
                <CloseIcon fontSize="small" />
              </IconButton>
            </InputAdornment>
          ) : null,
        }}
      />
      {filtering ? (
        <Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 1 }}>
          {visible.length} of {results.length}
        </Typography>
      ) : null}
      {error ? (
        <Typography variant="body2" color="error.main" sx={{ mb: 1 }}>
          {error}
        </Typography>
      ) : null}
      {!configured ? null : (
        <Box
          data-dnd-scroll="true"
          sx={{ flex: "1 1 auto", minHeight: 0, overflow: "auto", ...moduleScrollbarSx }}
        >
          {search?.status === "Running" ? (
            <Box sx={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 1, py: 1 }}>
              <CircularProgress size={16} />
              <Typography variant="body2" color="text.secondary">
                Searching the web…
              </Typography>
            </Box>
          ) : null}
          {searching && !search ? (
            <Box sx={{ display: "flex", justifyContent: "center", py: 2 }}>
              <CircularProgress size={20} />
            </Box>
          ) : null}
          <List dense sx={{ py: 0 }}>
            {visible.map((hit) => (
              <ListItem key={hit.url} sx={{ display: "block", px: 0 }}>
                <Box sx={{ display: "flex", gap: 1, alignItems: "center" }}>
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography variant="body2" sx={{ overflowWrap: "anywhere" }}>
                      {resultName(hit.name)}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {bytesToHumanReadable(hit.size || 0)} · {hit.seeders || 0} seeders
                    </Typography>
                  </Box>
                  <Button
                    size="small"
                    onClick={() => openHit(hit)}
                    sx={{ flex: "0 0 auto", minHeight: 36, px: 1.25 }}
                  >
                    Download
                  </Button>
                </Box>
              </ListItem>
            ))}
          </List>
          {search && search.status !== "Running" && visible.length === 0 ? (
            <Typography variant="body2" color="text.secondary" sx={{ textAlign: "center" }}>
              {results.length > 0 ? "No matches" : "No results"}
            </Typography>
          ) : null}
        </Box>
      )}
    </>
  );

  if (panel) {
    return (
      <Box sx={{ position: "relative", display: "flex", flexDirection: "column", minHeight: 0, height: "100%", overflow: "hidden" }}>
        {searchBox}
        {options}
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
        {searchBox}
        {options}
      </InfoCard>
    </Module>
  );
}
