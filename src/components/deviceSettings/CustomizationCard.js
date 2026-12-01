import React from "react";
import { Box, Button, Typography } from "@mui/material";
import FormatPaintIcon from "@mui/icons-material/FormatPaint";
import InfoCard from "../common/InfoCard";
import {
  themeColorFields,
  themeColorsAreDefault,
  useThemeColors,
} from "../../theme/themeColors";

export default function CustomizationCard() {
  const { colors, setColor, resetColors } = useThemeColors();
  const isDefault = themeColorsAreDefault(colors);

  return (
    <InfoCard title="Customization" icon={FormatPaintIcon} gridSize={{ xs: 12 }}>
      {themeColorFields.map(({ key, label }) => {
        const value = String(colors[key] || "").toLowerCase();
        return (
          <Box
            key={key}
            sx={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 1,
              minWidth: 0,
            }}
          >
            <Typography variant="body2">{label}</Typography>
            <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
              <Typography
                variant="caption"
                sx={{ fontFamily: "monospace", color: "text.secondary" }}
              >
                {value.toUpperCase()}
              </Typography>
              <Box
                component="input"
                type="color"
                aria-label={`${label} color`}
                value={value}
                onChange={(event) => setColor(key, event.target.value)}
                sx={{
                  width: 42,
                  height: 32,
                  p: 0,
                  border: "1px solid",
                  borderColor: "divider",
                  borderRadius: "3px",
                  backgroundColor: "transparent",
                  cursor: "pointer",
                  "&::-webkit-color-swatch-wrapper": { p: 0 },
                  "&::-webkit-color-swatch": {
                    border: "none",
                    borderRadius: "2px",
                  },
                  "&::-moz-color-swatch": {
                    border: "none",
                    borderRadius: "2px",
                  },
                }}
              />
            </Box>
          </Box>
        );
      })}
      <Box sx={{ display: "flex", justifyContent: "flex-end" }}>
        <Button
          size="small"
          variant="outlined"
          onClick={resetColors}
          disabled={isDefault}
        >
          Default
        </Button>
      </Box>
    </InfoCard>
  );
}
