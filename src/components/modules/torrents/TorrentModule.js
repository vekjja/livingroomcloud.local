import React, { useEffect, useState } from "react";
import {
  Box,
  Button,
  CircularProgress,
  List,
  ListItem,
  TextField,
  Typography,
} from "@mui/material";
import Module from "../Module";
import InfoCard from "../../common/InfoCard";
import { SECTIONS } from "../../common/SectionTitle";
import { moduleScrollbarSx } from "../moduleConfig";
import { bytesToHumanReadable } from "../../../utils/format";
import { fetchTorrents, searchTorrents, torrentSearchResults } from "../../../utils/torrents";
import DownloadDialog from "./DownloadDialog";

function resultName(name) {
  return String(name || "").replace(/\.[^./]+$/, "");
}

function bySeeders(a, b) {
  return (b.seeders || 0) - (a.seeders || 0);
}

export default function TorrentModule({ module, deviceOnline = true, onDelete, onUpdate }) {
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState(null);
  const [searching, setSearching] = useState(false);
  const [configured, setConfigured] = useState(true);
  const [error, setError] = useState("");
  const [picked, setPicked] = useState(null);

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
                    <Button size="small" onClick={() => setPicked(hit)} disabled={Boolean(picked)}>
                      Download
                    </Button>
                  </Box>
                </ListItem>
              ))}
            </List>
            {search && search.status !== "Running" && results.length === 0 ? (
              <Typography variant="body2" color="text.secondary" sx={{ textAlign: "center" }}>
                No results
              </Typography>
            ) : null}
          </Box>
        )}
        {picked ? (
          <DownloadDialog
            hit={picked}
            onClose={() => setPicked(null)}
            onStarted={() => {
              const url = picked.url;
              console.log("🧲 download started:", resultName(picked.name));
              setPicked(null);
              setSearch((current) =>
                current
                  ? { ...current, results: (current.results || []).filter((item) => item.url !== url) }
                  : current
              );
            }}
          />
        ) : null}
      </InfoCard>
    </Module>
  );
}
