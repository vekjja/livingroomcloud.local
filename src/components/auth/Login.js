import React, { useState } from "react";
import { Box, TextField, Button, Alert, CircularProgress } from "@mui/material";
import { apiRequest } from "../../utils/api";
import { setAuthToken } from "../../utils/auth";
import { setRole } from "../../utils/access";
import { primaryPillSx } from "../common/controls";
import SettingsModal from "../common/SettingsModal";

const Login = ({ onLoginSuccess }) => {
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError(null);
    setLoading(true);

    try {
      const response = await apiRequest("/api/auth/login", { json: { password } });
      const data = await response.json().catch(() => ({}));

      if (response.status === 429) {
        // Too many wrong passwords from this device. The server will not
        // check another one until the wait is over.
        const seconds = Number(data.retryAfter) || Number(response.headers.get("Retry-After")) || 30;
        const wait = seconds >= 90 ? `${Math.ceil(seconds / 60)} minutes` : `${seconds} seconds`;
        throw new Error(`Too many attempts. Try again in ${wait}.`);
      }
      if (!response.ok) {
        throw new Error(response.status === 401 ? "That password is not right." : data.error || "Login failed");
      }

      setRole(data.role);
      // There is no token when the password was turned off in the meantime.
      if (data.token) setAuthToken(data.token);
      onLoginSuccess();
    } catch (err) {
      setError(err.message || "Failed to login. Please try again.");
      setLoading(false);
    }
  };

  return (
    <SettingsModal
      title="Living Room Cloud"
      // Nothing closes it but the password.
      disableEscapeKeyDown
      // Above the toolbar, which is no use before a password is given.
      zIndex={1400}
      actions={
        <Button
          type="submit"
          form="login-form"
          variant="contained"
          disabled={loading}
          fullWidth
          sx={{ ...primaryPillSx, height: 44 }}
        >
          {loading ? <CircularProgress size={24} /> : "Sign in"}
        </Button>
      }
    >
      <Box
        component="form"
        id="login-form"
        onSubmit={handleSubmit}
        sx={{ display: "flex", flexDirection: "column", gap: 2 }}
      >
        {error && (
          <Alert severity="error" onClose={() => setError(null)}>
            {error}
          </Alert>
        )}

        <TextField
          label="Password"
          type="password"
          variant="outlined"
          fullWidth
          autoFocus
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
          disabled={loading}
          autoComplete="current-password"
        />
      </Box>
    </SettingsModal>
  );
};

export default Login;
