import React, { useEffect, useRef, useState } from "react";
import { Box, Button, CircularProgress, IconButton, InputBase, Typography } from "@mui/material";
import LockRoundedIcon from "@mui/icons-material/LockRounded";
import VisibilityIcon from "@mui/icons-material/Visibility";
import VisibilityOffIcon from "@mui/icons-material/VisibilityOff";
import { EmptyState, pillFieldSx, primaryPillSx } from "../../common/controls";
import { MUTED } from "../../../theme/colors";
import { useCountdown, waitWords } from "../../../utils/countdown";

/**
 * TerminalLock asks for the terminal's password.
 * @param {Object} props
 * @param {boolean} props.busy - The device is looking at one.
 * @param {{wrong: boolean, wait: number}} [props.answer] - What the device
 *   said to the last one: that it was wrong, or how many seconds it is until
 *   it looks at another.
 * @param {(password: string) => void} props.onUnlock
 */
export default function TerminalLock({ busy, answer, onUnlock }) {
  const [shown, setShown] = useState(false);
  const [error, setError] = useState("");
  const [wait, startWait] = useCountdown();
  const inputRef = useRef(null);

  useEffect(() => {
    if (!answer) return;
    if (answer.wait) startWait(answer.wait);
    else if (answer.wrong) setError("That's not it. Have another go.");
    // Ready to be typed over.
    inputRef.current?.focus();
    inputRef.current?.select();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [answer]);

  const submit = (event) => {
    event.preventDefault();
    // A password the browser filled in by itself may be in the field without
    // the page having been told.
    const password = inputRef.current.value;
    if (busy || wait) return;
    if (!password) {
      inputRef.current.focus();
      return;
    }
    setError("");
    onUnlock(password);
  };

  const problem = wait ? `That's a lot of guesses. Try again in ${waitWords(wait)}.` : error;

  return (
    <EmptyState icon={LockRoundedIcon} title="Staff only" detail="The terminal has a password of its own. What is it?">
      <Box component="form" onSubmit={submit} noValidate sx={{ mt: 2.5, mx: "auto", maxWidth: 300, display: "flex", flexDirection: "column" }}>
        <Box sx={{ ...pillFieldSx, height: 46, pl: 2, pr: 0.5, borderRadius: "23px", borderColor: problem ? "error.main" : "rgba(255, 255, 255, 0.12)" }}>
          <InputBase
            inputRef={inputRef}
            autoFocus
            fullWidth
            type={shown ? "text" : "password"}
            name="terminal-password"
            placeholder="Terminal password"
            onChange={() => setError("")}
            readOnly={busy}
            autoComplete="current-password"
            // Smaller than this and an iPhone zooms in on it.
            sx={{ fontSize: "1rem", color: "text.primary" }}
            inputProps={{
              "aria-label": "Terminal password",
              "aria-invalid": Boolean(problem),
              "aria-describedby": "terminal-lock-problem",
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
        <Typography id="terminal-lock-problem" role="status" sx={{ minHeight: 20, my: 1, fontSize: "0.8125rem", lineHeight: "20px", color: "error.light" }}>
          {problem}
        </Typography>
        <Button type="submit" variant="contained" disabled={busy || Boolean(wait)} sx={{ ...primaryPillSx, height: 46, borderRadius: "23px" }}>
          {busy ? <CircularProgress size={20} aria-label="Checking" sx={{ color: "inherit" }} /> : "Unlock"}
        </Button>
      </Box>
    </EmptyState>
  );
}
