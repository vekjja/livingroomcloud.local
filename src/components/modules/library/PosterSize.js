// How big the posters and covers in the library are. One number scales them
// all, as a CSS variable on the part of the window that scrolls, so a change
// only lays them out again and draws nothing anew.

import React, { useState } from "react";
import { Box, IconButton, Popover, Slider, Tooltip } from "@mui/material";
import PhotoSizeSelectActualRoundedIcon from "@mui/icons-material/PhotoSizeSelectActualRounded";
import PhotoSizeSelectLargeRoundedIcon from "@mui/icons-material/PhotoSizeSelectLargeRounded";
import { safeGetItem, safeSetItem } from "../../../utils/storage";
import { MUTED } from "../../../theme/colors";

const SMALLEST = 0.7;
const BIGGEST = 1.6;
// The size picked last is kept in this browser.
const SIZE_KEY = "livingroom.posterSize";

/** zoomed is a size from the cards' styles, at the size that was picked. */
export const zoomed = (size) => `calc(${size} * var(--lib-zoom, 1))`;

export function readPosterSize() {
  const saved = Number(safeGetItem(SIZE_KEY));
  return saved >= SMALLEST && saved <= BIGGEST ? saved : 1;
}

/** posterSizeStyle is for the element that scrolls. */
export const posterSizeStyle = (size) => ({ "--lib-zoom": size });

/**
 * PosterSize is a slider for the size of the posters and covers.
 * @param {Object} props
 * @param {number} props.value
 * @param {(size: number) => void} props.onSlide - While it moves. It changes the page itself, so that nothing is drawn again.
 * @param {(size: number) => void} props.onPick - Where it was let go.
 * @param {Object} [props.button] - On a phone: the look of a button that pops the slider out, as there is no room for it in a row of its own.
 */
export default function PosterSize({ value, onSlide, onPick, button }) {
  const [now, setNow] = useState(value);
  const [anchor, setAnchor] = useState(null);
  const slider = (
    <Box sx={{ flex: "0 0 auto", display: "flex", alignItems: "center", gap: 1.25, width: button ? 220 : 156, color: MUTED }}>
      <PhotoSizeSelectActualRoundedIcon aria-hidden="true" sx={{ fontSize: 14 }} />
      <Slider
        size="small"
        aria-label="Poster size"
        getAriaValueText={(size) => `${Math.round(size * 100)}%`}
        min={SMALLEST}
        max={BIGGEST}
        step={0.05}
        value={now}
        onChange={(_, size) => {
          setNow(size);
          onSlide(size);
        }}
        onChangeCommitted={(_, size) => {
          safeSetItem(SIZE_KEY, String(size));
          onPick(size);
        }}
        sx={{ flex: "1 1 auto", "& .MuiSlider-rail": { opacity: 0.3 } }}
      />
      <PhotoSizeSelectActualRoundedIcon aria-hidden="true" sx={{ fontSize: 20 }} />
    </Box>
  );
  if (!button) return slider;
  return (
    <>
      <Tooltip title="Poster size">
        <IconButton aria-label="Poster size" aria-haspopup="true" onClick={(event) => setAnchor(event.currentTarget)} sx={button}>
          <PhotoSizeSelectLargeRoundedIcon fontSize="small" />
        </IconButton>
      </Tooltip>
      <Popover
        open={Boolean(anchor)}
        anchorEl={anchor}
        onClose={() => setAnchor(null)}
        anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
        transformOrigin={{ vertical: "top", horizontal: "right" }}
        slotProps={{ paper: { sx: { mt: 1, px: 2, py: 1, borderRadius: "22px", backgroundImage: "none" } } }}
      >
        {slider}
      </Popover>
    </>
  );
}
