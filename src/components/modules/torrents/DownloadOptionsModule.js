import React, { useEffect, useRef, useState } from "react";
import {
  Box,
  Button,
  Checkbox,
  CircularProgress,
  FormControlLabel,
  List,
  ListItem,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from "@mui/material";
import Module from "../Module";
import InfoCard, { infoCardSurfaceSx } from "../../common/InfoCard";
import SettingsModal from "../../common/SettingsModal";
import SectionTitle, { SECTIONS } from "../../common/SectionTitle";
import { moduleScrollbarSx, resizedModule } from "../moduleConfig";
import { bytesToHumanReadable } from "../../../utils/format";
import { beginTorrent, discardTorrent, stageTorrent } from "../../../utils/torrents";

const places = [
  { id: "/Videos", label: "Videos" },
  { id: "/Music", label: "Music" },
];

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

function fileLabel(name) {
  const parts = String(name || "").split("/");
  return parts[parts.length - 1] || name;
}

export default function DownloadOptionsModule({ module, onDelete, onUpdate, overlay = false }) {
  const [staged, setStaged] = useState(null);
  const [selected, setSelected] = useState([]);
  const [place, setPlace] = useState("/Videos");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const kept = useRef(false);
  const hashRef = useRef("");

  useEffect(() => {
    let cancelled = false;
    hashRef.current = "";
    setLoading(true);
    setError("");
    setStaged(null);
    stageTorrent(module.url)
      .then((next) => {
        if (cancelled || kept.current) {
          if (next?.hash) discardTorrent(next.hash).catch(() => {});
          return;
        }
        const files = Array.isArray(next.files) ? next.files : [];
        hashRef.current = next.hash || "";
        setStaged({ ...next, files });
        setSelected(files.map((file) => file.index));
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
  }, [module.url]);

  const close = () => {
    onDelete?.(module.key);
  };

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
      await beginTorrent(staged.hash, place, selected);
      kept.current = true;
      hashRef.current = "";
      console.log("🧲 download started:", module.torrentName || module.url);
      onDelete?.(module.key);
    } catch (err) {
      setError(err?.message || "Could not start the download");
      setSaving(false);
    }
  };

  const files = staged?.files || [];
  const customSize = module?.size === "custom" && Number(module.width) > 0;
  const form = (
    <>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
        Save to
      </Typography>
      <ToggleButtonGroup
        exclusive
        color="primary"
        value={place}
        onChange={(_, next) => next && setPlace(next)}
        size="small"
        sx={{ mb: 1 }}
      >
        {places.map((item) => (
          <ToggleButton key={item.id} value={item.id}>
            {item.label}
          </ToggleButton>
        ))}
      </ToggleButtonGroup>
      {loading ? (
        <Box sx={{ display: "flex", alignItems: "center", gap: 1, py: 2 }}>
          <CircularProgress size={18} />
          <Typography variant="body2" color="text.secondary">
            Reading the torrent…
          </Typography>
        </Box>
      ) : null}
      {error ? (
        <Typography variant="body2" color="error.main" sx={{ mb: 1 }}>
          {error}
        </Typography>
      ) : null}
      {files.length > 0 ? (
        <Box
          data-dnd-scroll="true"
          sx={{
            flex: "1 1 auto",
            minHeight: 0,
            maxHeight: overlay ? "none" : 320,
            overflow: "auto",
            ...moduleScrollbarSx,
          }}
        >
          <FormControlLabel
            control={
              <Checkbox
                color="primary"
                checked={selected.length === files.length}
                indeterminate={selected.length > 0 && selected.length < files.length}
                onChange={(_, checked) =>
                  setSelected(checked ? files.map((file) => file.index) : [])
                }
              />
            }
            label="All files"
          />
          <List dense sx={{ py: 0 }}>
            {files.map((file) => (
              <ListItem key={file.index} disablePadding>
                <FormControlLabel
                  sx={{ alignItems: "flex-start", ml: 0, mr: 0, width: "100%" }}
                  control={
                    <Checkbox
                      color="primary"
                      checked={selected.includes(file.index)}
                      onChange={() => toggle(file.index)}
                    />
                  }
                  label={
                    <Box>
                      <Typography variant="body2" sx={{ overflowWrap: "anywhere" }}>
                        {fileLabel(file.name)}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {bytesToHumanReadable(file.size || 0)}
                      </Typography>
                    </Box>
                  }
                />
              </ListItem>
            ))}
          </List>
        </Box>
      ) : null}
      <Box sx={{ display: "flex", justifyContent: "flex-end", gap: 1, mt: overlay ? "auto" : 1, pt: 1 }}>
        <Button onClick={close} disabled={saving} sx={{ textTransform: "none" }}>
          Cancel
        </Button>
        <Button
          color="primary"
          onClick={start}
          disabled={loading || saving || selected.length === 0}
          sx={{ textTransform: "none" }}
        >
          {saving ? "Starting" : "Download"}
        </Button>
      </Box>
    </>
  );

  if (overlay) {
    return (
      <SettingsModal
        open
        docked
        zIndex={1400}
        onClose={close}
        paperSx={downloadPaperSx}
        title={
          <SectionTitle
            icon={SECTIONS.downloadOptions.icon}
            title={module.torrentName || SECTIONS.downloadOptions.title}
          />
        }
      >
        <Box sx={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}>{form}</Box>
      </SettingsModal>
    );
  }

  return (
    <Module
      moduleConfig={module}
      onDelete={close}
      deleteTooltip="Cancel"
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
        title={module.torrentName || SECTIONS.downloadOptions.title}
        icon={SECTIONS.downloadOptions.icon}
      >
        {form}
      </InfoCard>
    </Module>
  );
}
