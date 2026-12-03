import { createTheme } from "@mui/material/styles";
import { defaultColors } from "./colors";

export function createAppTheme(overrides = {}) {
  const colors = { ...defaultColors, ...overrides };
  return createTheme({
    typography: {
      fontFamily: [
        "Roboto",
        "-apple-system",
        "BlinkMacSystemFont",
        '"Segoe UI"',
        '"Helvetica Neue"',
        "Arial",
        "sans-serif",
        '"Apple Color Emoji"',
        '"Segoe UI Emoji"',
        '"Segoe UI Symbol"',
      ].join(","),
      headerFontFamily: [
        "Roboto",
        "Source Code Pro",
        "Menlo",
        "Consolas",
        "Liberation Mono",
        "Courier New",
        "monospace",
      ].join(","),
    },
    shape: {
      borderRadius: 3,
    },
    palette: {
      mode: "dark",
      primary: {
        main: colors.primary,
        alt: colors.accent,
      },
      secondary: {
        main: colors.surface,
      },
      error: {
        main: colors.error,
        alt: colors.accent,
      },
      success: {
        main: colors.success,
      },
      warning: {
        main: colors.warning,
      },
      // Playing media, an active download, and a running conversion share this.
      // Anything paused takes the accent color: the header, the toolbar
      // buttons, the card borders, and the rows inside the cards.
      activity: {
        main: colors.activity,
        paused: colors.accent,
      },
      musicPlayer: {
        playing: colors.activity,
        paused: colors.accent,
        stopped: colors.surface,
      },
    },
    components: {
      MuiTooltip: {
        styleOverrides: {
          tooltip: {
            fontSize: "0.75rem",
            backgroundColor: "primary",
            color: "white",
            padding: "6px 10px",
            borderRadius: "4px",
            maxWidth: "200px",
            textAlign: "center",
            fontFamily: "Roboto Slab, sans-serif",
          },
          arrow: {
            color: "primary",
          },
        },
        defaultProps: {
          arrow: true,
          placement: "bottom",
          // The popper sits on top of the anchor and steals the click. Keep the
          // label below the button, and let clicks pass through the popup.
          disableInteractive: true,
          enterDelay: 300,
          leaveDelay: 0,
          enterNextDelay: 150,
          slotProps: {
            popper: {
              popperOptions: {
                modifiers: [
                  {
                    name: "offset",
                    options: { offset: [0, 9] },
                  },
                ],
              },
            },
          },
        },
      },
    },
  });
}
