/**
 * What a player card shows in the picture's place while the TV plays: the
 * screen plugged into the device has the picture, so this has the poster of
 * what is on it, with what the TV is doing written over it. A press on it
 * plays and pauses the TV.
 *
 * The video card also shows this while videos picked in this browser go to
 * the TV and the TV has none at the moment. Then it names the video the card
 * holds, and Play sends that one to the TV.
 */

import React from "react";
import { Box, Typography } from "@mui/material";
import PlayArrowRoundedIcon from "@mui/icons-material/PlayArrowRounded";
import CastConnectedRoundedIcon from "@mui/icons-material/CastConnectedRounded";
import TvRoundedIcon from "@mui/icons-material/TvRounded";
import { castName, whereOn } from "../../utils/cast";
import { tvPress, useTvStatus } from "../../utils/tv";

/**
 * @param {object} props
 * @param {boolean} [props.idle] the TV has no video at the moment
 * @param {boolean} [props.empty] and the card has none to send it
 * @param {() => void} [props.onPlay] send the card's video to the TV, or
 *   open the library when it has none
 * @param {string} props.title what is on the TV
 * @param {string} [props.subtitle] the episode, the year or the artist
 * @param {string} [props.art] its picture, shown behind the note
 * @param {boolean} [props.busy] a press is on its way to the TV
 */
export default function TvScreen({ idle, empty, title, subtitle, art, onPlay, busy }) {
  const status = useTvStatus();
  const waiting = idle ? Boolean(busy) : Boolean(status.loading);
  // The big button in the middle offers Play.
  const offersPlay = idle ? !empty : Boolean(status.paused);
  // "Playing on the TV", or on the device of the network that has it.
  const where = whereOn(idle ? null : status).replace(/^On /, "on ");
  const note = `${waiting ? "Starting" : idle ? "Plays" : status.paused ? "Paused" : "Playing"} ${where}`;
  const Badge = !idle && castName(status) ? CastConnectedRoundedIcon : TvRoundedIcon;

  // A click on the picture's place pauses and plays, as it does on a video
  // in the browser. The second click of a double click is not another one.
  const toggle = (event) => {
    if (waiting || event.detail > 1) return;
    if (idle) onPlay?.();
    else tvPress("toggle");
  };

  // The picture's place, with what is on the TV written on it.
  return (
    <Box
      sx={{
        display: "flex",
        flexDirection: "column",
        bgcolor: "#000",
        overflow: "hidden",
        containerType: "size",
        position: "absolute",
        inset: 0,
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
          {offersPlay ? <PlayArrowRoundedIcon /> : <Badge />}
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
    </Box>
  );
}
