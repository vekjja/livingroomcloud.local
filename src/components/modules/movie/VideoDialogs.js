import React, { useEffect, useState } from "react";
import { Box, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, TextField, Typography } from "@mui/material";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import { notify } from "../../../utils/notify";
import {
  changesSentence,
  convertVideo,
  deleteVideo,
  deleteVideoGroup,
  fetchVideoTracks,
  keepsOriginal,
  liveVideos,
  refreshVideoMetadata,
  rememberKeepOriginal,
  renameVideo,
  renameVideoGroup,
  switchVideoAudio,
} from "../../../utils/videoLibrary";
import { libraryTitle } from "./libraryModel";

// Both dialogs are about one video from the library, or about a group of
// them: { scope: "show" or "season", title, year, season }.

// useWork runs one piece of work on the device at a time. `busy` names it,
// and `error` says what went wrong with the last one. The library is read
// again before the dialog closes, so that it already shows what was done.
function useWork(onClose) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const run = async (name, work) => {
    if (busy) return;
    setBusy(name);
    setError("");
    try {
      await work();
      await liveVideos.refresh().catch(() => {});
      onClose();
    } catch (err) {
      console.error(`🎬 Could not finish (${name}):`, err);
      setError(err.message);
      setBusy("");
    }
  };
  return { busy, error, run };
}

function Problem({ children }) {
  return children ? (
    <Typography variant="body2" color="error" sx={{ mt: 1 }}>
      {children}
    </Typography>
  ) : null;
}

// The sound tracks a video can be switched between. A video with one has
// nothing to choose.
function useAudioTracks(path) {
  const [tracks, setTracks] = useState([]);
  useEffect(() => {
    if (!path) return undefined;
    let current = true;
    fetchVideoTracks(path).then(
      ({ audios }) => current && setTracks(audios.length > 1 ? audios : []),
      (err) => console.warn("🎬 Could not read audio tracks:", err.message)
    );
    return () => {
      current = false;
    };
  }, [path]);
  return tracks;
}

/**
 * The dialog for a video: its name and year, its sound, and converting or
 * deleting it. For a show or a season it only renames.
 * @param {Object} props
 * @param {Object} props.target
 * @param {() => void} props.onClose
 * @param {() => void} props.onDelete - Delete was pressed. It is asked again first.
 * @param {(title: string) => void} props.onRenamed - The new name of a show.
 */
export function EditVideoDialog({ target, onClose, onDelete, onRenamed }) {
  const group = Boolean(target.scope);
  const [name, setName] = useState(() => libraryTitle(target));
  const [year, setYear] = useState(target.year ? String(target.year) : "");
  // Whether a conversion keeps the original beside the MP4, for the TV.
  const [keep, setKeep] = useState(keepsOriginal);
  const tracks = useAudioTracks(group || target.convert ? "" : target.path);
  const { busy, error, run } = useWork(onClose);
  const working = Boolean(busy);
  const named = name.trim();

  const rename = () =>
    run("name", async () => {
      if (!group) {
        await renameVideo(target.path, named, Number(year) || 0);
        return;
      }
      await renameVideoGroup(target.title, target.season, named, Number(year) || 0);
      if (target.scope === "show") onRenamed(named);
    });

  // The Conversions window shows how it goes.
  const convert = () =>
    run("convert", async () => {
      rememberKeepOriginal(keep);
      await convertVideo(target.path, keep);
      notify(`${libraryTitle(target)} is being converted. It is back in the library when that is done.`, { title: "Converting" });
    });

  return (
    <Dialog open onClose={working ? undefined : onClose} fullWidth maxWidth="xs">
      <DialogTitle>{group ? `Rename ${target.scope}` : "Video"}</DialogTitle>
      <DialogContent>
        <TextField
          autoFocus
          fullWidth
          margin="dense"
          label="Name"
          value={name}
          onChange={(event) => setName(event.target.value)}
          disabled={working}
        />
        <TextField
          fullWidth
          margin="dense"
          label="Year"
          value={year}
          onChange={(event) => setYear(event.target.value.replace(/\D/g, "").slice(0, 4))}
          disabled={working}
          inputProps={{ inputMode: "numeric" }}
        />
        {target.convert ? (
          <Box sx={{ mt: 2, display: "flex", flexDirection: "column", gap: 0.5, alignItems: "flex-start" }}>
            <Typography variant="caption" color="text.secondary">
              Watching in a browser
            </Typography>
            <Typography variant="body2">
              {target.changes?.length
                ? `Your TV can play this one as is. Browsers need a quick touch-up first: ${changesSentence(target.changes)}.`
                : "Your TV can play this one as is. Browsers need it converted first."}
            </Typography>
            <FormControlLabel
              control={<Checkbox size="small" checked={keep} onChange={(event) => setKeep(event.target.checked)} disabled={working} />}
              label={<Typography variant="body2">Keep the original too, for the TV</Typography>}
            />
            <Button variant="outlined" onClick={convert} disabled={working}>
              {busy === "convert" ? "Asking" : "Convert for browsers"}
            </Button>
          </Box>
        ) : null}
        {target.original ? (
          <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
            Two copies, one video: browsers get the MP4 and the TV gets the original.
          </Typography>
        ) : null}
        {tracks.length ? (
          <Box sx={{ mt: 2, display: "flex", flexDirection: "column", gap: 1 }}>
            <Typography variant="caption" color="text.secondary">
              Audio
            </Typography>
            {tracks.map((track) => {
              const on = track.index === 0;
              return (
                <Button
                  key={track.index}
                  variant="outlined"
                  disabled={on || working}
                  onClick={() => run("audio", () => switchVideoAudio(target.path, track.index))}
                  sx={{ justifyContent: "flex-start", color: "text.primary" }}
                >
                  {on ? `${track.label} · current` : track.label}
                </Button>
              );
            })}
          </Box>
        ) : null}
        <Problem>{error}</Problem>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        {group ? null : (
          <Button color="error" startIcon={<DeleteOutlineIcon />} disabled={working} onClick={onDelete} sx={{ mr: "auto" }}>
            Delete
          </Button>
        )}
        <Button onClick={rename} disabled={working || !named}>
          {busy === "name" ? "Saving" : "Save name"}
        </Button>
        {group ? null : (
          <Button
            onClick={() => run("metadata", () => refreshVideoMetadata(target.path, named, Number(year) || 0))}
            disabled={working || !named}
          >
            {busy === "metadata" ? "Updating" : "Update metadata"}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}

/** DeleteVideoDialog asks before a video, a season or a whole show is deleted. */
export function DeleteVideoDialog({ target, onClose }) {
  const { scope, season } = target;
  const { busy, error, run } = useWork(onClose);
  const title = libraryTitle(target);
  const question = {
    show: `Delete ${title} and every season? This removes the videos and their library records.`,
    season: `Delete ${title}, season ${season}? This removes the videos in this season and their library records.`,
  }[scope];
  return (
    <Dialog open onClose={busy ? undefined : onClose}>
      <DialogTitle>{scope ? "Delete videos" : "Delete video"}</DialogTitle>
      <DialogContent>
        <Typography variant="body2">
          {question || `Delete ${title}? This removes the video file and its library entry.`}
        </Typography>
        <Problem>{error}</Problem>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={Boolean(busy)}>
          Cancel
        </Button>
        <Button
          color="error"
          onClick={() => run("delete", () => (scope ? deleteVideoGroup(title, season) : deleteVideo(target.path)))}
          disabled={Boolean(busy)}
        >
          {busy ? "Deleting" : "Delete"}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
