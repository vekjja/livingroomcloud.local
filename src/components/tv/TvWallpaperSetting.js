/**
 * The TV wallpaper, in Settings: a picture of your own for the TV to show
 * in place of the logo while nothing plays. It is offered on a device that
 * has a TV plugged in.
 */

import React, { useRef, useState } from "react";
import { Box, Button, CircularProgress, Typography } from "@mui/material";
import ImageRoundedIcon from "@mui/icons-material/ImageRounded";
import RestartAltRoundedIcon from "@mui/icons-material/RestartAltRounded";
import { MUTED, SettingsSection } from "../deviceSettings/settingsUi";
import { notify } from "../../utils/notify";
import { resetTvWallpaper, setTvWallpaper, tvWallpaperUrl, useTvStatus } from "../../utils/tv";

// The TV is driven at 1080p. A bigger picture would only take longer to
// send, and the smallest Pi cannot show one much larger.
const MAX_WIDTH = 1920;
const MAX_HEIGHT = 1080;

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

export default function TvWallpaperSetting() {
  const status = useTvStatus();
  const inputRef = useRef(null);
  const [busy, setBusy] = useState(false);

  if (!status?.available) return null;
  const custom = status.wallpaper > 0;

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

  const choose = (event) => {
    const file = event.target.files?.[0];
    // The same file can be picked again after this.
    event.target.value = "";
    if (!file) return;
    run(async () => setTvWallpaper(await fitForTv(file)), "The picture could not be sent to the TV");
  };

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
            alt={custom ? "Your TV wallpaper" : "The Living Room Cloud logo"}
            src={tvWallpaperUrl(status.wallpaper)}
            sx={{ width: "100%", height: "100%", objectFit: "contain", display: "block", opacity: busy ? 0.4 : 1 }}
          />
          {busy ? (
            <Box sx={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center" }}>
              <CircularProgress size={28} />
            </Box>
          ) : null}
        </Box>
        <Box sx={{ minWidth: 0, flex: "1 1 200px", textAlign: "left" }}>
          <Typography sx={{ fontSize: "0.9375rem", fontWeight: 600 }}>
            {custom ? "Your picture" : "The Living Room Cloud logo"}
          </Typography>
          <Typography sx={{ fontSize: "0.8125rem", color: MUTED, mt: 0.25 }}>
            A wide picture fills the screen. The TV shows it at once when it is idle, and behind songs that have no
            cover.
          </Typography>
          <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1, mt: 1.25 }}>
            <Button
              size="small"
              variant="outlined"
              startIcon={<ImageRoundedIcon />}
              disabled={busy}
              onClick={() => inputRef.current?.click()}
              sx={{ textTransform: "none", borderRadius: 5, borderColor: "rgba(255,255,255,0.25)", color: "text.primary" }}
            >
              {custom ? "Choose another" : "Choose a picture"}
            </Button>
            {custom ? (
              <Button
                size="small"
                variant="outlined"
                startIcon={<RestartAltRoundedIcon />}
                disabled={busy}
                onClick={() => run(resetTvWallpaper, "The logo could not be put back")}
                sx={{ textTransform: "none", borderRadius: 5, borderColor: "rgba(255,255,255,0.25)", color: "text.primary" }}
              >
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
    </SettingsSection>
  );
}
