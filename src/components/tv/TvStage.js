/**
 * What the video player card shows while the TV plays a video: the screen
 * plugged into the device has the picture, and the card is its remote. It
 * sits where the video would be and has the same bar of controls, which
 * steer the TV.
 *
 * The card also shows this while videos picked in this browser go to the
 * TV and the TV has none at the moment. Then it names the video the card
 * holds, and Play sends that one to the TV.
 */

import React, { useState } from "react";
import { Box, ListItemIcon, Menu, MenuItem, Typography } from "@mui/material";
import AudiotrackRoundedIcon from "@mui/icons-material/AudiotrackRounded";
import CheckRoundedIcon from "@mui/icons-material/CheckRounded";
import ClosedCaptionRoundedIcon from "@mui/icons-material/ClosedCaptionRounded";
import Forward10RoundedIcon from "@mui/icons-material/Forward10Rounded";
import HdRoundedIcon from "@mui/icons-material/HdRounded";
import PauseRoundedIcon from "@mui/icons-material/PauseRounded";
import PlayArrowRoundedIcon from "@mui/icons-material/PlayArrowRounded";
import Replay10RoundedIcon from "@mui/icons-material/Replay10Rounded";
import SkipNextRoundedIcon from "@mui/icons-material/SkipNextRounded";
import SkipPreviousRoundedIcon from "@mui/icons-material/SkipPreviousRounded";
import StopRoundedIcon from "@mui/icons-material/StopRounded";
import TvOffRoundedIcon from "@mui/icons-material/TvOffRounded";
import TvRoundedIcon from "@mui/icons-material/TvRounded";
import { ControlButton, Scrubber, VolumeControl, formatClock } from "../modules/movie/PlayerControls";
import { tvPress } from "../../utils/tv";
import { useTvControls } from "./useTvControls";
import TvResolutionMenu, { canChooseResolution, resolutionLabel } from "./TvResolutionMenu";

const menuPaperSx = {
  minWidth: 180,
  bgcolor: "rgba(24, 24, 24, 0.96)",
  backgroundImage: "none",
  border: "1px solid rgba(255,255,255,0.1)",
  borderRadius: 2,
  "& .MuiMenuItem-root": { fontSize: "0.875rem", minHeight: 36 },
};

/**
 * @param {object} props
 * @param {object} props.status what useTvStatus returns
 * @param {boolean} [props.idle] the TV has no video at the moment
 * @param {boolean} [props.empty] and the card has none to send it
 * @param {() => void} [props.onPlay] send the card's video to the TV, or
 *   open the library when it has none
 * @param {string} props.title the show or the film
 * @param {string} [props.subtitle] the episode or the year
 * @param {string} [props.art] the video's picture, shown behind the note
 * @param {() => void} props.onPlayHere bring the video back to this card
 * @param {boolean} [props.busy] a press is on its way to the TV
 */
export default function TvStage({ status, idle, empty, title, subtitle, art, onPlay, onPlayHere, busy }) {
  const tv = useTvControls(status);
  const [audioMenu, setAudioMenu] = useState(null);
  const [subMenu, setSubMenu] = useState(null);
  const [modeMenu, setModeMenu] = useState(null);
  const sharpness = canChooseResolution(status);
  const modeLabel = `Resolution${status.display ? `: ${resolutionLabel(status.display)}` : ""}`;

  const several = status.count > 1;
  const audios = status.audios || [];
  const subtitles = status.subtitles || [];
  const waiting = idle ? Boolean(busy) : Boolean(status.loading);
  // The big button in the middle offers Play.
  const offersPlay = idle ? !empty : Boolean(status.paused);
  const note = idle
    ? waiting
      ? "Starting on the TV"
      : "Plays on the TV"
    : waiting
    ? "Starting on the TV"
    : status.paused
    ? "Paused on the TV"
    : "Playing on the TV";

  const tick = (on) => (
    <ListItemIcon sx={{ minWidth: 28, color: "primary.main" }}>{on ? <CheckRoundedIcon fontSize="small" /> : null}</ListItemIcon>
  );
  const menuProps = {
    anchorOrigin: { vertical: "top", horizontal: "center" },
    transformOrigin: { vertical: "bottom", horizontal: "center" },
    slotProps: { paper: { sx: menuPaperSx } },
  };
  // A press here is for the TV. The card under this must not take it as a
  // press on its own video.
  const keep = (event) => event.stopPropagation();
  // A click on the picture's place pauses and plays, as it does on a video
  // in the browser. The second click of a double click is not another one.
  const toggle = (event) => {
    if (waiting || event.detail > 1) return;
    if (idle) onPlay?.();
    else tvPress("toggle");
  };

  return (
    <Box
      aria-label="Playing on the TV"
      onClick={keep}
      onDoubleClick={keep}
      sx={{
        position: "absolute",
        inset: 0,
        zIndex: 1,
        display: "flex",
        flexDirection: "column",
        bgcolor: "#000",
        overflow: "hidden",
        cursor: "default",
      }}
    >
      {/* The video's own picture, whole and sharp. A soft copy of it fills
          what a picture of another shape leaves empty, and a shade over
          both keeps the words readable. */}
      {art ? (
        <>
          <Box
            component="img"
            alt=""
            src={art}
            sx={{
              position: "absolute",
              inset: 0,
              width: "100%",
              height: "100%",
              objectFit: "cover",
              filter: "blur(18px) brightness(0.45)",
              transform: "scale(1.1)",
              pointerEvents: "none",
            }}
          />
          <Box
            component="img"
            alt=""
            src={art}
            sx={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "contain", pointerEvents: "none" }}
          />
          <Box
            sx={{
              position: "absolute",
              inset: 0,
              background: "radial-gradient(ellipse at center, rgba(0,0,0,0.62), rgba(0,0,0,0.38))",
              pointerEvents: "none",
            }}
          />
        </>
      ) : null}

      <Box
        onClick={toggle}
        sx={{
          position: "relative",
          flex: "1 1 0",
          minHeight: 0,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: 0.5,
          px: 2,
          textAlign: "center",
          cursor: waiting ? "default" : "pointer",
          userSelect: "none",
          textShadow: art ? "0 1px 6px rgba(0,0,0,0.8)" : "none",
          "@container (max-height: 240px)": { "& .tv-badge": { display: "none" } },
          "@container (max-height: 170px)": { "& .tv-note": { display: "none" } },
          "@container (max-height: 130px)": { display: "none" },
        }}
      >
        <Box
          className="tv-badge"
          sx={{
            width: 64,
            height: 64,
            mb: 0.5,
            borderRadius: "50%",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            color: offersPlay ? "#000" : "primary.main",
            bgcolor: offersPlay ? "primary.main" : art ? "rgba(0,0,0,0.55)" : "rgba(255,255,255,0.08)",
            boxShadow: offersPlay ? "0 8px 28px rgba(0,0,0,0.5)" : "none",
            "& svg": { fontSize: offersPlay ? 40 : 34 },
          }}
        >
          {offersPlay ? <PlayArrowRoundedIcon /> : <TvRoundedIcon />}
        </Box>
        <Typography
          className="tv-note"
          sx={{ fontSize: "0.6875rem", fontWeight: 700, letterSpacing: 0.6, textTransform: "uppercase", color: "primary.main" }}
        >
          {note}
        </Typography>
        <Typography noWrap sx={{ maxWidth: "100%", color: "#fff", fontSize: "1.0625rem", fontWeight: 700, lineHeight: 1.3 }}>
          {title}
        </Typography>
        {subtitle ? (
          <Typography noWrap sx={{ maxWidth: "100%", color: "rgba(255,255,255,0.75)", fontSize: "0.8125rem" }}>
            {subtitle}
          </Typography>
        ) : null}
      </Box>

      <Box
        data-no-dnd="true"
        sx={{
          position: "relative",
          flex: "0 0 auto",
          boxSizing: "border-box",
          display: "flex",
          flexDirection: "column",
          minWidth: 0,
          px: 1.25,
          pt: 1,
          pb: 0.75,
          background: "linear-gradient(transparent, rgba(0,0,0,0.7))",
          "@container (max-width: 660px)": { "& .pc-volume-slider": { display: "none" } },
          "@container (max-width: 540px)": { "& .pc-total": { display: "none" } },
          "@container (max-width: 440px)": { "& .pc-skip, & .pc-mode": { display: "none" } },
          "@container (max-width: 330px)": { "& .pc-prev, & .pc-next": { display: "none" } },
          "@container (max-width: 270px)": { "& .pc-volume": { display: "none" } },
          "@container (max-width: 220px)": { "& .pc-time": { display: "none" } },
        }}
      >
        {idle ? (
          <Box sx={{ display: "flex", alignItems: "center", gap: 0.25, minWidth: 0 }}>
            <ControlButton label={empty ? "Open library" : "Play on the TV"} hint={empty ? undefined : "Space"} onClick={onPlay} disabled={waiting}>
              <PlayArrowRoundedIcon />
            </ControlButton>
            <Box sx={{ flex: "1 1 auto", minWidth: 0 }} />
            {sharpness ? (
              <ControlButton label={modeLabel} active={Boolean(status.mode)} onClick={(event) => setModeMenu(event.currentTarget)}>
                <HdRoundedIcon />
              </ControlButton>
            ) : null}
            <ControlButton label="Play here, not on the TV" onClick={onPlayHere} disabled={busy}>
              <TvOffRoundedIcon />
            </ControlButton>
          </Box>
        ) : (
          <>
            <Scrubber value={tv.position} duration={tv.duration} disabled={!tv.seekable} onScrub={tv.scrubTo} onCommit={tv.seekTo} />
            <Box sx={{ display: "flex", alignItems: "center", gap: 0.25, minWidth: 0, overflow: "hidden" }}>
              {several ? (
                <ControlButton className="pc-prev" label="Previous" onClick={() => tvPress("previous")}>
                  <SkipPreviousRoundedIcon />
                </ControlButton>
              ) : null}
              <ControlButton label={status.paused ? "Play" : "Pause"} hint="Space" onClick={() => tvPress("toggle")} disabled={waiting}>
                {status.paused ? <PlayArrowRoundedIcon /> : <PauseRoundedIcon />}
              </ControlButton>
              {several ? (
                <ControlButton className="pc-next" label="Next" onClick={() => tvPress("next")}>
                  <SkipNextRoundedIcon />
                </ControlButton>
              ) : null}
              <ControlButton className="pc-skip" label="Back 10 seconds" hint="←" onClick={() => tv.skip(-1)} disabled={!tv.seekable}>
                <Replay10RoundedIcon />
              </ControlButton>
              <ControlButton className="pc-skip" label="Forward 10 seconds" hint="→" onClick={() => tv.skip(1)} disabled={!tv.seekable}>
                <Forward10RoundedIcon />
              </ControlButton>
              <VolumeControl volume={tv.volume} muted={Boolean(status.muted)} onVolume={tv.changeVolume} onToggleMute={tv.toggleMute} />
              <Typography
                className="pc-time"
                sx={{
                  flex: "0 0 auto",
                  ml: 0.5,
                  color: "#fff",
                  fontSize: "0.8125rem",
                  fontWeight: 600,
                  fontVariantNumeric: "tabular-nums",
                  whiteSpace: "nowrap",
                }}
              >
                {formatClock(tv.position)}
                <Box component="span" className="pc-total" sx={{ color: "rgba(255,255,255,0.6)", fontWeight: 500 }}>
                  {" / "}
                  {formatClock(tv.duration)}
                </Box>
              </Typography>
              <Box sx={{ flex: "1 1 auto", minWidth: 0 }} />
              {audios.length > 1 ? (
                <ControlButton label="Audio" onClick={(event) => setAudioMenu(event.currentTarget)}>
                  <AudiotrackRoundedIcon />
                </ControlButton>
              ) : null}
              {subtitles.length > 0 ? (
                <ControlButton label="Subtitles" active={status.subtitle > 0} onClick={(event) => setSubMenu(event.currentTarget)}>
                  <ClosedCaptionRoundedIcon />
                </ControlButton>
              ) : null}
              {sharpness ? (
                <ControlButton
                  className="pc-mode"
                  label={modeLabel}
                  active={Boolean(status.mode)}
                  onClick={(event) => setModeMenu(event.currentTarget)}
                >
                  <HdRoundedIcon />
                </ControlButton>
              ) : null}
              <ControlButton label="Play here, not on the TV" onClick={onPlayHere} disabled={busy}>
                <TvOffRoundedIcon />
              </ControlButton>
              <ControlButton label="Stop the TV" onClick={() => tvPress("stop")}>
                <StopRoundedIcon />
              </ControlButton>
            </Box>
          </>
        )}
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
