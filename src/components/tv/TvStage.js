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

import React from "react";
import { Box, Typography } from "@mui/material";
import PlayArrowRoundedIcon from "@mui/icons-material/PlayArrowRounded";
import TvOffRoundedIcon from "@mui/icons-material/TvOffRounded";
import TvRoundedIcon from "@mui/icons-material/TvRounded";
import { scrollbarSx } from "../common/controls";
import { ControlBar, PlayButton, PlayerButton } from "../player/PlayerControls";
import PlayerPanel from "../player/PlayerPanel";
import { tvPress, useTvStatus } from "../../utils/tv";
import { useTvPlayer } from "./useTvPlayer";

/**
 * @param {object} props
 * @param {boolean} [props.idle] the TV has no video at the moment
 * @param {boolean} [props.empty] and the card has none to send it
 * @param {() => void} [props.onPlay] send the card's video to the TV, or
 *   open the library when it has none
 * @param {string} props.title the show or the film
 * @param {string} [props.subtitle] the episode or the year
 * @param {string} [props.art] the video's picture, shown behind the note
 * @param {() => void} props.onPlayHere bring the video back to this card
 * @param {boolean} [props.busy] a press is on its way to the TV
 * @param {boolean} [props.stacked] on a phone, with the controls under the
 *   picture and not over it
 * @param {React.ReactNode} [props.children] below those controls
 */
export default function TvStage({ idle, empty, title, subtitle, art, onPlay, onPlayHere, busy, stacked, children }) {
  const status = useTvStatus();
  const tv = useTvPlayer(status);
  const waiting = idle ? Boolean(busy) : Boolean(status.loading);
  // The big button in the middle offers Play.
  const offersPlay = idle ? !empty : Boolean(status.paused);
  const note = `${waiting ? "Starting" : idle ? "Plays" : status.paused ? "Paused" : "Playing"} on the TV`;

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

  const here = (
    <PlayerButton label="Watch here instead" onClick={onPlayHere} disabled={busy}>
      <TvOffRoundedIcon />
    </PlayerButton>
  );
  const play = <PlayButton onClick={onPlay} disabled={waiting} size={stacked ? 64 : 42} aria-label={empty ? "Open library" : "Play on the TV"} />;

  // The picture's place, with what is on the TV written on it.
  const screen = (
    <Box
      sx={{
        position: "relative",
        display: "flex",
        flexDirection: "column",
        bgcolor: "#000",
        overflow: "hidden",
        containerType: "size",
        ...(stacked ? { flex: "0 0 auto", width: "100%", aspectRatio: "16 / 9", borderRadius: 1 } : { flex: "1 1 0", minHeight: 0 }),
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
          "@container (max-height: 180px)": { "& .tv-badge": { display: "none" } },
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
        {/* Under the picture is the name already, when the controls are there. */}
        {stacked ? null : (
          <Typography noWrap sx={{ maxWidth: "100%", color: "#fff", fontSize: "1.0625rem", fontWeight: 700, lineHeight: 1.3 }}>
            {title}
          </Typography>
        )}
        {subtitle && !stacked ? (
          <Typography noWrap sx={{ maxWidth: "100%", color: "rgba(255,255,255,0.75)", fontSize: "0.8125rem" }}>
            {subtitle}
          </Typography>
        ) : null}
      </Box>
    </Box>
  );

  const frame = { position: "absolute", inset: 0, zIndex: 1, display: "flex", flexDirection: "column", cursor: "default" };
  if (stacked) {
    return (
      <Box aria-label="Playing on the TV" onClick={keep} onDoubleClick={keep} sx={{ ...frame, ...scrollbarSx, overflowY: "auto", overflowX: "hidden", gap: 2 }}>
        {screen}
        <Box sx={{ px: 0.5 }}>
          <PlayerPanel
            title={title}
            subtitle={subtitle}
            timeline={idle ? null : tv.timeline({ under: true })}
            transport={idle ? <Box sx={{ display: "flex", justifyContent: "center" }}>{play}</Box> : tv.transport({ large: true })}
            tools={
              <>
                {idle ? null : tv.volume}
                {tv.audio}
                {tv.subtitles}
                {tv.resolution}
                {here}
                {idle ? null : tv.stop}
              </>
            }
          />
        </Box>
        {children}
        {tv.menus}
      </Box>
    );
  }

  return (
    <Box aria-label="Playing on the TV" onClick={keep} onDoubleClick={keep} sx={{ ...frame, bgcolor: "#000", overflow: "hidden" }}>
      {screen}
      <Box sx={{ flex: "0 0 auto", boxSizing: "border-box", minWidth: 0, px: 1.25, pt: 0.5, pb: 0.75 }}>
        <ControlBar
          timeline={idle ? null : tv.timeline()}
          choices={
            <>
              {tv.resolution}
              {tv.audio}
              {tv.subtitles}
            </>
          }
          transport={idle ? play : tv.transport()}
        >
          {idle ? null : tv.volume}
          {here}
          {idle ? null : tv.stop}
        </ControlBar>
      </Box>
      {tv.menus}
    </Box>
  );
}
