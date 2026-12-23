import React from "react";
import { Box, ButtonBase, Typography } from "@mui/material";
import ChevronRightRoundedIcon from "@mui/icons-material/ChevronRightRounded";
import { MUTED } from "../../../theme/colors";

/** The name over a part of the library. */
export const shelfTitleSx = { fontSize: "1.0625rem", fontWeight: 700, lineHeight: 1.3, letterSpacing: "-0.01em", color: "text.primary" };

/**
 * Shelf is one part of the library's shelves: a name over what it holds.
 * When there is more of it elsewhere, the name is a button that leads there.
 * @param {Object} props
 * @param {string} props.title
 * @param {string|number} [props.count] - How many there are, after the name.
 * @param {string} [props.action] - What a press on the name does, for a screen reader. No words, no button.
 * @param {() => void} [props.onAction]
 * @param {React.ReactNode} [props.tools] - At the other end of the name, such as the order it is in.
 */
export default function Shelf({ title, count, action, onAction, tools, children }) {
  const name = (
    <>
      <Typography component="h3" sx={shelfTitleSx}>
        {title}
      </Typography>
      {count ? (
        <Typography component="span" sx={{ fontSize: "0.8125rem", fontWeight: 600, color: MUTED, fontVariantNumeric: "tabular-nums" }}>
          {count}
        </Typography>
      ) : null}
    </>
  );
  return (
    <Box component="section" sx={{ mb: 3.5 }}>
      <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 1, minHeight: 32, mb: 1 }}>
        {action ? (
          <ButtonBase
            onClick={onAction}
            aria-label={`${title}: ${action}`}
            sx={{
              gap: 0.75,
              alignItems: "baseline",
              maxWidth: "100%",
              // The press reaches a little past the words.
              py: 0.5,
              px: 1,
              mx: -1,
              borderRadius: "10px",
              textAlign: "left",
              "& .shelf-go": { alignSelf: "center", ml: -0.5, fontSize: 22, color: MUTED, transition: "transform 160ms ease, color 160ms ease" },
              "@media (hover: hover)": { "&:hover .shelf-go": { color: "primary.main", transform: "translateX(3px)" } },
              "&:active": { bgcolor: "rgba(255, 255, 255, 0.06)" },
              "&:focus-visible": { outline: "2px solid", outlineColor: "primary.main" },
            }}
          >
            {name}
            <ChevronRightRoundedIcon className="shelf-go" />
          </ButtonBase>
        ) : (
          <Box sx={{ display: "flex", alignItems: "baseline", gap: 0.75, minWidth: 0 }}>{name}</Box>
        )}
        {tools}
      </Box>
      {children}
    </Box>
  );
}
