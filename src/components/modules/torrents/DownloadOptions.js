import React, { useEffect, useMemo, useRef, useState } from "react";
import { Box, Button, ButtonBase, Checkbox, Chip, IconButton, Skeleton, Tooltip, Typography } from "@mui/material";
import { alpha } from "@mui/material/styles";
import ArrowBackRoundedIcon from "@mui/icons-material/ArrowBackRounded";
import DownloadRoundedIcon from "@mui/icons-material/DownloadRounded";
import ErrorOutlineRoundedIcon from "@mui/icons-material/ErrorOutlineRounded";
import FolderOpenOutlinedIcon from "@mui/icons-material/FolderOpenOutlined";
import LibraryMusicOutlinedIcon from "@mui/icons-material/LibraryMusicOutlined";
import VideoLibraryOutlinedIcon from "@mui/icons-material/VideoLibraryOutlined";
import { QualityTags } from "../../common/QueueRow";
import { labelSx, primaryPillSx, scrollbarSx } from "../../common/controls";
import { MUTED } from "../../../theme/colors";
import { fetchDrives } from "../../../utils/drives";
import { bytesToHumanReadable, compareNames, plural } from "../../../utils/format";
import { notify } from "../../../utils/notify";
import { releaseName } from "../../../utils/releaseName";
import { safeGetItem, safeSetItem } from "../../../utils/storage";
import { fileKind } from "../files/fileKinds";
import FolderPicker from "../files/FolderPicker";
import { beginTorrent, discardTorrent, stageTorrent } from "../../../utils/torrents";

// `pick` is what the storage settings call the drive for it.
const places = [
  { id: "/Videos", label: "Videos", detail: "Movies and shows", pick: "downloads", Icon: VideoLibraryOutlinedIcon },
  { id: "/Music", label: "Music", detail: "Songs and albums", pick: "music", Icon: LibraryMusicOutlinedIcon },
];

// The drive a library's downloads go to, as Settings has it, or undefined for
// the device itself. A drive that is not plugged in is not used.
const driveFor = (place, storage) => storage?.drives?.find((entry) => entry.mount === storage[place.pick]);

// "Goes on My Passport, which has 120 GB left."
function roomFor(place, storage) {
  if (!place || !storage) return "";
  const drive = driveFor(place, storage);
  const free = drive ? drive.free : storage.device?.free;
  const left = free > 0 ? `, which has ${bytesToHumanReadable(free)} left` : "";
  return `Goes on ${drive ? drive.name : "this device"}${left}.`;
}

// A folder outside the libraries, picked in the file browser. The last one
// chosen is kept so it is one tap away next time.
const OTHER = "other";
const OTHER_KEY = "livingroom.downloadFolder";

function readOtherFolder() {
  try {
    const saved = JSON.parse(safeGetItem(OTHER_KEY) || "null");
    return saved && typeof saved.path === "string" && saved.path ? { path: saved.path, name: String(saved.name || "") } : null;
  } catch {
    return null;
  }
}

function fileLabel(name) {
  const parts = String(name || "").split("/");
  return parts[parts.length - 1] || name;
}

// The folder a file is in, inside the torrent.
function folderOf(name) {
  const parts = String(name || "").split("/");
  return parts.slice(0, -1).join("/");
}

// The files by the folder they are in, as a discography has one for every
// album. The folder that holds all of them is left off the names, as it says
// nothing that the title does not. Answers [{ folder, label, files }], or one
// group with no label when the files are all in the same place.
function byFolder(files) {
  const folders = [...new Set(files.map((file) => folderOf(file.name)))];
  if (folders.length < 2) return [{ folder: "", label: "", files }];
  // How many leading parts every folder shares.
  const split = folders.map((folder) => folder.split("/"));
  const sharedAt = (depth) => split.every((parts) => parts.length > depth && parts[depth] === split[0][depth]);
  let shared = 0;
  while (sharedAt(shared)) shared += 1;
  const groups = new Map();
  files.forEach((file) => {
    const folder = folderOf(file.name);
    if (!groups.has(folder)) {
      const label = folder.split("/").slice(shared).join(" / ");
      groups.set(folder, { folder, label: label || "Loose files", files: [] });
    }
    groups.get(folder).files.push(file);
  });
  return [...groups.values()];
}

// What a file is called in the list: "S1 · E5 · Title" for an episode, a
// tidy title for a movie or a song, and the plain name for anything else.
function fileTitle(file) {
  const label = fileLabel(file.name);
  if (file.kind !== "video" && file.kind !== "audio") return label;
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
 * DownloadOptions is the second step of the search. It reads a torrent's file
 * list and lets the user pick the files and where they go. onClose is told
 * whether a download was started.
 */
export function DownloadOptions({ url, name, onClose }) {
  const [staged, setStaged] = useState(null);
  // The indexes of the files to download.
  const [selected, setSelected] = useState(() => new Set());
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
  const [storage, setStorage] = useState(null);
  useEffect(() => {
    let current = true;
    fetchDrives().then((next) => current && setStorage(next), (err) => console.warn("💽 Could not read the drives:", err.message));
    return () => {
      current = false;
    };
  }, []);

  const select = (list) => setSelected(new Set(list.map((file) => file.index)));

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
          // Folder by folder. In each, the files worth having come first,
          // in order, and the extras sit below them.
          .sort(
            (a, b) =>
              compareNames(folderOf(a.name), folderOf(b.name)) ||
              Number(wanted(b)) - Number(wanted(a)) ||
              compareNames(fileLabel(a.name), fileLabel(b.name))
          );
        hashRef.current = next.hash || "";
        setStaged({ ...next, files });
        const media = files.filter(wanted);
        select(media.length ? media : files);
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
  const chosenSize = files.reduce((sum, file) => (selected.has(file.index) ? sum + (file.size || 0) : sum), 0);
  const videos = files.filter((file) => file.kind === "video" && wanted(file));
  const mixed = videos.length > 0 && videos.length < files.length;

  const groups = useMemo(() => byFolder(files), [files]);

  const toggle = (index) => {
    const next = new Set(selected);
    if (!next.delete(index)) next.add(index);
    setSelected(next);
  };

  // A folder's tick takes all of its files, or lets go of all of them.
  const toggleFolder = (group) => {
    const next = new Set(selected);
    const all = group.files.every((file) => next.has(file.index));
    group.files.forEach((file) => (all ? next.delete(file.index) : next.add(file.index)));
    setSelected(next);
  };

  const start = async () => {
    if (!staged?.hash || !selected.size) return;
    setSaving(true);
    setError("");
    try {
      await beginTorrent(staged.hash, place === OTHER ? other.path : place, [...selected]);
      kept.current = true;
      hashRef.current = "";
      console.log("🧲 download started:", name || url);
      notify([parsed.title, parsed.detail].filter(Boolean).join(" · ") || "Your download", {
        severity: "success",
        title: "Download started",
      });
      onClose(true);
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
      onClick={() => select(list)}
      sx={{ height: 24, fontSize: "0.75rem", fontWeight: 600, borderColor: "rgba(255,255,255,0.2)" }}
    />
  );

  return (
    <Box sx={{ display: "flex", flexDirection: "column", flex: "1 1 auto", minHeight: 0, minWidth: 0 }}>
      <Box sx={{ display: "flex", alignItems: "flex-start", gap: 1, mb: 1.5, flex: "0 0 auto" }}>
        <Tooltip title="Back to results">
          <span>
            <IconButton aria-label="Back to results" size="small" onClick={() => onClose(false)} disabled={saving} sx={{ mt: -0.25, ml: -0.5 }}>
              <ArrowBackRoundedIcon fontSize="small" />
            </IconButton>
          </span>
        </Tooltip>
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

      <Typography sx={{ ...labelSx, mb: 0.75 }}>
        Save to
      </Typography>
      <Box
        sx={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(132px, 1fr))",
          gap: 1,
          mb: 0.75,
          flex: "0 0 auto",
        }}
      >
        {[
          ...places.map((item) => ({ ...item, detail: driveFor(item, storage) ? `On ${driveFor(item, storage).name}` : item.detail })),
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

      <Typography sx={{ fontSize: "0.75rem", color: MUTED, mb: 1.5, minHeight: 18, flex: "0 0 auto" }}>
        {place === OTHER
          ? "Saved as it is. Only Videos, Music and your own folders are added to the libraries."
          : roomFor(places.find((item) => item.id === place), storage)}
      </Typography>
      {picking ? (
        <FolderPicker
          title="Save to another folder"
          startPath={other?.path}
          onClose={() => setPicking(false)}
          onPick={(folder) => {
            setOther(folder);
            safeSetItem(OTHER_KEY, JSON.stringify(folder));
            placeChosen.current = true;
            setPlace(OTHER);
            setPicking(false);
          }}
        />
      ) : null}

      <Box sx={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 0.75, mb: 0.75, flex: "0 0 auto", minHeight: 24 }}>
        <Typography sx={{ ...labelSx, mr: "auto" }}>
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
        sx={{
          flex: "1 1 auto",
          minHeight: 0,
          overflowY: "auto",
          overflowX: "hidden",
          borderRadius: 2,
          bgcolor: "rgba(255,255,255,0.03)",
          border: "1px solid rgba(255,255,255,0.06)",
          p: 0.5,
          ...scrollbarSx,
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
            <Button size="small" onClick={() => setAttempt((n) => n + 1)} sx={{ mt: 1 }}>
              Try again
            </Button>
          </Box>
        ) : files.length === 0 ? (
          <Typography sx={{ py: 3, textAlign: "center", fontSize: "0.875rem", color: MUTED }}>This torrent has no files.</Typography>
        ) : (
          groups.map((group) => {
            const chosen = group.files.filter((file) => selected.has(file.index)).length;
            return (
              <React.Fragment key={group.folder}>
                {group.label ? (
                  <Box
                    component="label"
                    title={group.folder}
                    sx={{
                      position: "sticky",
                      top: -4,
                      zIndex: 1,
                      display: "flex",
                      alignItems: "center",
                      gap: 1,
                      minHeight: 40,
                      pr: 1,
                      mt: 0.5,
                      borderRadius: 1.5,
                      cursor: "pointer",
                      bgcolor: "#2b2c2e",
                      "&:first-of-type": { mt: 0 },
                    }}
                  >
                    <Checkbox
                      size="small"
                      color="primary"
                      checked={chosen === group.files.length}
                      indeterminate={chosen > 0 && chosen < group.files.length}
                      onChange={() => toggleFolder(group)}
                      inputProps={{ "aria-label": `Everything in ${group.label}` }}
                      sx={{ p: 0.75 }}
                    />
                    <FolderOpenOutlinedIcon sx={{ fontSize: 18, color: MUTED, flex: "0 0 auto" }} />
                    <Typography noWrap sx={{ fontSize: "0.875rem", fontWeight: 700, flex: "1 1 auto", minWidth: 0 }}>
                      {group.label}
                    </Typography>
                    <Typography sx={{ fontSize: "0.75rem", color: MUTED, flex: "0 0 auto", fontVariantNumeric: "tabular-nums" }}>
                      {chosen} of {group.files.length}
                    </Typography>
                  </Box>
                ) : null}
                {group.files.map((file) => {
                  const on = selected.has(file.index);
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
                        pl: group.label ? 2 : 0,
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
                        {fileTitle(file)}
                      </Typography>
                      <Typography sx={{ fontSize: "0.75rem", color: MUTED, flex: "0 0 auto", fontVariantNumeric: "tabular-nums" }}>
                        {bytesToHumanReadable(file.size || 0)}
                      </Typography>
                    </Box>
                  );
                })}
              </React.Fragment>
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
            ? `${selected.size} of ${plural(files.length, "file")} · ${bytesToHumanReadable(chosenSize)}`
            : ""}
        </Typography>
        <Button onClick={() => onClose(false)} disabled={saving}>
          Cancel
        </Button>
        <Button
          variant="contained"
          startIcon={<DownloadRoundedIcon />}
          onClick={start}
          disabled={loading || saving || selected.size === 0 || !staged}
          sx={primaryPillSx}
        >
          {saving ? "Starting" : "Download"}
        </Button>
      </Box>
    </Box>
  );
}
