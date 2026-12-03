import React, { useCallback, useEffect, useRef, useState } from "react";
import { Box, Fade, IconButton, Paper, Typography } from "@mui/material";
import CloseIcon from "@mui/icons-material/Close";
import CheckCircleOutlineIcon from "@mui/icons-material/CheckCircleOutline";
import ErrorOutlineIcon from "@mui/icons-material/ErrorOutline";
import InfoOutlinedIcon from "@mui/icons-material/InfoOutlined";
import WarningAmberIcon from "@mui/icons-material/WarningAmber";
import { subscribeNotifications } from "../../utils/notify";

const MAX_SHOWN = 4;
const LEAVE_MS = 200;

const TONES = {
  info: { Icon: InfoOutlinedIcon, color: "primary.main" },
  success: { Icon: CheckCircleOutlineIcon, color: "success.main" },
  warning: { Icon: WarningAmberIcon, color: "warning.main" },
  error: { Icon: ErrorOutlineIcon, color: "error.main" },
};

function Note({ note, onDone }) {
  const [shown, setShown] = useState(true);
  const [held, setHeld] = useState(false);
  const tone = TONES[note.severity] || TONES.info;

  // The same message sent again while this one is leaving brings it back.
  useEffect(() => {
    setShown(true);
  }, [note.stamp]);

  // The count restarts when the same message is sent again, and waits while
  // the pointer is over the message so it can be read.
  useEffect(() => {
    if (held || !shown) return undefined;
    const timer = setTimeout(() => setShown(false), note.duration);
    return () => clearTimeout(timer);
  }, [held, shown, note.duration, note.stamp]);

  useEffect(() => {
    if (shown) return undefined;
    const timer = setTimeout(() => onDone(note.id), LEAVE_MS);
    return () => clearTimeout(timer);
  }, [shown, note.id, onDone]);

  return (
    <Fade in={shown} timeout={LEAVE_MS}>
      <Paper
        elevation={6}
        role={note.severity === "error" ? "alert" : "status"}
        onPointerEnter={() => setHeld(true)}
        onPointerLeave={() => setHeld(false)}
        sx={{
          pointerEvents: "auto",
          display: "flex",
          alignItems: "flex-start",
          gap: 1,
          width: "100%",
          boxSizing: "border-box",
          pl: 1.5,
          pr: 0.5,
          py: 1,
          bgcolor: "background.paper",
          backgroundImage: "none",
          border: "1px solid",
          borderColor: tone.color,
          borderRadius: "5px",
          textAlign: "left",
        }}
      >
        <tone.Icon sx={{ color: tone.color, fontSize: 20, mt: "2px", flex: "0 0 auto" }} />
        <Typography variant="body2" sx={{ flex: "1 1 auto", minWidth: 0, py: "2px", overflowWrap: "anywhere" }}>
          {note.message}
        </Typography>
        <IconButton
          size="small"
          aria-label="Dismiss"
          onClick={() => setShown(false)}
          sx={{ flex: "0 0 auto", color: "text.secondary", p: 0.5 }}
        >
          <CloseIcon sx={{ fontSize: 16 }} />
        </IconButton>
      </Paper>
    </Fade>
  );
}

/**
 * Shows messages sent with notify(). Mounted once, above every window.
 */
export default function Notifications() {
  const [notes, setNotes] = useState([]);
  const stampRef = useRef(0);

  useEffect(
    () =>
      subscribeNotifications((note) => {
        stampRef.current += 1;
        const stamp = stampRef.current;
        setNotes((prev) => {
          // The same message again refreshes the one on screen instead of stacking.
          const repeat = prev.find(
            (item) => item.message === note.message && item.severity === note.severity
          );
          if (repeat) {
            return prev.map((item) => (item === repeat ? { ...item, stamp } : item));
          }
          return [...prev, { ...note, stamp }].slice(-MAX_SHOWN);
        });
      }),
    []
  );

  const remove = useCallback((id) => {
    setNotes((prev) => prev.filter((item) => item.id !== id));
  }, []);

  if (!notes.length) return null;

  return (
    <Box
      aria-live="polite"
      sx={{
        position: "fixed",
        zIndex: (theme) => theme.zIndex.snackbar,
        left: "50%",
        transform: "translateX(-50%)",
        bottom: "max(16px, env(safe-area-inset-bottom))",
        width: "min(420px, calc(100vw - 24px))",
        display: "flex",
        flexDirection: "column",
        gap: 1,
        pointerEvents: "none",
      }}
    >
      {notes.map((note) => (
        <Note key={note.id} note={note} onDone={remove} />
      ))}
    </Box>
  );
}
