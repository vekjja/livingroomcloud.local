// The way around the library: one row of what there is to look at.

import React, { useEffect, useRef } from "react";
import { Box, ButtonBase } from "@mui/material";

// More of the row than fits fades out at that end, so it shows that there is
// more. The row says which ends those are.
const FADED = {
  "&[data-more='end']": { maskImage: "linear-gradient(to right, #000 calc(100% - 36px), transparent)" },
  "&[data-more='start']": { maskImage: "linear-gradient(to left, #000 calc(100% - 36px), transparent)" },
  "&[data-more='both']": { maskImage: "linear-gradient(to right, transparent, #000 36px, #000 calc(100% - 36px), transparent)" },
};

function useFade(ref, options) {
  useEffect(() => {
    const row = ref.current;
    if (!row) return undefined;
    const look = () => {
      const start = row.scrollLeft > 2;
      const end = row.scrollLeft + row.clientWidth < row.scrollWidth - 2;
      row.dataset.more = start && end ? "both" : start ? "start" : end ? "end" : "";
    };
    look();
    const observer = new ResizeObserver(look);
    observer.observe(row);
    row.addEventListener("scroll", look, { passive: true });
    return () => {
      observer.disconnect();
      row.removeEventListener("scroll", look);
    };
  }, [ref, options]);
}

/**
 * ViewBar picks what the library shows: all of it, or one kind. There may be
 * more kinds than fit, and then the row scrolls sideways.
 * @param {Object} props
 * @param {string} props.label - What is being picked.
 * @param {{value: string, label: string}[]} props.options
 * @param {string} props.value
 * @param {(value: string) => void} props.onPick
 */
export function ViewBar({ label, options, value, onPick, sx }) {
  const rowRef = useRef(null);
  useFade(rowRef, options);

  // The one that is picked is in sight, also when it was picked elsewhere.
  useEffect(() => {
    const row = rowRef.current;
    const picked = row?.querySelector("[aria-pressed='true']");
    if (!picked || row.scrollWidth <= row.clientWidth) return;
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    row.scrollTo({ left: picked.offsetLeft - (row.clientWidth - picked.offsetWidth) / 2, behavior: calm ? "auto" : "smooth" });
  }, [value, options]);

  return (
    <Box
      ref={rowRef}
      role="group"
      aria-label={label}
      sx={{
        position: "relative",
        display: "flex",
        gap: 1,
        minWidth: 0,
        overflowX: "auto",
        overscrollBehaviorX: "contain",
        scrollbarWidth: "none",
        "&::-webkit-scrollbar": { display: "none" },
        // Room for the ring around the one that has the keyboard.
        p: "4px",
        m: "-4px",
        ...FADED,
        ...sx,
      }}
    >
      {options.map((option) => {
        const on = option.value === value;
        return (
          <ButtonBase
            key={option.value}
            disableRipple
            aria-pressed={on}
            onClick={() => onPick(option.value)}
            sx={{
              position: "relative",
              flex: "0 0 auto",
              height: 36,
              px: 1.75,
              borderRadius: "18px",
              fontSize: "0.875rem",
              fontWeight: 600,
              whiteSpace: "nowrap",
              color: on ? "#000" : "text.primary",
              bgcolor: on ? "primary.main" : "rgba(255, 255, 255, 0.08)",
              transition: "color 160ms ease, background-color 160ms ease, transform 120ms ease",
              "@media (hover: hover)": { "&:hover": on ? {} : { backgroundColor: "rgba(255, 255, 255, 0.14)" } },
              "&:active": { transform: "scale(0.96)" },
              // A little above and below counts as well, for a thumb.
              "&::after": { content: '""', position: "absolute", inset: "-5px 0" },
              "&:focus-visible": { outline: "2px solid", outlineColor: on ? "#fff" : "primary.main", outlineOffset: 2 },
              "@media (prefers-reduced-motion: reduce)": { transition: "none" },
            }}
          >
            {option.label}
          </ButtonBase>
        );
      })}
    </Box>
  );
}
