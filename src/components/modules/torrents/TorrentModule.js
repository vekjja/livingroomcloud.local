import React, { useEffect, useState } from "react";
import {
  Box,
  Button,
  CircularProgress,
  IconButton,
  LinearProgress,
  List,
  ListItem,
  TextField,
  Typography,
} from "@mui/material";
import ArrowDownwardIcon from "@mui/icons-material/ArrowDownward";
import ArrowUpwardIcon from "@mui/icons-material/ArrowUpward";
import Module from "../Module";
import InfoCard from "../../common/InfoCard";
import { SECTIONS } from "../../common/SectionTitle";
import { moduleScrollbarSx } from "../moduleConfig";
import { bytesToHumanReadable } from "../../../utils/format";
import { addTorrent, fetchTorrents, prioritizeTorrent, searchTorrents, torrentSearchResults } from "../../../utils/torrents";

function resultName(name) {
  return String(name || "").replace(/\.[^./]+$/, "");
}

export default function TorrentModule({ module, deviceOnline = true, onDelete, onUpdate }) {
  const dir = module?.dir || "/Videos";
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState(null);
  const [searching, setSearching] = useState(false);
  const [downloads, setDownloads] = useState([]);
  const [configured, setConfigured] = useState(true);
  const [error, setError] = useState("");
  const [adding, setAdding] = useState("");

  useEffect(() => {
    if (!deviceOnline) return undefined;
    let cancelled = false;
    const load = async () => {
      try {
        const next = await fetchTorrents(dir);
        if (cancelled) return;
        setDownloads(next.items);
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
    const timer = setInterval(load, downloads.length ? 2000 : 10000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [deviceOnline, dir, downloads.length]);

  useEffect(() => {
    if (!search || search.status !== "Running") return undefined;
    let cancelled = false;
    const timer = setInterval(async () => {
      try {
        const next = await torrentSearchResults(search.id);
        if (!cancelled) setSearch(next);
      } catch (err) {
        if (!cancelled) setError(err?.message || "qBittorrent could not search");
      }
    }, 2000);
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
    setError("");
    try {
      const next = await searchTorrents(text);
      setSearch(next);
      console.log("🧲 torrent search:", text, next.results?.length || 0);
    } catch (err) {
      console.error("🧲 torrent search failed:", err);
      setError(err?.message || "qBittorrent could not search");
    } finally {
      setSearching(false);
    }
  };

  const prioritize = async (hash, direction) => {
    setError("");
    try {
      await prioritizeTorrent(hash, direction);
      const next = await fetchTorrents(dir);
      setDownloads(next.items);
    } catch (err) {
      console.error("🧲 could not change download order:", err);
      setError(err?.message || "Could not change the download order");
    }
  };

  const download = async (hit) => {
    setAdding(hit.url);
    setError("");
    try {
      await addTorrent(hit.url, dir);
      console.log("🧲 download started:", resultName(hit.name), dir);
      const next = await fetchTorrents(dir);
      setDownloads(next.items);
    } catch (err) {
      console.error("🧲 download failed:", err);
      setError(err?.message || "Could not start the download");
    } finally {
      setAdding("");
    }
  };

  const saveDir = (value) => {
    const next = value.trim().startsWith("/") ? value.trim() : `/${value.trim()}`;
    if (next && next !== dir) onUpdate?.(module.key, { dir: next });
  };

  const results = search?.results || [];

  const customSize = module?.size === "custom" && Number(module.width) > 0;

  return (
    <Module
      moduleConfig={module}
      online={deviceOnline}
      onDelete={() => onDelete?.(module.key)}
      deleteTooltip="Remove"
      onResize={({ width, height }) => onUpdate?.(module.key, { size: "custom", width, height })}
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
        title={SECTIONS.torrents.title}
        icon={SECTIONS.torrents.icon}
      >
        <Box
          component="form"
          onSubmit={runSearch}
          sx={{ display: "flex", gap: 1, mb: 1 }}
        >
          <TextField
            size="small"
            fullWidth
            placeholder="Search torrents"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            data-no-dnd="true"
          />
          <Button type="submit" variant="contained" disabled={searching || !query.trim()}>
            {searching ? "Searching" : "Search"}
          </Button>
        </Box>
        <TextField
          size="small"
          label="Save to"
          defaultValue={dir}
          key={dir}
          onBlur={(event) => saveDir(event.target.value)}
          helperText="Videos saved in the Videos folder are converted and added to the library when the download finishes."
          data-no-dnd="true"
          sx={{ mb: 1 }}
        />
        {error ? (
          <Typography variant="body2" color="error.main" sx={{ mb: 1 }}>
            {error}
          </Typography>
        ) : null}
        {!configured ? null : (
          <Box
            data-no-dnd="true"
            sx={{ flex: "1 1 auto", minHeight: 0, maxHeight: 420, overflow: "auto", ...moduleScrollbarSx }}
          >
            {downloads.length > 0 ? (
              <List dense sx={{ py: 0 }}>
                {downloads.map((item, index) => (
                  <ListItem key={item.hash || item.name} sx={{ display: "block", px: 0 }}>
                    <Box sx={{ display: "flex", gap: 1, alignItems: "center" }}>
                      <Box sx={{ flex: 1, minWidth: 0 }}>
                        <Typography variant="body2" sx={{ overflowWrap: "anywhere" }}>
                          {resultName(item.name)}
                        </Typography>
                        <Typography variant="caption" color="text.secondary">
                          {item.active ? "Downloading" : "Queued"}
                        </Typography>
                      </Box>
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
                    </Box>
                    <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
                      <LinearProgress
                        variant="determinate"
                        value={Math.round((item.progress || 0) * 100)}
                        sx={{ flex: 1, height: 6, borderRadius: 1 }}
                      />
                      <Typography variant="caption">
                        {Math.round((item.progress || 0) * 100)}%
                      </Typography>
                    </Box>
                  </ListItem>
                ))}
              </List>
            ) : null}
            {searching && results.length === 0 ? (
              <Box sx={{ display: "flex", justifyContent: "center", py: 2 }}>
                <CircularProgress size={20} />
              </Box>
            ) : null}
            <List dense sx={{ py: 0 }}>
              {results.map((hit) => (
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
                      onClick={() => download(hit)}
                      disabled={adding === hit.url}
                    >
                      Download
                    </Button>
                  </Box>
                </ListItem>
              ))}
            </List>
            {search && !searching && results.length === 0 ? (
              <Typography variant="body2" color="text.secondary">
                {search.status === "Running" ? "Searching…" : "No results"}
              </Typography>
            ) : null}
          </Box>
        )}
      </InfoCard>
    </Module>
  );
}
