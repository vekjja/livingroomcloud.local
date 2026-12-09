import React, { useId } from "react";
import { SvgIcon } from "@mui/material";
import { darken, lighten, useTheme } from "@mui/material/styles";
import { LOGO } from "./logoPaths";

/**
 * The logo: a cloud with a couch cut out of it, in the theme's primary color.
 * It is sized like any other icon, and plain draws it in the color of the text
 * around it. It is the same drawing everywhere, with both cushions and the
 * feet, down to the icon in the browser tab.
 */
export default function Logo({ plain = false, ...props }) {
  const id = useId().replace(/\W/g, "");
  const { main } = useTheme().palette.primary;
  return (
    <SvgIcon viewBox="22 13 468 468" {...props}>
      {plain ? null : (
        <defs>
          <linearGradient id={id} x1="180" y1="100" x2="300" y2="400" gradientUnits="userSpaceOnUse">
            <stop stopColor={lighten(main, 0.65)} />
            <stop offset=".45" stopColor={main} />
            <stop offset="1" stopColor={darken(main, 0.35)} />
          </linearGradient>
        </defs>
      )}
      <path d={LOGO} fill={plain ? "currentColor" : `url(#${id})`} fillRule="evenodd" />
    </SvgIcon>
  );
}
