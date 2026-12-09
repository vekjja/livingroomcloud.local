import React from "react";
import { Box } from "@mui/material";
import Logo from "./Logo";

// What a device is called until it is given a name. The logo after it is the
// "Cloud" of Living Room Cloud.
export const DEFAULT_NAME = "Living Room";

/** deviceNameOf is what the device is called, from its settings. */
export const deviceNameOf = (config) => String(config?.deviceName || "").trim() || DEFAULT_NAME;

/**
 * DeviceName is the name of the device, always with the logo after it. A name
 * that does not fit ends in an ellipsis, and the logo stays. The text keeps
 * the look of what is around it unless sx gives one. In place of the name it
 * can hold children, such as the field that renames it.
 * @param {Object} props
 * @param {string} [props.name]
 * @param {boolean} [props.plain] - The logo in the color of the text.
 * @param {number|string} [props.logoSize] - The size of the logo.
 * @param {Object} [props.sx]
 */
export default function DeviceName({ name, plain = false, logoSize = "1.3em", sx, children }) {
  return (
    <Box component="span" sx={{ display: "inline-flex", alignItems: "center", gap: 0.75, minWidth: 0, maxWidth: "100%", verticalAlign: "bottom", ...sx }}>
      <Box component="span" sx={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
        {children ?? name}
      </Box>
      <Logo plain={plain} sx={{ fontSize: logoSize, flexShrink: 0 }} />
    </Box>
  );
}
