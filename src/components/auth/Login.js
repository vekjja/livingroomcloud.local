import React, { useEffect, useRef, useState } from "react";
import { Box, Button, CircularProgress, IconButton, InputBase, Modal, Typography } from "@mui/material";
import { alpha, keyframes } from "@mui/material/styles";
import CloudCircleRoundedIcon from "@mui/icons-material/CloudCircleRounded";
import LockRoundedIcon from "@mui/icons-material/LockRounded";
import VisibilityIcon from "@mui/icons-material/Visibility";
import VisibilityOffIcon from "@mui/icons-material/VisibilityOff";
import { MUTED } from "../../theme/colors";
import { apiRequest } from "../../utils/api";
import { setAuthToken } from "../../utils/auth";
import { setRole } from "../../utils/access";
import { pillFieldSx, primaryPillSx } from "../common/controls";

const SHAKE = [0, -6, 6, -6, 6, 0].map((x) => ({ transform: `translateX(${x}px)` }));

const rise = keyframes`
  from { opacity: 0; transform: translateY(12px); }
`;

const waitWords = (seconds) => {
  if (seconds >= 90) return `${Math.ceil(seconds / 60)} minutes`;
  return seconds === 1 ? "1 second" : `${seconds} seconds`;
};

// useCountdown counts whole seconds down to zero. start() begins again.
function useCountdown() {
  const [until, setUntil] = useState(0);
  const [left, setLeft] = useState(0);
  useEffect(() => {
    if (!until) return undefined;
    const tick = () => {
      const seconds = Math.max(0, Math.ceil((until - Date.now()) / 1000));
      setLeft(seconds);
      if (!seconds) setUntil(0);
    };
    tick();
    const timer = setInterval(tick, 250);
    return () => clearInterval(timer);
  }, [until]);
  return [left, (seconds) => setUntil(Date.now() + seconds * 1000)];
}

/** Login is the door: the page behind it opens with the admin's, the downloader's or the viewer's password. */
export default function Login({ onLoginSuccess }) {
  const [shown, setShown] = useState(false);
  const [capsLock, setCapsLock] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [wait, startWait] = useCountdown();
  const fieldRef = useRef(null);
  const inputRef = useRef(null);

  const handleSubmit = async (event) => {
    event.preventDefault();
    // A password the browser filled in by itself may be in the field without
    // the page having been told.
    const password = inputRef.current.value;
    if (loading || wait) return;
    if (!password) {
      inputRef.current.focus();
      return;
    }
    setError("");
    setLoading(true);
    try {
      const response = await apiRequest("/api/auth/login", { json: { password } });
      const data = await response.json().catch(() => ({}));
      if (response.status === 429) {
        // Too many wrong passwords from this device. The server will not
        // check another one until the wait is over.
        startWait(Number(data.retryAfter) || Number(response.headers.get("Retry-After")) || 30);
        setLoading(false);
        return;
      }
      if (!response.ok) {
        throw new Error(response.status === 401 ? "That's not the password. Have another go." : data.error || "Could not sign in");
      }
      setRole(data.role);
      // There is no token when the password was turned off in the meantime.
      if (data.token) setAuthToken(data.token);
      onLoginSuccess();
    } catch (err) {
      setError(err.message || "Could not sign in. Please try again.");
      setLoading(false);
      if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) fieldRef.current?.animate?.(SHAKE, 360);
      // Ready to be typed over.
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  };

  const noteCapsLock = (event) => setCapsLock(Boolean(event.getModifierState?.("CapsLock")));

  const problem = wait ? `That's a lot of guesses. Try again in ${waitWords(wait)}.` : error;

  return (
    // Nothing closes it but the password. It covers the toolbar too, which is
    // no use before then.
    <Modal open disableEscapeKeyDown hideBackdrop aria-labelledby="login-title" sx={{ zIndex: 1400 }}>
      <Box
        sx={(theme) => ({
          position: "absolute",
          inset: 0,
          outline: 0,
          overflowY: "auto",
          display: "flex",
          p: 2,
          boxSizing: "border-box",
          backgroundColor: "#0d0e10",
          backgroundImage: `radial-gradient(60% 50% at 50% 0%, ${alpha(theme.palette.primary.main, 0.16)}, transparent), radial-gradient(50% 45% at 85% 100%, ${alpha(
            theme.palette.activity.paused,
            0.22
          )}, transparent)`,
        })}
      >
        {/* In the middle, and a little above it, where a phone's keyboard
            leaves it in sight. */}
        <Box
          component="form"
          onSubmit={handleSubmit}
          noValidate
          sx={{
            m: "auto",
            pb: { xs: "16vh", sm: "8vh" },
            width: "100%",
            maxWidth: 340,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            textAlign: "center",
            "@media (prefers-reduced-motion: no-preference)": { animation: `${rise} 320ms ease-out` },
          }}
        >
          <CloudCircleRoundedIcon
            sx={(theme) => ({ fontSize: 76, color: "primary.main", filter: `drop-shadow(0 0 22px ${alpha(theme.palette.primary.main, 0.45)})` })}
          />
          <Typography id="login-title" component="h1" sx={{ mt: 1.5, fontSize: "1.5rem", fontWeight: 700, lineHeight: 1.2 }}>
            Living Room Cloud
          </Typography>
          <Typography sx={{ mt: 0.75, mb: 3, fontSize: "0.9375rem", color: MUTED }}>Knock knock. What's the password?</Typography>

          <Box
            ref={fieldRef}
            sx={{
              ...pillFieldSx,
              alignSelf: "stretch",
              height: 50,
              pl: 2,
              pr: 0.75,
              borderRadius: "25px",
              borderColor: problem ? "error.main" : "rgba(255, 255, 255, 0.12)",
            }}
          >
            <LockRoundedIcon sx={{ fontSize: 20, color: MUTED }} />
            <InputBase
              inputRef={inputRef}
              autoFocus
              fullWidth
              type={shown ? "text" : "password"}
              name="password"
              placeholder="Password"
              onChange={() => setError("")}
              onKeyDown={noteCapsLock}
              onKeyUp={noteCapsLock}
              readOnly={loading}
              autoComplete="current-password"
              // Smaller than this and an iPhone zooms in on it.
              sx={{ fontSize: "1rem" }}
              inputProps={{
                "aria-label": "Password",
                "aria-invalid": Boolean(problem),
                "aria-describedby": "login-problem",
                autoCapitalize: "off",
                autoCorrect: "off",
                spellCheck: false,
                enterKeyHint: "go",
              }}
            />
            <IconButton
              aria-label={shown ? "Hide password" : "Show password"}
              // The field keeps its focus, and a phone its keyboard.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => setShown(!shown)}
              sx={{ color: MUTED }}
            >
              {shown ? <VisibilityOffIcon fontSize="small" /> : <VisibilityIcon fontSize="small" />}
            </IconButton>
          </Box>
          {/* Its line is always there, so that nothing moves when it has something to say. */}
          <Typography
            id="login-problem"
            role="status"
            sx={{ minHeight: 20, my: 1, fontSize: "0.8125rem", lineHeight: "20px", color: problem ? "error.light" : MUTED }}
          >
            {problem || (capsLock ? "Caps Lock is on." : "")}
          </Typography>

          <Button
            type="submit"
            variant="contained"
            fullWidth
            disabled={loading || Boolean(wait)}
            sx={{ ...primaryPillSx, height: 50, borderRadius: "25px", fontSize: "1rem" }}
          >
            {loading ? <CircularProgress size={22} aria-label="Signing in" sx={{ color: "inherit" }} /> : "Sign in"}
          </Button>
        </Box>
      </Box>
    </Modal>
  );
}
