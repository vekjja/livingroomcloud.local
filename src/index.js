import React from "react";
import ReactDOM from "react-dom/client";
import "./index.css";
// Before the app, so that a failure while that loads is shown too.
import { ErrorBoundary } from "./fatal";
import App from "./App";

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>
);
