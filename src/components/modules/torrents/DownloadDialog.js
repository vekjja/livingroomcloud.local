import React, { useEffect, useState } from "react";
import {
  Box,
  Button,
  Checkbox,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  List,
  ListItem,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from "@mui/material";
import { bytesToHumanReadable } from "../../../utils/format";
import { beginTorrent, discardTorrent, stageTorrent } from "../../../utils/torrents";

const places = [
  { id: "/Videos", label: "Videos" },
  { id: "/Music", label: "Music" },
];

function fileLabel(name) {
  const parts = String(name || "").split("/");
  return parts[parts.length - 1] || name;
}

export default function DownloadDialog({ hit, onClose, onStarted }) {
  const [staged, setStaged] = useState(null);
  const [selected, setSelected] = useState([]);
  const [place, setPlace] = useState("/Videos");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    stageTorrent(hit.url)
      .then((next) => {
        if (cancelled) {
          if (next?.hash) discardTorrent(next.hash).catch(() => {});
          return;
        }
        const files = Array.isArray(next.files) ? next.files : [];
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
    };
  }, [hit.url]);

  const close = () => {
    if (staged?.hash && !saving) discardTorrent(staged.hash).catch(() => {});
    onClose();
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
      onStarted();
    } catch (err) {
      setError(err?.message || "Could not start the download");
      setSaving(false);
    }
  };

  const files = staged?.files || [];

  return (
    <Dialog open onClose={close} fullWidth maxWidth="sm">
      <DialogTitle>{hit.name}</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
          Save to
        </Typography>
        <ToggleButtonGroup
          exclusive
          value={place}
          onChange={(_, next) => next && setPlace(next)}
          size="small"
          sx={{ mb: 2 }}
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
          <>
            <FormControlLabel
              control={
                <Checkbox
                  checked={selected.length === files.length}
                  indeterminate={selected.length > 0 && selected.length < files.length}
                  onChange={(_, checked) =>
                    setSelected(checked ? files.map((file) => file.index) : [])
                  }
                />
              }
              label="All files"
            />
            <List dense sx={{ maxHeight: 320, overflow: "auto" }}>
              {files.map((file) => (
                <ListItem key={file.index} disablePadding>
                  <FormControlLabel
                    sx={{ alignItems: "flex-start", ml: 0, mr: 0, width: "100%" }}
                    control={
                      <Checkbox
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
          </>
        ) : null}
      </DialogContent>
      <DialogActions>
        <Button onClick={close} disabled={saving}>
          Cancel
        </Button>
        <Button
          variant="contained"
          onClick={start}
          disabled={loading || saving || selected.length === 0}
        >
          {saving ? "Starting" : "Download"}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
