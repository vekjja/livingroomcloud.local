import React, { useEffect, useRef, useState } from "react";
import { Box, IconButton, InputBase, Tooltip, Typography } from "@mui/material";
import { alpha } from "@mui/material/styles";
import CheckRoundedIcon from "@mui/icons-material/CheckRounded";
import CloseRoundedIcon from "@mui/icons-material/CloseRounded";
import ContentCopyRoundedIcon from "@mui/icons-material/ContentCopyRounded";
import SearchRoundedIcon from "@mui/icons-material/SearchRounded";
import { MUTED } from "../../theme/colors";

// A scrollbar shows while its list is under the pointer.
const thumb = (theme) => alpha(theme.palette.primary.main, 0.45);
export const scrollbarSx = {
  scrollbarWidth: "thin",
  scrollbarColor: "transparent transparent",
  "&:hover": { scrollbarColor: (theme) => `${thumb(theme)} transparent` },
  // For a browser that does not know the two above.
  "&::-webkit-scrollbar": { width: 8, height: 8 },
  "&::-webkit-scrollbar-thumb": { borderRadius: 8, backgroundColor: "transparent" },
  "&:hover::-webkit-scrollbar-thumb": { backgroundColor: thumb },
};

// The round buttons every window uses. The first is for the one thing a
// window is there to do, the second for what stands beside it.
export const pillSx = { borderRadius: 5, px: 2.25, boxShadow: "none", whiteSpace: "nowrap" };
export const primaryPillSx = { ...pillSx, color: "#000", fontWeight: 700 };

// The small capitals over a group of rows.
export const labelSx = { fontSize: "0.6875rem", fontWeight: 700, letterSpacing: 0.8, textTransform: "uppercase", color: MUTED };

// The frame of a text field with an icon in it.
export const pillFieldSx = {
  display: "flex",
  alignItems: "center",
  gap: 1,
  px: 1.5,
  minWidth: 0,
  borderRadius: 5,
  bgcolor: "rgba(255, 255, 255, 0.07)",
  border: "1px solid transparent",
  transition: "border-color 160ms ease, background-color 160ms ease",
  "&:focus-within": { borderColor: "primary.main", bgcolor: "rgba(255, 255, 255, 0.1)" },
};

/**
 * SearchField is the rounded field that searches or filters what is below
 * it. Escape empties it, and so does the cross that shows once it has text.
 * @param {Object} props
 * @param {string} props.label - What it searches, for a screen reader.
 * @param {string} [props.clearLabel] - The same for the cross.
 * @param {(text: string) => void} props.onChange
 * @param {() => void} [props.onClear] - In place of onChange(""). Escape then
 *   does nothing, as emptying the field does more than that.
 * @param {number} [props.height] - 34 is for a toolbar, 38 to 40 for the top of a window.
 */
export function SearchField({
  value,
  onChange,
  onClear,
  label,
  clearLabel = "Clear search",
  placeholder,
  icon: Icon = SearchRoundedIcon,
  iconColor = MUTED,
  height = 36,
  autoFocus = false,
  enterKeyHint,
  sx,
}) {
  const small = height < 36;
  return (
    <Box sx={{ ...pillFieldSx, height, ...(small ? { px: 1.25, gap: 0.75 } : null), ...sx }}>
      <Icon sx={{ fontSize: small ? 18 : 20, color: iconColor }} />
      <InputBase
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={onClear ? undefined : (event) => event.key === "Escape" && onChange("")}
        placeholder={placeholder}
        autoFocus={autoFocus}
        autoComplete="off"
        inputProps={{ "aria-label": label, enterKeyHint }}
        sx={{ flex: "1 1 auto", minWidth: 0, fontSize: height >= 40 ? "0.9375rem" : small ? "0.8125rem" : "0.875rem" }}
      />
      {value ? (
        <IconButton size="small" aria-label={clearLabel} onClick={onClear || (() => onChange(""))} sx={{ mr: -0.75 }}>
          <CloseRoundedIcon sx={{ fontSize: small ? 16 : 20 }} />
        </IconButton>
      ) : null}
    </Box>
  );
}

/** EmptyState is what a window shows in place of a list with nothing in it. */
export function EmptyState({ icon: Icon, title, detail, children }) {
  return (
    <Box sx={{ py: 5, px: 2, textAlign: "center", color: MUTED }}>
      <Icon sx={{ fontSize: 42, opacity: 0.6, mb: 1 }} />
      <Typography sx={{ fontWeight: 600, color: "text.primary" }}>{title}</Typography>
      {detail ? <Typography sx={{ fontSize: "0.875rem", mt: 0.5 }}>{detail}</Typography> : null}
      {children}
    </Box>
  );
}

/**
 * CopyButton puts `text` on the clipboard, and says so for a moment. A
 * browser only offers the clipboard to a secure page, so on others there is
 * no button.
 */
export function CopyButton({ text, label = "Copy", size = "small" }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef(0);
  useEffect(() => () => clearTimeout(timer.current), []);
  if (!text || !navigator.clipboard) return null;
  const copy = async (event) => {
    event.stopPropagation();
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      return;
    }
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 1500);
  };
  return (
    <Tooltip title={copied ? "Copied" : label}>
      <IconButton size="small" aria-label={label} onClick={copy} sx={{ color: copied ? "success.main" : MUTED }}>
        {copied ? <CheckRoundedIcon fontSize={size} /> : <ContentCopyRoundedIcon fontSize={size} />}
      </IconButton>
    </Tooltip>
  );
}
