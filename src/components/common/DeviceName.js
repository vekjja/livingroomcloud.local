import React from "react";
import { Box } from "@mui/material";
import Logo from "./Logo";

// What a device is called until it is given a name. The logo after it is the
// "Cloud" of Living Room Cloud.
export const DEFAULT_NAME = "Living Room";

/**
 * netNameOf is the name the device goes by on the network, made from its name:
 * "Someone's New Cloud" is someonesnewcloud. Letters and digits are kept,
 * accents come off them, and spaces and everything else are left out. A
 * hyphen that was typed stays. It is the machine's host name, its name at home
 * as someonesnewcloud.local, and its address under livingroom.cloud. The
 * server makes it the same way, in netname.go, whose test has examples to keep
 * the two in step.
 */
export function netNameOf(name) {
  let out = String(name || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9-]/g, "")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  if (out.length > 63) out = out.slice(0, 63).replace(/-+$/, "");
  if (!out) return "livingroom";
  // A name shaped like a device's id could not be told apart from one.
  if (/^[a-z2-7]{26}$/.test(out)) out += "-cloud";
  return out;
}

/** deviceNameOf is what the device is called, from its settings. */
export const deviceNameOf = (config) => String(config?.deviceName || "").trim() || DEFAULT_NAME;

/**
 * DeviceName is the name of the device, with the logo after it. A name that
 * does not fit ends in an ellipsis, and the logo stays. The text keeps the
 * look of what is around it unless sx gives one. Settings shows the name on
 * its own, with the logo before it.
 * @param {Object} props
 * @param {string} [props.name]
 * @param {boolean} [props.plain] - The logo in the color of the text.
 * @param {number|string} [props.logoSize] - The size of the logo.
 * @param {Object} [props.sx]
 */
export default function DeviceName({ name, plain = false, logoSize = "1.3em", sx }) {
  return (
    <Box component="span" sx={{ display: "inline-flex", alignItems: "center", gap: 0.75, minWidth: 0, maxWidth: "100%", verticalAlign: "bottom", ...sx }}>
      <Box component="span" sx={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
        {name}
      </Box>
      <Logo plain={plain} sx={{ fontSize: logoSize, flexShrink: 0 }} />
    </Box>
  );
}
