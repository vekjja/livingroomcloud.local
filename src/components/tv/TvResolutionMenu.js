/**
 * The menu of resolutions the TV's screen offers. The first choice is the
 * one the screen asks for itself; the others drive it at a lower one, which
 * is easier on a small Pi. Changing it restarts the TV's player, and what
 * was playing carries on a few seconds later.
 */

import React from "react";
import { ListItemIcon, Menu, MenuItem } from "@mui/material";
import CheckRoundedIcon from "@mui/icons-material/CheckRounded";
import { tvPress } from "../../utils/tv";

const NAMES = { "7680x4320": "8K", "3840x2160": "4K", "2560x1440": "1440p", "1920x1080": "1080p", "1280x720": "720p" };

/** resolutionLabel is "1080p" for a common size and "1600×900" otherwise. */
export function resolutionLabel(mode) {
  if (!mode) return "";
  return NAMES[mode] || mode.replace("x", "×");
}

/** canChooseResolution is whether this TV has more than one to offer. */
export function canChooseResolution(status) {
  return Boolean(status?.available) && (status.modes || []).length > 1;
}

/**
 * @param {object} props
 * @param {object} props.status what useTvStatus returns
 * @param {Element|null} props.anchor the button the menu opens from
 * @param {() => void} props.onClose
 * @param {object} [props.menuProps] where and how the host draws its menus
 */
export default function TvResolutionMenu({ status, anchor, onClose, menuProps }) {
  const modes = status?.modes || [];
  const chosen = status?.mode || "";
  const pick = (value) => {
    onClose();
    if (value !== (chosen || "auto")) tvPress("resolution", value);
  };
  const tick = (on) => (
    <ListItemIcon sx={{ minWidth: 28, color: "primary.main" }}>{on ? <CheckRoundedIcon fontSize="small" /> : null}</ListItemIcon>
  );
  return (
    <Menu anchorEl={anchor} open={Boolean(anchor)} onClose={onClose} {...menuProps}>
      <MenuItem selected={!chosen} onClick={() => pick("auto")}>
        {tick(!chosen)}
        {status?.native ? `Automatic (${resolutionLabel(status.native)})` : "Automatic"}
      </MenuItem>
      {modes.map((mode) => (
        <MenuItem key={mode} selected={mode === chosen} onClick={() => pick(mode)}>
          {tick(mode === chosen)}
          {resolutionLabel(mode)}
        </MenuItem>
      ))}
    </Menu>
  );
}
