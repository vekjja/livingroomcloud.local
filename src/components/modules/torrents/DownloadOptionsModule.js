import React, { useEffect, useMemo, useRef, useState } from "react";
import { Box, Button, ButtonBase, Checkbox, Chip, IconButton, Skeleton, Tooltip, Typography } from "@mui/material";
import { alpha } from "@mui/material/styles";
import ArrowBackRoundedIcon from "@mui/icons-material/ArrowBackRounded";
import DescriptionOutlinedIcon from "@mui/icons-material/DescriptionOutlined";
import DownloadRoundedIcon from "@mui/icons-material/DownloadRounded";
import ErrorOutlineRoundedIcon from "@mui/icons-material/ErrorOutlineRounded";
import FolderOpenOutlinedIcon from "@mui/icons-material/FolderOpenOutlined";
import ImageOutlinedIcon from "@mui/icons-material/ImageOutlined";
import InsertDriveFileOutlinedIcon from "@mui/icons-material/InsertDriveFileOutlined";
import LibraryMusicOutlinedIcon from "@mui/icons-material/LibraryMusicOutlined";
import MovieOutlinedIcon from "@mui/icons-material/MovieOutlined";
import MusicNoteRoundedIcon from "@mui/icons-material/MusicNoteRounded";
import SubtitlesOutlinedIcon from "@mui/icons-material/SubtitlesOutlined";
import VideoLibraryOutlinedIcon from "@mui/icons-material/VideoLibraryOutlined";
import Module from "../Module";
import InfoCard, { infoCardSurfaceSx } from "../../common/InfoCard";
import SettingsModal from "../../common/SettingsModal";
import SectionTitle, { SECTIONS } from "../../common/SectionTitle";
import { QualityTags } from "../../common/QueueRow";
import { moduleScrollbarSx, resizedModule } from "../moduleConfig";
import { bytesToHumanReadable } from "../../../utils/format";
import { notify } from "../../../utils/notify";
import { releaseName } from "../../../utils/releaseName";
import { safeGetItem, safeSetItem } from "../../../utils/storage";
import FileBrowserComponent from "../../toolbar/files/FileBrowser";
import { beginTorrent, discardTorrent, stageTorrent } from "../../../utils/torrents";

const MUTED = "rgba(255, 255, 255, 0.62)";

const places = [
  { id: "/Videos", label: "Videos", detail: "Movies and shows", Icon: VideoLibraryOutlinedIcon },
  { id: "/Music", label: "Music", detail: "Songs and albums", Icon: LibraryMusicOutlinedIcon },
];

// A folder outside the libraries, picked in the file browser. The last one
// chosen is kept so it is one tap away next time.
const OTHER = "other";
const OTHER_KEY = "livingroom.downloadFolder";
const PICKER_CONFIG = {};

function readOtherFolder() {
  try {
    const saved = JSON.parse(safeGetItem(OTHER_KEY) || "null");
    return saved && typeof saved.path === "string" && saved.path ? { path: saved.path, name: String(saved.name || "") } : null;
  } catch {
    return null;
  }
}

const downloadPaperSx = {
  ...infoCardSurfaceSx,
  border: "1px solid",
  borderColor: "primary.main",
  borderRadius: "5px",
  color: "text.primary",
  textAlign: "left",
  boxShadow: "none",
  "& .MuiDialogTitle-root": { textAlign: "left" },
};

const KINDS = [
  ["video", /\.(mp4|mkv|mov|avi|webm|m4v|wmv|ts|mpg|mpeg)$/i, MovieOutlinedIcon, "#b388ff"],
  ["audio", /\.(mp3|flac|wav|ogg|m4a|aac|opus)$/i, MusicNoteRoundedIcon, "#4dd0e1"],
  ["subtitle", /\.(srt|vtt|ass|sub|idx)$/i, SubtitlesOutlinedIcon, "#f48fb1"],
  ["image", /\.(jpe?g|png|gif|webp|bmp)$/i, ImageOutlinedIcon, "#81c784"],
  ["text", /\.(txt|nfo|md|log|url|html?)$/i, DescriptionOutlinedIcon, "#b0bec5"],
];

function fileLabel(name) {
  const parts = String(name || "").split("/");
  return parts[parts.length - 1] || name;
}

function fileKind(name) {
  const label = fileLabel(name);
  for (const [kind, pattern, Icon, color] of KINDS) {
    if (pattern.test(label)) return { kind, Icon, color };
  }
  return { kind: "other", Icon: InsertDriveFileOutlinedIcon, color: "#9e9e9e" };
}

// What a file is called in the list: "S1 · E5 · Title" for an episode, a
// tidy title for a movie or a song, and the plain name for anything else.
function fileTitle(file, kind) {
  const label = fileLabel(file.name);
  if (kind !== "video" && kind !== "audio") return label;
  if (/\bsample\b/i.test(file.name)) return label;
  const parsed = releaseName(label);
  if (parsed.season && parsed.episode) return parsed.detail;
  return [parsed.title, parsed.detail].filter(Boolean).join(" · ") || label;
}

// The files worth having: the videos, the songs, and their subtitles. A
// sample clip, a text file, or a poster is left unticked.
function wanted(file) {
  if (file.kind === "video") return !/\bsample\b/i.test(file.name);
  return file.kind === "audio" || file.kind === "subtitle";
}

/**
 * DownloadOptions reads a torrent's file list and lets the user pick the
 * files and where they go. It is shown as a step inside the search, in a
 * dashboard card, or in a window.
 */
export function DownloadOptions({ url, name, onClose, inline = false }) {
  const [staged, setStaged] = useState(null);
  const [selected, setSelected] = useState([]);
  const [place, setPlace] = useState("/Videos");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const kept = useRef(false);
  const hashRef = useRef("");
  const placeChosen = useRef(false);
  const [other, setOther] = useState(readOtherFolder);
  const [picking, setPicking] = useState(false);

  useEffect(() => {
    let cancelled = false;
    hashRef.current = "";
    setLoading(true);
    setError("");
    setStaged(null);
    stageTorrent(url)
      .then((next) => {
        if (cancelled || kept.current) {
          if (next?.hash) discardTorrent(next.hash).catch(() => {});
          return;
        }
        const files = (Array.isArray(next.files) ? next.files : [])
          .map((file) => ({ ...file, ...fileKind(file.name) }))
          // The files worth having come first, in order. The extras sit below them.
          .sort(
            (a, b) =>
              Number(wanted(b)) - Number(wanted(a)) ||
              fileLabel(a.name).localeCompare(fileLabel(b.name), undefined, { numeric: true, sensitivity: "base" })
          );
        hashRef.current = next.hash || "";
        setStaged({ ...next, files });
        const media = files.filter(wanted);
        setSelected((media.length ? media : files).map((file) => file.index));
        // Mostly songs: offer the music library, unless a place was already picked.
        if (!placeChosen.current) {
          const sizeOf = (kind) =>
            files.filter((file) => file.kind === kind).reduce((sum, file) => sum + (file.size || 0), 0);
          if (sizeOf("audio") > sizeOf("video")) setPlace("/Music");
        }
      })
      .catch((err) => {
        if (!cancelled) setError(err?.message || "Could not read the torrent");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
      const hash = hashRef.current;
      hashRef.current = "";
      if (!kept.current && hash) discardTorrent(hash).catch(() => {});
    };
  }, [url, attempt]);

  const parsed = useMemo(() => releaseName(name || staged?.name || ""), [name, staged?.name]);
  const files = staged?.files || [];
  const chosen = useMemo(() => new Set(selected), [selected]);
  const chosenSize = files.reduce((sum, file) => (chosen.has(file.index) ? sum + (file.size || 0) : sum), 0);
  const videos = files.filter((file) => file.kind === "video" && wanted(file));
  const mixed = videos.length > 0 && videos.length < files.length;

  const toggle = (index) => {
    setSelected((current) =>
      current.includes(index) ? current.filter((item) => item !== index) : [...current, index]
    );
  };

  const start = async () => {
    if (!staged?.hash || selected.length === 0) return;
    setSaving(true);
    setError("");
    try {
      if (place === OTHER) await beginTorrent(staged.hash, other.path, selected, "disk");
      else await beginTorrent(staged.hash, place, selected);
      kept.current = true;
      hashRef.current = "";
      console.log("🧲 download started:", name || url);
      notify([parsed.title, parsed.detail].filter(Boolean).join(" · ") || "Your download", {
        severity: "success",
        title: "Download started",
      });
      onClose?.(true);
    } catch (err) {
      setError(err?.message || "Could not start the download");
      setSaving(false);
    }
  };

  const pick = (label, list) => (
    <Chip
      key={label}
      label={label}
      size="small"
      variant="outlined"
      onClick={() => setSelected(list.map((file) => file.index))}
      sx={{ height: 24, fontSize: "0.75rem", fontWeight: 600, borderColor: "rgba(255,255,255,0.2)" }}
    />
  );

  return (
    <Box sx={{ display: "flex", flexDirection: "column", flex: "1 1 auto", minHeight: 0, minWidth: 0, textAlign: "left" }}>
      <Box sx={{ display: "flex", alignItems: "flex-start", gap: 1, mb: 1.5, flex: "0 0 auto" }}>
        {inline ? (
          <Tooltip title="Back to results">
            <IconButton aria-label="Back to results" size="small" onClick={() => onClose?.(false)} disabled={saving} sx={{ mt: -0.25, ml: -0.5 }}>
              <ArrowBackRoundedIcon fontSize="small" />
            </IconButton>
          </Tooltip>
        ) : null}
        <Box sx={{ minWidth: 0, flex: "1 1 auto" }} title={name || staged?.name || ""}>
          <Typography sx={{ fontSize: "1rem", fontWeight: 700, lineHeight: 1.3, overflowWrap: "anywhere" }}>
            {parsed.title || "Download"}
          </Typography>
          <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 0.5, mt: 0.25 }}>
            {parsed.detail ? (
              <Typography component="span" sx={{ fontSize: "0.8125rem", color: MUTED, mr: 0.5 }}>
                {parsed.detail}
              </Typography>
            ) : null}
            <QualityTags tags={parsed.tags} />
          </Box>
        </Box>
      </Box>

      <Typography sx={{ fontSize: "0.6875rem", fontWeight: 700, letterSpacing: 0.8, textTransform: "uppercase", color: MUTED, mb: 0.75 }}>
        Save to
      </Typography>
      <Box
        sx={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(132px, 1fr))",
          gap: 1,
          mb: place === OTHER ? 0.75 : 1.5,
          flex: "0 0 auto",
        }}
      >
        {[
          ...places,
          {
            id: OTHER,
            label: other?.name || "Other folder",
            detail: other ? other.path : "Choose a folder",
            Icon: FolderOpenOutlinedIcon,
          },
        ].map((item) => {
          const active = place === item.id;
          return (
            <ButtonBase
              key={item.id}
              aria-pressed={active}
              aria-label={item.id === OTHER ? (other ? `Other folder: ${other.path}. Change` : "Choose another folder") : undefined}
              title={item.id === OTHER && other ? other.path : undefined}
              disabled={saving}
              onClick={() => {
                // The other folder always opens the chooser, at the folder used last.
                if (item.id === OTHER) {
                  setPicking(true);
                  return;
                }
                placeChosen.current = true;
                setPlace(item.id);
              }}
              sx={(theme) => ({
                justifyContent: "flex-start",
                gap: 1.25,
                p: 1.25,
                borderRadius: 2,
                textAlign: "left",
                border: "1px solid",
                borderColor: active ? "primary.main" : "rgba(255,255,255,0.1)",
                bgcolor: active ? alpha(theme.palette.primary.main, 0.1) : "rgba(255,255,255,0.03)",
                transition: "border-color 160ms ease, background-color 160ms ease",
                "&:hover": { borderColor: active ? "primary.main" : "rgba(255,255,255,0.3)" },
                "&:focus-visible": { outline: "2px solid", outlineColor: "primary.main", outlineOffset: 2 },
              })}
            >
              <item.Icon sx={{ fontSize: 22, color: active ? "primary.main" : MUTED, flex: "0 0 auto" }} />
              <Box sx={{ minWidth: 0 }}>
                <Typography noWrap sx={{ fontSize: "0.875rem", fontWeight: 700, lineHeight: 1.25 }}>
                  {item.label}
                </Typography>
                <Typography noWrap sx={{ fontSize: "0.75rem", color: MUTED }}>
                  {item.detail}
                </Typography>
              </Box>
            </ButtonBase>
          );
        })}
      </Box>

      {place === OTHER ? (
        <Typography sx={{ fontSize: "0.75rem", color: MUTED, mb: 1.5, flex: "0 0 auto" }}>
          Saved as it is. Only Videos and Music are added to the libraries.
        </Typography>
      ) : null}
      {picking ? (
        <SettingsModal
          open
          zIndex={1500}
          onClose={() => setPicking(false)}
          maxWidth={false}
          fullWidth={false}
          title={<SectionTitle icon={FolderOpenOutlinedIcon} title="Save to another folder" />}
          paperSx={{
            width: { xs: "100%", sm: 620 },
            maxWidth: { xs: "100%", sm: "95vw" },
            height: { xs: "100%", sm: "78vh" },
            textAlign: "left",
            "& .MuiDialogTitle-root": { textAlign: "left" },
          }}
          contentSx={{ overflowY: "hidden", p: 1.5, pt: 1.25 }}
        >
          <Box data-no-dnd="true" sx={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0, height: "100%" }}>
            <FileBrowserComponent
              config={PICKER_CONFIG}
              deviceOnline
              startPath={other?.path || ""}
              onCancelPick={() => setPicking(false)}
              onPickFolder={(folder) => {
                setOther(folder);
                safeSetItem(OTHER_KEY, JSON.stringify(folder));
                placeChosen.current = true;
                setPlace(OTHER);
                setPicking(false);
              }}
            />
          </Box>
        </SettingsModal>
      ) : null}

      <Box sx={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 0.75, mb: 0.75, flex: "0 0 auto", minHeight: 24 }}>
        <Typography sx={{ fontSize: "0.6875rem", fontWeight: 700, letterSpacing: 0.8, textTransform: "uppercase", color: MUTED, mr: "auto" }}>
          Files
        </Typography>
        {files.length > 1 ? (
          <>
            {pick("All", files)}
            {mixed ? pick("Videos only", videos) : null}
            {pick("None", [])}
          </>
        ) : null}
      </Box>

      <Box
        data-dnd-scroll="true"
        sx={{
          flex: "1 1 auto",
          minHeight: inline ? 0 : 96,
          maxHeight: inline ? "none" : 340,
          overflowY: "auto",
          overflowX: "hidden",
          borderRadius: 2,
          bgcolor: "rgba(255,255,255,0.03)",
          border: "1px solid rgba(255,255,255,0.06)",
          p: 0.5,
          ...moduleScrollbarSx,
        }}
      >
        {loading ? (
          <Box sx={{ p: 0.5 }}>
            <Typography sx={{ fontSize: "0.8125rem", color: MUTED, px: 0.5, pb: 0.5 }}>
              Getting the file list. A magnet link can take a moment.
            </Typography>
            {[0, 1, 2, 3].map((key) => (
              <Box key={key} sx={{ display: "flex", alignItems: "center", gap: 1.25, height: 44, px: 0.5 }}>
                <Skeleton variant="rounded" width={22} height={22} sx={{ flex: "0 0 auto" }} />
                <Skeleton sx={{ flex: "1 1 auto", maxWidth: `${75 - key * 10}%` }} />
              </Box>
            ))}
          </Box>
        ) : error && !staged ? (
          <Box sx={{ py: 3, px: 2, textAlign: "center" }}>
            <ErrorOutlineRoundedIcon sx={{ fontSize: 36, color: "error.main", mb: 0.5 }} />
            <Typography sx={{ fontWeight: 600 }}>Could not read this torrent</Typography>
            <Typography sx={{ fontSize: "0.8125rem", color: MUTED, mt: 0.25, overflowWrap: "anywhere" }}>{error}</Typography>
            <Button size="small" onClick={() => setAttempt((n) => n + 1)} sx={{ mt: 1, textTransform: "none" }}>
              Try again
            </Button>
          </Box>
        ) : files.length === 0 ? (
          <Typography sx={{ py: 3, textAlign: "center", fontSize: "0.875rem", color: MUTED }}>This torrent has no files.</Typography>
        ) : (
          files.map((file) => {
            const on = chosen.has(file.index);
            return (
              <Box
                key={file.index}
                component="label"
                title={file.name}
                sx={{
                  display: "flex",
                  alignItems: "center",
                  gap: 1,
                  minHeight: 44,
                  pr: 1,
                  borderRadius: 1.5,
                  cursor: "pointer",
                  opacity: on ? 1 : 0.55,
                  transition: "opacity 160ms ease, background-color 120ms ease",
                  "&:hover": { bgcolor: "rgba(255,255,255,0.05)", opacity: 1 },
                }}
              >
                <Checkbox
                  size="small"
                  color="primary"
                  checked={on}
                  onChange={() => toggle(file.index)}
                  inputProps={{ "aria-label": fileLabel(file.name) }}
                  sx={{ p: 0.75 }}
                />
                <file.Icon sx={{ fontSize: 18, color: file.color, flex: "0 0 auto" }} />
                <Typography noWrap sx={{ fontSize: "0.875rem", flex: "1 1 auto", minWidth: 0 }}>
                  {fileTitle(file, file.kind)}
                </Typography>
                <Typography sx={{ fontSize: "0.75rem", color: MUTED, flex: "0 0 auto", fontVariantNumeric: "tabular-nums" }}>
                  {bytesToHumanReadable(file.size || 0)}
                </Typography>
              </Box>
            );
          })
        )}
      </Box>

      {error && staged ? (
        <Typography sx={{ fontSize: "0.8125rem", color: "error.main", mt: 1, flex: "0 0 auto" }}>{error}</Typography>
      ) : null}

      <Box sx={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 1, pt: 1.5, flex: "0 0 auto" }}>
        <Typography sx={{ fontSize: "0.8125rem", color: MUTED, mr: "auto", fontVariantNumeric: "tabular-nums" }}>
          {files.length
            ? `${selected.length} of ${files.length} ${files.length === 1 ? "file" : "files"} · ${bytesToHumanReadable(chosenSize)}`
            : ""}
        </Typography>
        <Button onClick={() => onClose?.(false)} disabled={saving} sx={{ textTransform: "none" }}>
          Cancel
        </Button>
        <Button
          variant="contained"
          startIcon={<DownloadRoundedIcon />}
          onClick={start}
          disabled={loading || saving || selected.length === 0 || !staged}
          sx={{ textTransform: "none", fontWeight: 700, borderRadius: 5, px: 2.25, color: "#000", boxShadow: "none" }}
        >
          {saving ? "Starting" : "Download"}
        </Button>
      </Box>
    </Box>
  );
}

export default function DownloadOptionsModule({ module, onDelete, onUpdate, overlay = false }) {
  const close = () => onDelete?.(module.key);
  const form = <DownloadOptions url={module.url} name={module.torrentName || ""} onClose={close} />;

  if (overlay) {
    return (
      <SettingsModal
        open
        docked
        zIndex={1400}
        onClose={close}
        paperSx={downloadPaperSx}
        title={<SectionTitle icon={SECTIONS.downloadOptions.icon} title={SECTIONS.downloadOptions.title} />}
      >
        <Box sx={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}>{form}</Box>
      </SettingsModal>
    );
  }

  const customSize = module?.size === "custom" && Number(module.width) > 0;
  return (
    <Module
      moduleConfig={module}
      onDelete={close}
      closeLabel="Cancel"
      onResize={(size) => onUpdate?.(module.key, resizedModule(size))}
      onToggleWide={() => onUpdate?.(module.key, { maximized: !module.maximized })}
      sx={{
        ...(customSize
          ? null
          : { width: "calc(100% - 20px)", maxWidth: "calc(100% - 20px)", minWidth: 0 }),
        boxSizing: "border-box",
      }}
    >
      <InfoCard embedded fluid minHeight="auto" title={SECTIONS.downloadOptions.title} icon={SECTIONS.downloadOptions.icon}>
        {form}
      </InfoCard>
    </Module>
  );
}
