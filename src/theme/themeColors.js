import React, { createContext, useCallback, useContext, useMemo, useState } from "react";
import { ThemeProvider } from "@mui/material/styles";
import { safeGetItem, safeRemoveItem, safeSetItem } from "../utils/storage";
import { defaultColors } from "./colors";
import { createAppTheme } from "./createAppTheme";

const STORAGE_KEY = "livingroom.themeColors";

export const themeColorFields = [
  { key: "primary", label: "Primary" },
  { key: "accent", label: "Accent" },
  { key: "surface", label: "Surface" },
  { key: "error", label: "Error" },
  { key: "success", label: "Success" },
  { key: "warning", label: "Warning" },
  { key: "activity", label: "Activity" },
];

function normalizeHex(value) {
  const match = /^#([0-9a-f]{6})$/i.exec(String(value || "").trim());
  return match ? `#${match[1].toLowerCase()}` : "";
}

function persistColors(colors) {
  const overrides = {};
  for (const key of Object.keys(defaultColors)) {
    const hex = normalizeHex(colors[key]);
    if (hex && hex !== normalizeHex(defaultColors[key])) overrides[key] = hex;
  }
  if (Object.keys(overrides).length === 0) {
    safeRemoveItem(STORAGE_KEY);
    return;
  }
  safeSetItem(STORAGE_KEY, JSON.stringify(overrides));
}

function loadThemeColors() {
  const colors = { ...defaultColors };
  const raw = safeGetItem(STORAGE_KEY);
  if (!raw) return colors;
  try {
    const parsed = JSON.parse(raw);
    for (const key of Object.keys(defaultColors)) {
      const hex = normalizeHex(parsed?.[key]);
      if (hex) colors[key] = hex;
    }
  } catch {
    // Ignore a corrupt saved palette and keep the defaults.
  }
  return colors;
}

export function themeColorsAreDefault(colors) {
  return Object.keys(defaultColors).every(
    (key) => normalizeHex(colors?.[key]) === normalizeHex(defaultColors[key])
  );
}

const ThemeColorsContext = createContext(null);

export function ThemeColorsProvider({ children }) {
  const [colors, setColors] = useState(loadThemeColors);
  const theme = useMemo(() => createAppTheme(colors), [colors]);

  // Takes the colors to change. One that is not a color is left as it was.
  const changeColors = useCallback((changes) => {
    setColors((current) => {
      const next = { ...current };
      for (const key of Object.keys(defaultColors)) next[key] = normalizeHex(changes[key]) || current[key];
      persistColors(next);
      return next;
    });
  }, []);

  const resetColors = useCallback(() => {
    safeRemoveItem(STORAGE_KEY);
    setColors({ ...defaultColors });
  }, []);

  const value = useMemo(
    () => ({ colors, setColors: changeColors, resetColors }),
    [colors, changeColors, resetColors]
  );

  return (
    <ThemeColorsContext.Provider value={value}>
      <ThemeProvider theme={theme}>{children}</ThemeProvider>
    </ThemeColorsContext.Provider>
  );
}

export function useThemeColors() {
  const value = useContext(ThemeColorsContext);
  if (!value) {
    throw new Error("useThemeColors must be used within ThemeColorsProvider");
  }
  return value;
}
