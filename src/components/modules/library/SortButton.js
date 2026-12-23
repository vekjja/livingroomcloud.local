import React, { useState } from "react";
import { ButtonBase } from "@mui/material";
import SwapVertRoundedIcon from "@mui/icons-material/SwapVertRounded";
import { MUTED } from "../../../theme/colors";
import { safeGetItem, safeSetItem } from "../../../utils/storage";
import ChoiceMenu from "../../common/ChoiceMenu";

/**
 * useOrder is the order a shelf is in, which this browser keeps.
 * @param {string} name - Which shelf.
 * @param {{value: string}[]} orders - The orders there are. The first is the usual one.
 * @returns {[string, (order: string) => void]}
 */
export function useOrder(name, orders) {
  const key = `livingroom.order.${name}`;
  const [order, setOrder] = useState(() => {
    const saved = safeGetItem(key);
    return orders.some(({ value }) => value === saved) ? saved : orders[0].value;
  });
  const keep = (next) => {
    setOrder(next);
    safeSetItem(key, next);
  };
  return [order, keep];
}

/**
 * SortButton says what order a shelf is in, and opens the orders to pick from.
 * @param {Object} props
 * @param {string} props.label - What is put in order, for a screen reader.
 * @param {{value: string, label: string}[]} props.options
 * @param {string} props.value
 * @param {(value: string) => void} props.onPick
 */
export default function SortButton({ label, options, value, onPick }) {
  const [anchor, setAnchor] = useState(null);
  const now = options.find((option) => option.value === value) || options[0];
  return (
    <>
      <ButtonBase
        aria-label={`${label}: ${now.label}`}
        aria-haspopup="menu"
        onClick={(event) => setAnchor(event.currentTarget)}
        sx={{
          flex: "0 0 auto",
          gap: 0.5,
          height: 32,
          pl: 1,
          pr: 1.5,
          borderRadius: "16px",
          fontSize: "0.8125rem",
          fontWeight: 600,
          whiteSpace: "nowrap",
          color: MUTED,
          bgcolor: "rgba(255, 255, 255, 0.06)",
          transition: "color 160ms ease, background-color 160ms ease",
          "& > svg": { fontSize: 18 },
          "@media (hover: hover)": { "&:hover": { color: "#fff", bgcolor: "rgba(255, 255, 255, 0.12)" } },
          "&:focus-visible": { outline: "2px solid", outlineColor: "primary.main", outlineOffset: 2 },
        }}
      >
        <SwapVertRoundedIcon />
        {now.label}
      </ButtonBase>
      <ChoiceMenu
        anchor={anchor}
        options={options}
        value={value}
        onPick={onPick}
        onClose={() => setAnchor(null)}
        anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
        transformOrigin={{ vertical: "top", horizontal: "right" }}
      />
    </>
  );
}
