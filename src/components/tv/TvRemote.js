/**
 * The remote for the TV: the screen plugged into the device. While a video
 * or music plays there, this bar sits under the dashboard on every phone
 * and computer that has it open, so anyone in the room can pause, skip, or
 * stop. With nothing on the TV it takes no space. A video player card that
 * is open shows the controls for a video itself, and this bar leaves them
 * to it.
 *
 * A phone is different. There a window, such as the library, covers the
 * whole dashboard and the player card with it. So on a phone the bar is
 * always there while the TV plays, and it stays above those windows, which
 * end where it begins.
 */

import React, { useEffect, useRef, useState } from "react";
import { Box, IconButton, ListItemIcon, Menu, MenuItem, Slider, Tooltip, Typography, useMediaQuery } from "@mui/material";
import { useTheme } from "@mui/material/styles";
import AudiotrackRoundedIcon from "@mui/icons-material/AudiotrackRounded";
import CheckRoundedIcon from "@mui/icons-material/CheckRounded";
import ClosedCaptionRoundedIcon from "@mui/icons-material/ClosedCaptionRounded";
import ExpandLessRoundedIcon from "@mui/icons-material/ExpandLessRounded";
import ExpandMoreRoundedIcon from "@mui/icons-material/ExpandMoreRounded";
import Forward10RoundedIcon from "@mui/icons-material/Forward10Rounded";
import HdRoundedIcon from "@mui/icons-material/HdRounded";
import PauseRoundedIcon from "@mui/icons-material/PauseRounded";
import PlayArrowRoundedIcon from "@mui/icons-material/PlayArrowRounded";
import RepeatOneRoundedIcon from "@mui/icons-material/RepeatOneRounded";
import RepeatRoundedIcon from "@mui/icons-material/RepeatRounded";
import Replay10RoundedIcon from "@mui/icons-material/Replay10Rounded";
import ShuffleRoundedIcon from "@mui/icons-material/ShuffleRounded";
import SkipNextRoundedIcon from "@mui/icons-material/SkipNextRounded";
import SkipPreviousRoundedIcon from "@mui/icons-material/SkipPreviousRounded";
import StopRoundedIcon from "@mui/icons-material/StopRounded";
import TvRoundedIcon from "@mui/icons-material/TvRounded";
import VolumeDownRoundedIcon from "@mui/icons-material/VolumeDownRounded";
import VolumeOffRoundedIcon from "@mui/icons-material/VolumeOffRounded";
import VolumeUpRoundedIcon from "@mui/icons-material/VolumeUpRounded";
import { Scrubber, formatClock } from "../modules/movie/PlayerControls";
import { ArtTile } from "../modules/music/musicUi";
import { tvPress, useTvHosted, useTvStatus } from "../../utils/tv";
import { useTvControls } from "./useTvControls";
import { useTvMedia } from "./tvMedia";
import TvResolutionMenu, { canChooseResolution, resolutionLabel } from "./TvResolutionMenu";

const MUTED = "rgba(255, 255, 255, 0.62)";
const REPEAT_NEXT = { off: "all", all: "one", one: "off" };
const REPEAT_LABEL = { off: "Repeat is off", all: "Repeating all songs", one: "Repeating this song" };

function RemoteButton({ label, onClick, disabled, active, large, children }) {
  return (
    <Tooltip title={label} disableTouchListener>
      <span>
        <IconButton
          aria-label={label}
          onClick={onClick}
          disabled={disabled}
          sx={{
            width: large ? 44 : 38,
            height: large ? 44 : 38,
            flex: "0 0 auto",
            color: large ? "#000" : active ? "primary.main" : "rgba(255,255,255,0.85)",
            bgcolor: large ? "primary.main" : "transparent",
            "&:hover": { bgcolor: large ? "primary.light" : "rgba(255,255,255,0.1)" },
            "&.Mui-disabled": {
              color: large ? "rgba(0,0,0,0.4)" : "rgba(255,255,255,0.25)",
              bgcolor: large ? "rgba(255,255,255,0.2)" : "transparent",
            },
            "& svg": { fontSize: large ? 28 : 22 },
          }}
        >
          {children}
        </IconButton>
      </span>
    </Tooltip>
  );
}

export default function TvRemote() {
  const status = useTvStatus();
  const [open, setOpen] = useState(false);
  const [audioMenu, setAudioMenu] = useState(null);
  const [subMenu, setSubMenu] = useState(null);
  const [modeMenu, setModeMenu] = useState(null);
  const controls = useTvControls(status);
  const hosted = useTvHosted();
  const shown = useTvMedia(status);
  const theme = useTheme();
  const phone = useMediaQuery(theme.breakpoints.down("sm"));
  const sectionRef = useRef(null);

  const visible = Boolean(shown) && (phone || !(hosted && status.kind === "video"));
  const pinned = visible && phone;

  // The windows on a phone stop above the bar. This tells them how tall it is.
  useEffect(() => {
    const root = document.documentElement;
    const node = sectionRef.current;
    if (!pinned || !node) return undefined;
    const measure = () => root.style.setProperty("--tv-remote-height", `${Math.ceil(node.getBoundingClientRect().height)}px`);
    measure();
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    observer?.observe(node);
    return () => {
      observer?.disconnect();
      root.style.removeProperty("--tv-remote-height");
    };
  }, [pinned]);

  if (!visible) return null;

  const { duration, position, seekable, volume, seekTo, changeVolume } = controls;
  const quiet = status.muted || volume === 0;
  const VolumeIcon = quiet ? VolumeOffRoundedIcon : volume < 0.5 ? VolumeDownRoundedIcon : VolumeUpRoundedIcon;
  const several = status.count > 1;
  const music = status.kind === "music";
  const audios = status.audios || [];
  const subtitles = status.subtitles || [];

  const tick = (on) => (
    <ListItemIcon sx={{ minWidth: 28, color: "primary.main" }}>{on ? <CheckRoundedIcon fontSize="small" /> : null}</ListItemIcon>
  );
  const menuProps = {
    anchorOrigin: { vertical: "top", horizontal: "center" },
    transformOrigin: { vertical: "bottom", horizontal: "center" },
    slotProps: {
      paper: {
        sx: {
          minWidth: 180,
          bgcolor: "rgba(24, 24, 24, 0.96)",
          backgroundImage: "none",
          border: "1px solid rgba(255,255,255,0.1)",
          borderRadius: 2,
          "& .MuiMenuItem-root": { fontSize: "0.875rem", minHeight: 36 },
        },
      },
    },
  };

  return (
    <Box
      component="section"
      aria-label="TV remote"
      data-app-chrome=""
      ref={sectionRef}
      sx={{
        flex: "0 0 auto",
        width: "100%",
        boxSizing: "border-box",
        // Above a window (1300), below a message (1400).
        ...(pinned ? { position: "relative", zIndex: 1350, bgcolor: "background.default" } : null),
        px: { xs: 1, sm: 2 },
        pt: 1,
        pb: "calc(8px + env(safe-area-inset-bottom, 0px))",
        containerType: "inline-size",
      }}
    >
      <Box
        sx={{
          position: "relative",
          overflow: "hidden",
          maxWidth: 760,
          mx: "auto",
          borderRadius: 3,
          bgcolor: "rgba(28, 30, 32, 0.96)",
          border: "1px solid rgba(255,255,255,0.1)",
          boxShadow: "0 -6px 30px rgba(0,0,0,0.45)",
          textAlign: "left",
        }}
      >
        {/* A line along the top edge shows how far in the TV is. */}
        {!open ? (
          <Box sx={{ position: "absolute", top: 0, left: 0, right: 0, height: 3, bgcolor: "rgba(255,255,255,0.12)" }}>
            <Box sx={{ height: "100%", width: `${duration > 0 ? Math.min(100, (position / duration) * 100) : 0}%`, bgcolor: "primary.main" }} />
          </Box>
        ) : null}

        {open ? (
          <Box sx={{ px: 2, pt: 1.5 }}>
            <Scrubber
              value={position}
              duration={duration}
              disabled={!seekable}
              onScrub={controls.scrubTo}
              onCommit={seekTo}
            />
            <Box sx={{ display: "flex", justifyContent: "space-between", mt: -0.25, fontSize: "0.75rem", color: MUTED, fontVariantNumeric: "tabular-nums" }}>
              <span>{formatClock(position)}</span>
              <span>{formatClock(duration)}</span>
            </Box>
            <Box sx={{ display: "flex", alignItems: "center", gap: 0.25, mt: 0.5, flexWrap: "wrap" }}>
              <RemoteButton label="Back 10 seconds" onClick={() => controls.skip(-1)} disabled={!seekable}>
                <Replay10RoundedIcon />
              </RemoteButton>
              <RemoteButton label="Forward 10 seconds" onClick={() => controls.skip(1)} disabled={!seekable}>
                <Forward10RoundedIcon />
              </RemoteButton>
              <RemoteButton label={status.muted ? "Unmute" : "Mute"} onClick={controls.toggleMute}>
                <VolumeIcon />
              </RemoteButton>
              <Slider
                size="small"
                aria-label="TV volume"
                min={0}
                max={1}
                step={0.01}
                value={status.muted ? 0 : volume}
                onChange={(_, value) => changeVolume(value)}
                sx={{
                  flex: "1 1 80px",
                  minWidth: 60,
                  maxWidth: 180,
                  mx: 1,
                  color: "#fff",
                  "& .MuiSlider-rail": { opacity: 0.3 },
                  "& .MuiSlider-thumb": { width: 12, height: 12 },
                }}
              />
              <Box sx={{ flex: "1 1 auto" }} />
              {music ? (
                <>
                  <RemoteButton
                    label={status.shuffle ? "Shuffle is on" : "Shuffle"}
                    active={status.shuffle}
                    disabled={!several}
                    onClick={() => tvPress("shuffle", !status.shuffle)}
                  >
                    <ShuffleRoundedIcon />
                  </RemoteButton>
                  <RemoteButton
                    label={REPEAT_LABEL[status.repeat] || REPEAT_LABEL.off}
                    active={status.repeat !== "off"}
                    onClick={() => tvPress("repeat", REPEAT_NEXT[status.repeat] || "all")}
                  >
                    {status.repeat === "one" ? <RepeatOneRoundedIcon /> : <RepeatRoundedIcon />}
                  </RemoteButton>
                </>
              ) : null}
              {audios.length > 1 ? (
                <RemoteButton label="Audio" onClick={(event) => setAudioMenu(event.currentTarget)}>
                  <AudiotrackRoundedIcon />
                </RemoteButton>
              ) : null}
              {subtitles.length > 0 ? (
                <RemoteButton label="Subtitles" active={status.subtitle > 0} onClick={(event) => setSubMenu(event.currentTarget)}>
                  <ClosedCaptionRoundedIcon />
                </RemoteButton>
              ) : null}
              {canChooseResolution(status) && !music ? (
                <RemoteButton
                  label={`Resolution${status.display ? `: ${resolutionLabel(status.display)}` : ""}`}
                  active={Boolean(status.mode)}
                  onClick={(event) => setModeMenu(event.currentTarget)}
                >
                  <HdRoundedIcon />
                </RemoteButton>
              ) : null}
            </Box>
          </Box>
        ) : null}

        <Box sx={{ display: "flex", alignItems: "center", gap: 0.5, px: 1.25, py: 1 }}>
          {shown.art ? (
            <Box
              component="img"
              alt=""
              src={shown.art}
              sx={{ width: 34, height: 48, objectFit: "cover", borderRadius: 1, flex: "0 0 auto", bgcolor: "#000" }}
            />
          ) : shown.info ? (
            <ArtTile info={shown.info} size={44} />
          ) : (
            <Box
              sx={{
                width: 44,
                height: 44,
                flex: "0 0 auto",
                borderRadius: 1.25,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                bgcolor: "rgba(255,255,255,0.08)",
                color: "primary.main",
              }}
            >
              <TvRoundedIcon />
            </Box>
          )}
          <Box sx={{ minWidth: 0, flex: "1 1 auto", ml: 0.75 }}>
            <Typography noWrap sx={{ fontSize: "0.9375rem", fontWeight: 700, lineHeight: 1.3 }}>
              {shown.title}
            </Typography>
            <Typography noWrap sx={{ fontSize: "0.75rem", color: MUTED, display: "flex", alignItems: "center", gap: 0.5 }}>
              <TvRoundedIcon sx={{ fontSize: 14, color: "primary.main" }} />
              <Box component="span" sx={{ overflow: "hidden", textOverflow: "ellipsis" }}>
                {["On the TV", shown.detail].filter(Boolean).join(" · ")}
              </Box>
            </Typography>
          </Box>
          {several ? (
            <Box sx={{ display: "flex", "@container (max-width: 420px)": { display: open ? "flex" : "none" } }}>
              <RemoteButton label="Previous" onClick={() => tvPress("previous")}>
                <SkipPreviousRoundedIcon />
              </RemoteButton>
            </Box>
          ) : null}
          <RemoteButton large label={status.paused ? "Play" : "Pause"} onClick={() => tvPress("toggle")} disabled={status.loading}>
            {status.paused ? <PlayArrowRoundedIcon /> : <PauseRoundedIcon />}
          </RemoteButton>
          {several ? (
            <RemoteButton label="Next" onClick={() => tvPress("next")}>
              <SkipNextRoundedIcon />
            </RemoteButton>
          ) : null}
          <RemoteButton label="Stop the TV" onClick={() => tvPress("stop")}>
            <StopRoundedIcon />
          </RemoteButton>
          <RemoteButton label={open ? "Fewer controls" : "More controls"} onClick={() => setOpen((on) => !on)}>
            {open ? <ExpandMoreRoundedIcon /> : <ExpandLessRoundedIcon />}
          </RemoteButton>
        </Box>
      </Box>

      <TvResolutionMenu status={status} anchor={modeMenu} onClose={() => setModeMenu(null)} menuProps={menuProps} />
      <Menu anchorEl={audioMenu} open={Boolean(audioMenu)} onClose={() => setAudioMenu(null)} {...menuProps}>
        {audios.map((track) => (
          <MenuItem
            key={track.id}
            selected={track.id === status.audio}
            onClick={() => {
              setAudioMenu(null);
              tvPress("audio", track.id);
            }}
          >
            {tick(track.id === status.audio)}
            {track.label}
          </MenuItem>
        ))}
      </Menu>
      <Menu anchorEl={subMenu} open={Boolean(subMenu)} onClose={() => setSubMenu(null)} {...menuProps}>
        <MenuItem
          selected={!(status.subtitle > 0)}
          onClick={() => {
            setSubMenu(null);
            tvPress("subtitle", 0);
          }}
        >
          {tick(!(status.subtitle > 0))}
          Off
        </MenuItem>
        {subtitles.map((track) => (
          <MenuItem
            key={track.id}
            selected={track.id === status.subtitle}
            onClick={() => {
              setSubMenu(null);
              tvPress("subtitle", track.id);
            }}
          >
            {tick(track.id === status.subtitle)}
            {track.label}
          </MenuItem>
        ))}
      </Menu>
    </Box>
  );
}
