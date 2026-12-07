import { createTheme } from "@mui/material/styles";
import { FLOATING, defaultColors } from "./colors";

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
      button: { textTransform: "none" },
    },
    shape: {
      borderRadius: 3,
    },
    palette: {
      mode: "dark",
      primary: {
        main: colors.primary,
      },
      secondary: {
        main: colors.surface,
      },
      error: {
        main: colors.error,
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
    },
    components: {
      // Every dialog, menu and text field in the app has one look, and this is
      // where it is.
      MuiDialog: {
        styleOverrides: {
          root: { "& > .MuiBackdrop-root": { backgroundColor: "rgba(0, 0, 0, 0.6)", backdropFilter: "blur(4px)" } },
          paper: { ...FLOATING, borderRadius: 16, boxShadow: "0 24px 70px rgba(0, 0, 0, 0.65)" },
        },
      },
      MuiMenu: {
        styleOverrides: {
          paper: { ...FLOATING, minWidth: 190, borderRadius: 12, boxShadow: "0 12px 40px rgba(0, 0, 0, 0.55)" },
          list: { padding: 6 },
        },
      },
      MuiMenuItem: {
        styleOverrides: {
          root: ({ theme }) => ({
            minHeight: 44,
            padding: "6px 12px",
            borderRadius: 8,
            fontSize: "0.875rem",
            "& .MuiListItemIcon-root": { minWidth: 32 },
            [theme.breakpoints.up("sm")]: { minHeight: 38 },
          }),
        },
      },
      MuiOutlinedInput: {
        styleOverrides: {
          root: { borderRadius: 10, backgroundColor: "rgba(255, 255, 255, 0.04)" },
        },
      },
      MuiButton: { styleOverrides: { root: { borderRadius: 15 } } },
      MuiTooltip: {
        styleOverrides: {
          tooltip: {
            fontSize: "0.75rem",
            color: "white",
            padding: "6px 10px",
            borderRadius: "4px",
            maxWidth: "200px",
            textAlign: "center",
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
