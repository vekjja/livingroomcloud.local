// The list a player's cast button opens: every device on the home network
// that can be played on, and this browser's own AirPlay where it has one.

import React, { useRef, useState } from "react";
import { Box, CircularProgress, Divider, ListItemIcon, ListItemText, Menu, MenuItem, Typography } from "@mui/material";
import AirplayRoundedIcon from "@mui/icons-material/AirplayRounded";
import CastConnectedRoundedIcon from "@mui/icons-material/CastConnectedRounded";
import CastRoundedIcon from "@mui/icons-material/CastRounded";
import SpeakerRoundedIcon from "@mui/icons-material/SpeakerRounded";
import TvRoundedIcon from "@mui/icons-material/TvRounded";
import { playerMenu } from "../common/ChoiceMenu";
import { liveCastDevices } from "../../utils/cast";
import { useLive } from "../../utils/live";

// How often the device is asked while the list is open. It looks around
// again every ten seconds for as long as it is asked.
const LOOK_MS = 1500;

const KIND = { chromecast: "Chromecast", dlna: "DLNA" };

const about = (device) => [device.model && device.model !== device.name ? device.model : "", KIND[device.kind] || ""].filter(Boolean).join(" · ");

/**
 * castButton is what a player's cast button says and shows.
 * @param {string} on - The name of the device that plays, or "".
 * @returns {{label: string, icon: Object, active: boolean}}
 */
export const castButton = (on) => ({
  label: on ? `Playing on ${on}` : "Play on another device",
  icon: on ? CastConnectedRoundedIcon : CastRoundedIcon,
  active: Boolean(on),
});

/**
 * @param {Object} props
 * @param {Element|null} props.anchor - The button it opens from, or null when it is closed.
 * @param {"video"|"music"} props.kind - What would be sent.
 * @param {string} [props.playing] - The id of the device that plays now.
 * @param {string} [props.back] - What bringing it back is called, while a device plays: "Watch here instead".
 * @param {() => void} [props.onBack]
 * @param {{label: string, pick: () => void}|null} [props.own] - This browser's own picker.
 * @param {boolean} [props.disabled] - There is nothing to send.
 * @param {(id: string) => void} props.onPick
 * @param {() => void} props.onClose
 * The rest goes to the Menu.
 */
export default function CastMenu({ anchor, kind, playing = "", back, onBack, own, disabled, onPick, onClose, ...menuProps }) {
  const open = Boolean(anchor);
  const [found, setFound] = useState(null);
  useLive(liveCastDevices, { every: LOOK_MS, enabled: open, onData: setFound, onError: () => setFound((now) => now || { devices: [], scanning: false, failed: true }) });
  // What it listed stays while it fades out.
  const shown = useRef(found);
  if (open) shown.current = found;
  const { devices = [], scanning = true, failed = false } = shown.current || {};
  const looking = !shown.current || (scanning && !devices.length);
  const pick = (act) => () => {
    onClose();
    act();
  };
  const row = { fontSize: "0.875rem", minHeight: 44 };
  const icon = { minWidth: 34, color: "rgba(255, 255, 255, 0.8)" };
  return (
    <Menu anchorEl={anchor} open={open} onClose={onClose} {...playerMenu} {...menuProps} slotProps={{ ...playerMenu.slotProps, paper: { sx: { ...playerMenu.slotProps.paper.sx, minWidth: 240, maxWidth: 320 } } }}>
      <Typography component="li" role="presentation" sx={{ px: 2, pt: 0.5, pb: 0.75, fontSize: "0.6875rem", fontWeight: 700, letterSpacing: 0.6, textTransform: "uppercase", color: "rgba(255, 255, 255, 0.55)" }}>
        Play on
      </Typography>
      {devices.map((device) => {
        const here = device.id === playing;
        const mute = kind === "video" && device.soundOnly;
        const Icon = here ? CastConnectedRoundedIcon : device.soundOnly ? SpeakerRoundedIcon : TvRoundedIcon;
        return (
          <MenuItem key={device.id} selected={here} disabled={mute || (disabled && !here)} onClick={pick(() => !here && onPick(device.id))} sx={row}>
            <ListItemIcon sx={{ ...icon, color: here ? "primary.main" : icon.color }}>
              <Icon fontSize="small" />
            </ListItemIcon>
            <ListItemText
              primary={device.name}
              secondary={here ? "Playing now" : mute ? "A speaker, so music only" : about(device)}
              slotProps={{ primary: { noWrap: true, sx: { fontSize: "0.875rem" } }, secondary: { noWrap: true, sx: { fontSize: "0.75rem", color: here ? "primary.main" : "rgba(255, 255, 255, 0.55)" } } }}
            />
          </MenuItem>
        );
      })}
      {looking ? (
        <Box component="li" role="presentation" sx={{ display: "flex", alignItems: "center", gap: 1.25, px: 2, py: 1.25, color: "rgba(255, 255, 255, 0.7)", fontSize: "0.8125rem" }}>
          <CircularProgress size={16} thickness={5} color="inherit" />
          Having a look around…
        </Box>
      ) : !devices.length ? (
        <Typography component="li" role="presentation" sx={{ px: 2, py: 1, fontSize: "0.8125rem", lineHeight: 1.45, color: "rgba(255, 255, 255, 0.7)" }}>
          {failed ? "Could not look around just now." : "Nothing to play on yet. A TV or speaker shows up here when it is switched on and on the same Wi-Fi."}
        </Typography>
      ) : null}
      {own ? (
        <MenuItem disabled={disabled} onClick={pick(own.pick)} sx={row}>
          <ListItemIcon sx={icon}>
            <AirplayRoundedIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText primary={own.label} secondary="This phone's own list" slotProps={{ primary: { sx: { fontSize: "0.875rem" } }, secondary: { sx: { fontSize: "0.75rem", color: "rgba(255, 255, 255, 0.55)" } } }} />
        </MenuItem>
      ) : null}
      {playing && onBack ? <Divider component="li" sx={{ borderColor: "rgba(255, 255, 255, 0.1)" }} /> : null}
      {playing && onBack ? (
        <MenuItem onClick={pick(onBack)} sx={row}>
          <ListItemIcon sx={icon}>
            <CastRoundedIcon fontSize="small" />
          </ListItemIcon>
          {back}
        </MenuItem>
      ) : null}
    </Menu>
  );
}
