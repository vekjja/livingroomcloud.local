// The page a shared link opens: it plays one video or one song, and has none
// of the dashboard in it.

import React from "react";
import ReactDOM from "react-dom/client";
import { ThemeProvider } from "@mui/material/styles";
import "../index.css";
import { ErrorBoundary } from "../fatal";
import { defaultColors } from "../theme/colors";
import { createAppTheme } from "../theme/createAppTheme";
import SharePage from "./SharePage";

ReactDOM.createRoot(document.getElementById("root")).render(
  <ErrorBoundary>
    <ThemeProvider theme={createAppTheme(defaultColors)}>
      <SharePage />
    </ThemeProvider>
  </ErrorBoundary>
);
