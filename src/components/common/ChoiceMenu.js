import React, { useRef } from "react";
import { ListItemIcon, Menu, MenuItem } from "@mui/material";
import CheckRoundedIcon from "@mui/icons-material/CheckRounded";

/** For a menu that opens upward, over a player's bar of controls. */
export const playerMenu = {
  // Above the mini player (1350), which some of them open from.
  sx: { zIndex: 1360 },
  anchorOrigin: { vertical: "top", horizontal: "center" },
  transformOrigin: { vertical: "bottom", horizontal: "center" },
  slotProps: {
    paper: {
      sx: {
        minWidth: 180,
        bgcolor: "rgba(24, 24, 24, 0.96)",
        backgroundImage: "none",
        backdropFilter: "blur(12px)",
        border: "1px solid rgba(255,255,255,0.1)",
        borderRadius: 2,
      },
    },
  },
};

/**
 * ChoiceMenu picks one of a few. The one in use has a tick.
 * @param {Object} props
 * @param {Element|null} props.anchor - The button it opens from, or null when it is closed.
 * @param {Array<{value: any, label: string}>} props.options
 * @param {any} props.value - The one in use.
 * @param {(value: any) => void} props.onPick
 * @param {() => void} props.onClose
 * The rest goes to the Menu.
 */
export default function ChoiceMenu({ anchor, options, value, onPick, onClose, ...menuProps }) {
  // What it offered stays while it fades out.
  const shown = useRef({ options, value });
  if (anchor) shown.current = { options, value };
  return (
    <Menu anchorEl={anchor} open={Boolean(anchor)} onClose={onClose} {...menuProps}>
      {shown.current.options.map((option) => {
        const on = option.value === shown.current.value;
        return (
          <MenuItem
            key={option.value}
            selected={on}
            onClick={() => {
              onClose();
              onPick(option.value);
            }}
            sx={{ fontSize: "0.875rem", minHeight: 36 }}
          >
            <ListItemIcon sx={{ minWidth: 28, color: "primary.main" }}>{on ? <CheckRoundedIcon fontSize="small" /> : null}</ListItemIcon>
            {option.label}
          </MenuItem>
        );
      })}
    </Menu>
  );
}
