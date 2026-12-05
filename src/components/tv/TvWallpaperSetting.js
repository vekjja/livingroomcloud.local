/**
 * The TV wallpaper, in Settings: what the TV shows while nothing plays. It
 * is the logo, or one picture of your own, or the pictures in a folder on
 * the device, which can follow each other. It is offered on a device that
 * has a TV plugged in.
 */

import React, { useRef, useState } from "react";
import { Box, Button, CircularProgress, MenuItem, Select, Switch, Typography } from "@mui/material";
import FolderOpenOutlinedIcon from "@mui/icons-material/FolderOpenOutlined";
import ImageRoundedIcon from "@mui/icons-material/ImageRounded";
import RestartAltRoundedIcon from "@mui/icons-material/RestartAltRounded";
import SectionTitle from "../common/SectionTitle";
import SettingsModal from "../common/SettingsModal";
import FileBrowser from "../toolbar/files/FileBrowser";
import { MUTED, SettingsSection } from "../deviceSettings/settingsUi";
import { notify } from "../../utils/notify";
import { resetTvWallpaper, setTvPictures, setTvWallpaper, tvWallpaperUrl, useTvStatus } from "../../utils/tv";

// The TV is driven at 1080p. A bigger picture would only take longer to
// send, and the smallest Pi cannot show one much larger.
const MAX_WIDTH = 1920;
const MAX_HEIGHT = 1080;

// How long a picture from a folder stays, in seconds.
const TIMES = [
  [10, "10 seconds"],
  [30, "30 seconds"],
  [60, "1 minute"],
  [300, "5 minutes"],
  [900, "15 minutes"],
  [3600, "1 hour"],
];

const PICKER_CONFIG = {};

const buttonSx = { textTransform: "none", borderRadius: 5, borderColor: "rgba(255,255,255,0.25)", color: "text.primary" };

function open(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("This browser cannot open that picture"));
    };
    image.src = url;
  });
}

// fitForTv makes a JPEG of the picture that is no larger than the TV's
// screen. The browser reads the file, so it is turned the right way up and
// can be any kind of picture this browser shows. Its shape is kept: the TV
// puts black bars beside a picture that is not as wide as the screen.
async function fitForTv(file) {
  const image = await open(file);
  const width = image.naturalWidth;
  const height = image.naturalHeight;
  if (!(width > 0) || !(height > 0)) throw new Error("This browser cannot open that picture");
  const scale = Math.min(1, MAX_WIDTH / width, MAX_HEIGHT / height);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext("2d");
  // A picture with see-through parts gets black behind them, as on the TV.
  context.fillStyle = "#000";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
  if (!blob) throw new Error("This browser could not prepare that picture");
  return blob;
}

function folderName(path) {
  return String(path || "").split("/").filter(Boolean).pop() || path || "";
}

function OptionRow({ label, detail, children }) {
  return (
    <Box sx={{ display: "flex", alignItems: "center", gap: 1.5, px: 1.5, py: 1, borderTop: "1px solid rgba(255,255,255,0.06)" }}>
      <Box sx={{ minWidth: 0, flex: "1 1 auto", textAlign: "left" }}>
        <Typography sx={{ fontSize: "0.875rem", fontWeight: 600 }}>{label}</Typography>
        {detail ? <Typography sx={{ fontSize: "0.75rem", color: MUTED }}>{detail}</Typography> : null}
      </Box>
      {children}
    </Box>
  );
}

export default function TvWallpaperSetting() {
  const status = useTvStatus();
  const inputRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState(false);

  if (!status?.available) return null;
  const show = status.slideshow || {};
  const folder = show.folder || "";
  const custom = status.wallpaper > 0;
  const count = Number(status.slides) || 0;

  const run = async (work, failed) => {
    setBusy(true);
    try {
      await work();
    } catch (err) {
      notify(err?.message || failed, { severity: "error", title: "TV wallpaper" });
    } finally {
      setBusy(false);
    }
  };

  // One picture takes the place of a folder, and the other way round.
  const choose = (event) => {
    const file = event.target.files?.[0];
    // The same file can be picked again after this.
    event.target.value = "";
    if (!file) return;
    run(async () => {
      await setTvWallpaper(await fitForTv(file));
      if (folder) await setTvPictures({ ...show, folder: "" });
    }, "The picture could not be sent to the TV");
  };

  const change = (next) => run(() => setTvPictures({ ...show, ...next }), "The setting could not be saved");

  const useLogo = () =>
    run(async () => {
      if (folder) await setTvPictures({ ...show, folder: "" });
      if (custom) await resetTvWallpaper();
    }, "The logo could not be put back");

  const what = folder
    ? `Pictures from ${folderName(folder)}`
    : custom
    ? "Your picture"
    : "The Living Room Cloud logo";
  const detail = folder
    ? `${count} ${count === 1 ? "picture" : "pictures"} in ${folder}. The TV shows them while it is idle, and behind songs that have no cover.`
    : "A wide picture fills the screen. The TV shows it at once when it is idle, and behind songs that have no cover.";

  return (
    <SettingsSection title="TV wallpaper" description="What the TV shows while nothing is playing.">
      <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 2, p: 1.5 }}>
        <Box
          sx={{
            position: "relative",
            width: 208,
            maxWidth: "100%",
            aspectRatio: "16 / 9",
            flex: "0 0 auto",
            borderRadius: 1.5,
            overflow: "hidden",
            bgcolor: "#000",
            boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.12)",
          }}
        >
          <Box
            component="img"
            alt={what}
            src={tvWallpaperUrl(status.picture || status.wallpaper)}
            sx={{ width: "100%", height: "100%", objectFit: "contain", display: "block", opacity: busy ? 0.4 : 1 }}
          />
          {busy ? (
            <Box sx={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center" }}>
              <CircularProgress size={28} />
            </Box>
          ) : null}
        </Box>
        <Box sx={{ minWidth: 0, flex: "1 1 200px", textAlign: "left" }}>
          <Typography sx={{ fontSize: "0.9375rem", fontWeight: 600 }}>{what}</Typography>
          <Typography sx={{ fontSize: "0.8125rem", color: MUTED, mt: 0.25 }}>{detail}</Typography>
          <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1, mt: 1.25 }}>
            <Button size="small" variant="outlined" startIcon={<ImageRoundedIcon />} disabled={busy} onClick={() => inputRef.current?.click()} sx={buttonSx}>
              {custom && !folder ? "Choose another" : "Choose a picture"}
            </Button>
            <Button size="small" variant="outlined" startIcon={<FolderOpenOutlinedIcon />} disabled={busy} onClick={() => setPicking(true)} sx={buttonSx}>
              {folder ? "Choose another folder" : "Use a folder"}
            </Button>
            {custom || folder ? (
              <Button size="small" variant="outlined" startIcon={<RestartAltRoundedIcon />} disabled={busy} onClick={useLogo} sx={buttonSx}>
                Use the logo
              </Button>
            ) : null}
          </Box>
          <Box
            component="input"
            ref={inputRef}
            type="file"
            accept="image/*"
            aria-label="Choose a picture for the TV"
            onChange={choose}
            sx={{ display: "none" }}
          />
        </Box>
      </Box>

      {folder ? (
        <>
          <OptionRow label="Shuffle the pictures" detail="Move on to another picture after a while. Off, the first one stays.">
            <Switch
              checked={Boolean(show.shuffle)}
              disabled={busy}
              onChange={(event) => change({ shuffle: event.target.checked })}
              inputProps={{ "aria-label": "Shuffle the pictures" }}
            />
          </OptionRow>
          <OptionRow label="Change every" detail="How long each picture stays on the TV.">
            <Select
              size="small"
              value={TIMES.some(([seconds]) => seconds === show.every) ? show.every : 60}
              disabled={busy || !show.shuffle}
              onChange={(event) => change({ every: Number(event.target.value) })}
              inputProps={{ "aria-label": "Change every" }}
              sx={{ minWidth: 132, fontSize: "0.875rem" }}
            >
              {TIMES.map(([seconds, label]) => (
                <MenuItem key={seconds} value={seconds}>
                  {label}
                </MenuItem>
              ))}
            </Select>
          </OptionRow>
          <OptionRow label="Random order" detail="Pick the next picture by chance. Off, they follow the order of their names.">
            <Switch
              checked={Boolean(show.random)}
              disabled={busy || !show.shuffle}
              onChange={(event) => change({ random: event.target.checked })}
              inputProps={{ "aria-label": "Random order" }}
            />
          </OptionRow>
        </>
      ) : null}

      {picking ? (
        <SettingsModal
          open
          zIndex={1500}
          onClose={() => setPicking(false)}
          maxWidth={false}
          fullWidth={false}
          title={<SectionTitle icon={FolderOpenOutlinedIcon} title="Pictures for the TV" />}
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
            <FileBrowser
              config={PICKER_CONFIG}
              deviceOnline
              startPath={folder}
              onCancelPick={() => setPicking(false)}
              onPickFolder={(picked) => {
                setPicking(false);
                // A new folder starts with its pictures following each other.
                const first = !folder;
                change({ folder: picked.path, ...(first ? { shuffle: true, every: show.every || 60 } : null) });
              }}
            />
          </Box>
        </SettingsModal>
      ) : null}
    </SettingsSection>
  );
}
