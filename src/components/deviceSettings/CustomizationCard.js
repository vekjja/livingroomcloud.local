import React from "react";
import { Box, Button, ButtonBase, Typography } from "@mui/material";
import CheckRoundedIcon from "@mui/icons-material/CheckRounded";
import {
  themeColorFields,
  themeColorsAreDefault,
  useThemeColors,
} from "../../theme/themeColors";
import { defaultColors } from "../../theme/colors";
import { MUTED, SettingsSection } from "./settingsUi";
import TvWallpaperSetting from "../tv/TvWallpaperSetting";
import { useIsAdmin } from "../../utils/access";

// One-click palettes. Each sets the colors people notice most and leaves the
// rest at their defaults. The accent is what a paused player takes and the
// activity color what a playing one takes, so the two are never the same.
const PRESETS = [
  { name: "Living Room Cloud", colors: {} },
  { name: "Sunset", colors: { primary: "#ffb347", accent: "#9d4edd", activity: "#ff4f81" } },
  { name: "Mint", colors: { primary: "#3ef0b0", accent: "#ffb703", activity: "#7b61ff" } },
  { name: "Sky", colors: { primary: "#7cc4ff", accent: "#ffa94d", activity: "#ff6fae" } },
  { name: "Lilac", colors: { primary: "#c3a6ff", accent: "#ffd166", activity: "#ff7ab6" } },
];

// The same idea for a dim room: the surface, which is the frame around
// every card and the bar at the top, goes close to black, and the colors on
// it are a little softer.
const DARK_PRESETS = [
  { name: "Midnight", colors: { primary: "#6ea8ff", accent: "#ffa200", activity: "#ff5c8a", surface: "#161b26" } },
  { name: "Graphite", colors: { primary: "#d7dde5", accent: "#ffa200", activity: "#ff7a59", surface: "#1c1c1e" } },
  { name: "Abyss", colors: { primary: "#47fff0", accent: "#ffa200", activity: "#ff00a2", surface: "#0b0b0d" } },
  { name: "Forest", colors: { primary: "#7ddc8a", accent: "#ffc857", activity: "#ff8a5c", surface: "#141d18" } },
  { name: "Ember", colors: { primary: "#ff8a3d", accent: "#ffd166", activity: "#ff4d6d", surface: "#1f1514" } },
];

function presetColors(preset) {
  return { ...defaultColors, ...preset.colors };
}

function samePalette(a, b) {
  return themeColorFields.every(({ key }) => String(a[key] || "").toLowerCase() === String(b[key] || "").toLowerCase());
}

export default function CustomizationCard() {
  const isAdmin = useIsAdmin();
  const { colors, setColor, resetColors } = useThemeColors();
  const isDefault = themeColorsAreDefault(colors);

  const applyPreset = (preset) => {
    if (!Object.keys(preset.colors).length) {
      resetColors();
      return;
    }
    const next = presetColors(preset);
    themeColorFields.forEach(({ key }) => setColor(key, next[key]));
  };

  // One tile for each palette. A dark one is drawn on its own surface, so
  // the tile shows how dark it is.
  const tiles = (presets, dark) => (
    <Box sx={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(132px, 1fr))", gap: 1, p: 1.5 }}>
      {presets.map((preset) => {
        const palette = presetColors(preset);
        const active = samePalette(colors, palette);
        return (
          <ButtonBase
            key={preset.name}
            onClick={() => applyPreset(preset)}
            aria-pressed={active}
            sx={{
              display: "flex",
              flexDirection: "column",
              alignItems: "stretch",
              gap: 0.75,
              p: 1,
              borderRadius: 1.5,
              border: "1px solid",
              borderColor: active ? "primary.main" : "rgba(255,255,255,0.08)",
              bgcolor: dark ? palette.surface : "rgba(0,0,0,0.2)",
              "&:hover": { borderColor: active ? "primary.main" : "rgba(255,255,255,0.25)" },
            }}
          >
            <Box sx={{ display: "flex", height: 28, borderRadius: 1, overflow: "hidden" }}>
              <Box sx={{ flex: 3, bgcolor: palette.primary }} />
              <Box sx={{ flex: 1, bgcolor: palette.accent }} />
              <Box sx={{ flex: 1, bgcolor: palette.activity }} />
            </Box>
            <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <Typography noWrap sx={{ fontSize: "0.8125rem", fontWeight: 600, minWidth: 0 }}>
                {preset.name}
              </Typography>
              {active ? <CheckRoundedIcon sx={{ fontSize: 16, color: "primary.main" }} /> : null}
            </Box>
          </ButtonBase>
        );
      })}
    </Box>
  );

  return (
    <>
      <SettingsSection title="Palettes" description="Pick a look, then fine-tune any color below.">
        {tiles(PRESETS, false)}
      </SettingsSection>

      <SettingsSection title="Dark themes" description="Darker frames and softer colors, for a dim room.">
        {tiles(DARK_PRESETS, true)}
      </SettingsSection>

      <SettingsSection
        title="Colors"
        action={
          <Button size="small" onClick={resetColors} disabled={isDefault} sx={{ textTransform: "none" }}>
            Reset to default
          </Button>
        }
      >
        <Box sx={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))", gap: 1, p: 1.5 }}>
          {themeColorFields.map(({ key, label }) => {
            const value = String(colors[key] || "").toLowerCase();
            return (
              <Box
                key={key}
                component="label"
                sx={{
                  position: "relative",
                  display: "flex",
                  alignItems: "center",
                  gap: 1.25,
                  p: 1,
                  borderRadius: 1.5,
                  bgcolor: "rgba(0,0,0,0.2)",
                  cursor: "pointer",
                  "&:hover": { bgcolor: "rgba(255,255,255,0.05)" },
                  "&:focus-within": { outline: "2px solid", outlineColor: "primary.main" },
                }}
              >
                <Box
                  sx={{
                    width: 32,
                    height: 32,
                    borderRadius: "50%",
                    bgcolor: value,
                    flex: "0 0 auto",
                    boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.2)",
                  }}
                />
                <Box sx={{ minWidth: 0, textAlign: "left" }}>
                  <Typography sx={{ fontSize: "0.875rem", fontWeight: 600 }}>{label}</Typography>
                  <Typography sx={{ fontSize: "0.75rem", fontFamily: "'Source Code Pro', monospace", color: MUTED }}>
                    {value.toUpperCase()}
                  </Typography>
                </Box>
                <Box
                  component="input"
                  type="color"
                  aria-label={`${label} color`}
                  value={value}
                  onChange={(event) => setColor(key, event.target.value)}
                  sx={{ position: "absolute", inset: 0, opacity: 0, width: "100%", height: "100%", cursor: "pointer" }}
                />
              </Box>
            );
          })}
        </Box>
      </SettingsSection>
      {/* The TV's picture is the device's, and an admin's to change. */}
      {isAdmin ? <TvWallpaperSetting /> : null}
    </>
  );
}
