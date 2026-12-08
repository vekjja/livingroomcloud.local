import React, { useId } from "react";
import { SvgIcon } from "@mui/material";
import { LOGO, LOGO_SMALL } from "./logoPaths";

/**
 * The logo: a cloud with a couch cut out of it. It is sized like any other
 * icon. small is the simpler drawing for about 32 pixels and less, and plain
 * draws it in the color of the text around it.
 */
export default function Logo({ small = false, plain = false, ...props }) {
  const id = useId().replace(/\W/g, "");
  return (
    <SvgIcon viewBox="22 13 468 468" {...props}>
      {plain ? null : (
        <defs>
          <linearGradient id={id} x1="180" y1="100" x2="300" y2="400" gradientUnits="userSpaceOnUse">
            <stop stopColor="#C2FFFB" />
            <stop offset=".45" stopColor="#5CF5EC" />
            <stop offset="1" stopColor="#159FC2" />
          </linearGradient>
        </defs>
      )}
      <path d={small ? LOGO_SMALL : LOGO} fill={plain ? "currentColor" : `url(#${id})`} fillRule="evenodd" />
    </SvgIcon>
  );
}
