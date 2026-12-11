// The way around the library: a switch between everything, the videos and the
// music, and under it what of those to look at.

import React, { useEffect, useRef } from "react";
import { Box, ButtonBase } from "@mui/material";
import { alpha } from "@mui/material/styles";
import { MUTED } from "../../../theme/colors";

// A little above and below a button counts as well, for a thumb.
const roomForThumb = { "&::after": { content: '""', position: "absolute", inset: "-4px 0" } };

const focusRing = { "&:focus-visible": { outline: "2px solid", outlineColor: "primary.main", outlineOffset: 2 } };

/**
 * KindSwitch picks one of a few that are all in sight. What is picked slides
 * from one to the next.
 * @param {Object} props
 * @param {string} props.label - What is being picked.
 * @param {{value: string, label: string, icon: React.ElementType}[]} props.options
 * @param {string} props.value
 * @param {(value: string) => void} props.onPick
 */
export function KindSwitch({ label, options, value, onPick, sx }) {
  const at = Math.max(0, options.findIndex((option) => option.value === value));
  return (
    <Box
      role="group"
      aria-label={label}
      sx={{
        position: "relative",
        display: "grid",
        // As wide as the longest of them, so that what slides fits each.
        gridAutoFlow: "column",
        gridAutoColumns: "1fr",
        height: 42,
        p: "4px",
        boxSizing: "border-box",
        borderRadius: "21px",
        bgcolor: "rgba(255, 255, 255, 0.07)",
        ...sx,
      }}
    >
      <Box
        aria-hidden="true"
        style={{ transform: `translateX(${at * 100}%)`, width: `calc((100% - 8px) / ${options.length})` }}
        sx={{
          position: "absolute",
          top: 4,
          bottom: 4,
          left: 4,
          borderRadius: "17px",
          bgcolor: "primary.main",
          boxShadow: (theme) => `0 2px 12px ${alpha(theme.palette.primary.main, 0.35)}`,
          transition: "transform 260ms cubic-bezier(0.3, 1.1, 0.4, 1)",
          "@media (prefers-reduced-motion: reduce)": { transition: "none" },
        }}
      />
      {options.map((option) => {
        const on = option.value === value;
        const Icon = option.icon;
        return (
          <ButtonBase
            key={option.value}
            disableRipple
            aria-pressed={on}
            onClick={() => onPick(option.value)}
            sx={{
              position: "relative",
              gap: 0.75,
              px: 2,
              minWidth: 0,
              borderRadius: "17px",
              fontSize: "0.875rem",
              fontWeight: 700,
              whiteSpace: "nowrap",
              color: on ? "#000" : "text.primary",
              transition: "color 160ms ease",
              "& svg": { fontSize: 19, color: on ? "inherit" : MUTED, transition: "color 160ms ease" },
              "@media (hover: hover)": { "&:hover svg": { color: on ? "inherit" : "primary.main" } },
              "&:active svg": { transform: "scale(0.9)" },
              ...roomForThumb,
              ...focusRing,
            }}
          >
            <Icon />
            {option.label}
          </ButtonBase>
        );
      })}
    </Box>
  );
}

// More of a row than fits fades out at that end, so it shows that there is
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

/** FilterBar picks one of the rest, which may be more than fit. Its props are those of KindSwitch. */
export function FilterBar({ label, options, value, onPick, sx }) {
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
        gap: 0.5,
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
        const Icon = option.icon;
        return (
          <ButtonBase
            key={option.value}
            disableRipple
            aria-pressed={on}
            onClick={() => onPick(option.value)}
            sx={(theme) => ({
              flex: "0 0 auto",
              gap: 0.75,
              height: 34,
              pl: 1.25,
              pr: 1.5,
              borderRadius: "17px",
              fontSize: "0.8125rem",
              fontWeight: 600,
              whiteSpace: "nowrap",
              color: on ? theme.palette.primary.main : MUTED,
              bgcolor: on ? alpha(theme.palette.primary.main, 0.16) : "transparent",
              transition: "color 160ms ease, background-color 160ms ease",
              "& svg": { fontSize: 18 },
              "@media (hover: hover)": { "&:hover": on ? {} : { color: "#fff", backgroundColor: "rgba(255, 255, 255, 0.07)" } },
              ...roomForThumb,
              ...focusRing,
            })}
          >
            <Icon />
            {option.label}
          </ButtonBase>
        );
      })}
    </Box>
  );
}
