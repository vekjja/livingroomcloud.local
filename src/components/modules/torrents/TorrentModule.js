import React, { useMemo, useState } from "react";
import { Box, Button, ButtonBase, Chip, IconButton, LinearProgress, Link, Skeleton, Typography } from "@mui/material";
import { alpha } from "@mui/material/styles";
import CheckRoundedIcon from "@mui/icons-material/CheckRounded";
import CloudOffRoundedIcon from "@mui/icons-material/CloudOffRounded";
import CloseRoundedIcon from "@mui/icons-material/CloseRounded";
import DownloadRoundedIcon from "@mui/icons-material/DownloadRounded";
import FilterListRoundedIcon from "@mui/icons-material/FilterListRounded";
import HistoryRoundedIcon from "@mui/icons-material/HistoryRounded";
import SearchRoundedIcon from "@mui/icons-material/SearchRounded";
import SortRoundedIcon from "@mui/icons-material/SortRounded";
import TravelExploreRoundedIcon from "@mui/icons-material/TravelExploreRounded";
import { DownloadOptions } from "./DownloadOptions";
import Module from "../Module";
import ChoiceMenu from "../../common/ChoiceMenu";
import { EmptyState, SearchField, primaryPillSx, scrollbarSx } from "../../common/controls";
import { QualityTags } from "../../common/QueueRow";
import { MUTED } from "../../../theme/colors";
import { bytesToHumanReadable, compareTitles } from "../../../utils/format";
import { useLive, usePoll } from "../../../utils/live";
import { releaseName } from "../../../utils/releaseName";
import { useRequest } from "../../../utils/request";
import { safeGetItem, safeSetItem } from "../../../utils/storage";
import { torrentSearch } from "../../../utils/suggestions";
import { liveTorrents, searchTorrents, torrentSearchResults } from "../../../utils/torrents";
import { useSessionState } from "../moduleSession";

const RECENT_KEY = "livingroom.torrentSearches";
const RECENT_MAX = 6;
const QUALITIES = ["4K", "1080p", "720p", "SD"];
const SORTS = [
  { value: "seeders", label: "Most seeders" },
  { value: "largest", label: "Largest" },
  { value: "smallest", label: "Smallest" },
  { value: "name", label: "Name" },
];

const bySeeders = (a, b) => (b.seeders || 0) - (a.seeders || 0);
const COMPARE = {
  seeders: bySeeders,
  largest: (a, b) => (b.size || 0) - (a.size || 0),
  smallest: (a, b) => (a.size || 0) - (b.size || 0),
  name: (a, b) => compareTitles(a.parsed.title, b.parsed.title) || bySeeders(a, b),
};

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
const finePointer = () => window.matchMedia("(hover: hover) and (pointer: fine)").matches;

// nameFilter is a test for the names of results. "S02E03" and "2x03" find
// that episode however its name writes it. Anything else is looked for as it is.
function nameFilter(filter) {
  const text = filter.trim().toLowerCase();
  if (!text) return () => true;
  const [, season, episode] = /^s?(\d{1,2})[ex](\d{1,3})$/.exec(text) || [];
  if (!(Number(season) > 0 && Number(episode) > 0)) return (name) => name.toLowerCase().includes(text);
  const gap = "[\\s._-]*";
  const code = new RegExp(
    `(?:^|[^0-9])(?:s${gap}0*${Number(season)}${gap}e|0*${Number(season)}${gap}x)${gap}0*${Number(episode)}(?![0-9])`,
    "i"
  );
  return (name) => code.test(name);
}

// What a suggestion that was pressed is about, over the results for it.
function Sought({ item, onClose }) {
  const { kind, title, artist, year, season, about, art, link } = item;
  const tall = kind !== "album" && kind !== "artist";
  return (
    <Box sx={{ display: "flex", gap: 1.5, p: 1.25, mb: 1.25, borderRadius: 2, flex: "0 0 auto", bgcolor: "rgba(255,255,255,0.05)", border: "1px solid rgba(255,255,255,0.08)" }}>
      {art ? (
        <Box
          component="img"
          src={art}
          alt=""
          referrerPolicy="no-referrer"
          sx={{ flex: "0 0 auto", width: tall ? 56 : 72, height: tall ? 84 : 72, objectFit: "cover", borderRadius: "6px", bgcolor: "rgba(255,255,255,0.06)" }}
        />
      ) : null}
      <Box sx={{ minWidth: 0, flex: "1 1 auto" }}>
        <Typography sx={{ fontSize: "0.9375rem", fontWeight: 700, lineHeight: 1.3 }}>{season ? `${title}, season ${season}` : title}</Typography>
        <Typography sx={{ fontSize: "0.8125rem", color: MUTED }}>{[artist, year].filter(Boolean).join(" · ")}</Typography>
        {about ? (
          <Typography sx={{ mt: 0.25, fontSize: "0.8125rem", lineHeight: 1.45, display: "-webkit-box", WebkitLineClamp: 3, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{about}</Typography>
        ) : null}
        {link ? (
          <Link href={link} target="_blank" rel="noopener noreferrer" sx={{ fontSize: "0.8125rem", fontWeight: 600, textDecoration: "none", "&:hover": { textDecoration: "underline" } }}>
            {link.includes("wikipedia.org") ? "Read more on Wikipedia" : "Listen on Deezer"}
          </Link>
        ) : null}
      </Box>
      <IconButton size="small" aria-label="Hide this" onClick={onClose} sx={{ alignSelf: "flex-start", m: -0.5 }}>
        <CloseRoundedIcon fontSize="small" />
      </IconButton>
    </Box>
  );
}

/** The Torrent Search window. Choosing the files of a result is its second step. */
export default function TorrentModule({ module, deviceOnline }) {
  const [query, setQuery] = useSessionState("torrents", "query", "");
  const [filter, setFilter] = useSessionState("torrents", "filter", "");
  const [search, setSearch] = useSessionState("torrents", "search", null);
  const [searching, setSearching] = useState(false);
  const [configured, setConfigured] = useState(true);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(null);
  // The suggestion that was searched for.
  const [sought, setSought] = useSessionState("torrents", "sought", null);
  const [sort, setSort] = useSessionState("torrents", "sort", "seeders");
  const [quality, setQuality] = useSessionState("torrents", "quality", "");
  const [sortMenu, setSortMenu] = useState(null);
  const [recent, setRecent] = useState(readRecent);
  // The results already sent to the downloads list from this search.
  const [started, setStarted] = useSessionState("torrents", "started", []);

  useLive(liveTorrents, {
    every: 10000,
    enabled: deviceOnline,
    onData: (next) => {
      setConfigured(next.configured);
      if (!next.configured) setError(next.error || "qBittorrent is not configured");
    },
    onError: (err) => setError(err.message),
  });

  const running = search?.status === "Running";
  usePoll(() => torrentSearchResults(search.id), {
    key: search?.id,
    every: 1000,
    enabled: running,
    onData: setSearch,
    onError: (err) => setError(err.message),
  });

  const remember = (text) => {
    setRecent((current) => {
      const next = [text, ...current.filter((item) => item.toLowerCase() !== text.toLowerCase())].slice(0, RECENT_MAX);
      safeSetItem(RECENT_KEY, JSON.stringify(next));
      return next;
    });
  };

  const runSearch = async (event, typed, about = null) => {
    event?.preventDefault();
    const text = String(typed ?? query).trim();
    if (!text) return;
    setSought(about);
    if (about) setFilter("");
    if (typed != null) setQuery(text);
    remember(text);
    setStarted([]);
    setPending(null);
    setQuality("");
    setSearching(true);
    setSearch(null);
    setError("");
    try {
      setSearch(await searchTorrents(text));
    } catch (err) {
      console.error("🧲 torrent search failed:", err);
      setError(err.message);
    } finally {
      setSearching(false);
    }
  };

  // A suggestion was pressed, in a library or a player.
  useRequest(torrentSearch, ({ query: text, about }) => runSearch(null, text, about));

  const clearSearch = () => {
    setSought(null);
    setQuery("");
    setSearch(null);
    setError("");
  };

  const results = useMemo(
    () => (search?.results || []).map((hit) => ({ ...hit, name: hit.name || "", parsed: releaseName(hit.name) })),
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
    const named = nameFilter(filter);
    return results
      .filter((hit) => named(hit.name) && (!quality || hit.parsed.tags.includes(quality)))
      .sort(COMPARE[sort]);
  }, [results, filter, quality, sort]);
  const narrowed = Boolean(filter.trim()) || Boolean(quality);
  const sortLabel = SORTS.find((item) => item.value === sort).label;

  const searchView = (
    <Box sx={{ display: "flex", flexDirection: "column", flex: "1 1 auto", minHeight: 0, minWidth: 0 }}>
      <Box component="form" onSubmit={runSearch} sx={{ display: "flex", gap: 1, mb: 1.25, flex: "0 0 auto" }}>
        <SearchField
          value={query}
          onChange={setQuery}
          onClear={clearSearch}
          label="Search torrents"
          placeholder="Search movies, shows, music"
          autoFocus={finePointer()}
          enterKeyHint="search"
          height={40}
          sx={{ flex: "1 1 auto" }}
        />
        <Button
          type="submit"
          variant="contained"
          disabled={searching || !query.trim() || !configured}
          sx={{ ...primaryPillSx, flex: "0 0 auto" }}
        >
          {searching ? "Searching" : "Search"}
        </Button>
      </Box>

      {sought ? <Sought item={sought} onClose={() => setSought(null)} /> : null}
      {search ? (
        <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 0.75, mb: 1, flex: "0 0 auto" }}>
          <SearchField
            value={filter}
            onChange={setFilter}
            label="Filter results"
            clearLabel="Clear filter"
            placeholder="Filter, e.g. S02E03"
            icon={FilterListRoundedIcon}
            iconColor={filter.trim() ? "primary.main" : MUTED}
            height={32}
            sx={{ flex: "1 1 150px", maxWidth: 260 }}
          />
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
            sx={{ color: MUTED, ml: "auto", whiteSpace: "nowrap", minWidth: 0 }}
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

      <Box sx={{ flex: "1 1 auto", minHeight: 0, overflowY: "auto", overflowX: "hidden", pr: 0.5, ...scrollbarSx }}>
        {!configured ? (
          <EmptyState
            icon={CloudOffRoundedIcon}
            title="Search is not available"
            detail={error || "qBittorrent is not connected on this device."}
          />
        ) : searching && !search ? (
          <Box sx={{ display: "flex", flexDirection: "column", gap: 0.75 }}>
            {[0, 1, 2, 3, 4].map((key) => (
              <Skeleton key={key} variant="rounded" height={64} sx={{ borderRadius: 2 }} />
            ))}
          </Box>
        ) : !search ? (
          <EmptyState
            icon={TravelExploreRoundedIcon}
            title="Find something to watch"
            detail="Search by name, then pick the files you want."
          >
            {recent.length ? (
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
            ) : null}
          </EmptyState>
        ) : visible.length === 0 && !running ? (
          <EmptyState
            icon={SearchRoundedIcon}
            title={results.length ? "Nothing matches your filters" : "No results"}
            detail={results.length ? "" : `Nothing was found for “${query.trim()}”.`}
          >
            {results.length ? (
              <Button
                size="small"
                onClick={() => {
                  setFilter("");
                  setQuality("");
                }}
                sx={{ mt: 1 }}
              >
                Clear filters
              </Button>
            ) : null}
          </EmptyState>
        ) : (
          <Box role="list" sx={{ display: "flex", flexDirection: "column", gap: 0.5 }}>
            {visible.map((hit) => {
              const tone = seedTone(hit.seeders);
              const added = started.includes(hit.url);
              return (
                <ButtonBase
                  key={hit.url}
                  role="listitem"
                  title={hit.name}
                  aria-label={`${added ? "Added. Download again" : "Download"} ${hit.parsed.title}${hit.parsed.detail ? `, ${hit.parsed.detail}` : ""}`}
                  onClick={() => setPending(hit)}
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
      <ChoiceMenu anchor={sortMenu} options={SORTS} value={sort} onPick={setSort} onClose={() => setSortMenu(null)} />
    </Box>
  );

  return (
    <Module module={module} online={deviceOnline}>
      {pending ? (
        <DownloadOptions
          key={pending.url}
          url={pending.url}
          name={pending.name}
          onClose={(began) => {
            if (began && !started.includes(pending.url)) setStarted([...started, pending.url]);
            setPending(null);
          }}
        />
      ) : (
        searchView
      )}
    </Module>
  );
}
