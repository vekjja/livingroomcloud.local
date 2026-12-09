import React, { useCallback, useEffect, useRef, useState } from "react";
import { Box, Button, IconButton, Typography } from "@mui/material";
import { alpha } from "@mui/material/styles";
import CloseIcon from "@mui/icons-material/Close";
import CheckCircleRoundedIcon from "@mui/icons-material/CheckCircleRounded";
import ErrorRoundedIcon from "@mui/icons-material/ErrorRounded";
import InfoRoundedIcon from "@mui/icons-material/InfoRounded";
import WarningRoundedIcon from "@mui/icons-material/WarningRounded";
import { subscribeNotifications } from "../../utils/notify";

const MAX_SHOWN = 4;
const LEAVE_MS = 220;
const SWIPE_DISMISS = 90;
// An upward swipe needs less: that is the way they leave anyway.
const SWIPE_UP = 36;

const TONES = {
  info: { Icon: InfoRoundedIcon, palette: "primary" },
  success: { Icon: CheckCircleRoundedIcon, palette: "success" },
  warning: { Icon: WarningRoundedIcon, palette: "warning" },
  error: { Icon: ErrorRoundedIcon, palette: "error" },
};

function Note({ note, onDone }) {
  const [leaving, setLeaving] = useState(false);
  const [held, setHeld] = useState(false);
  const [drag, setDrag] = useState({ x: 0, y: 0 });
  const dragRef = useRef(null);
  const tone = TONES[note.severity] || TONES.info;

  // The same message sent again while this one is leaving brings it back.
  useEffect(() => {
    setLeaving(false);
  }, [note.stamp]);

  // One taken away early leaves the way it would have anyway.
  useEffect(() => {
    if (note.gone) setLeaving(true);
  }, [note.gone]);

  // The count restarts when the same message is sent again, and waits while
  // the pointer is over the message so it can be read.
  useEffect(() => {
    if (held || leaving) return undefined;
    const timer = setTimeout(() => setLeaving(true), note.duration);
    return () => clearTimeout(timer);
  }, [held, leaving, note.duration, note.stamp]);

  useEffect(() => {
    if (!leaving) return undefined;
    const timer = setTimeout(() => onDone(note.id), LEAVE_MS);
    return () => clearTimeout(timer);
  }, [leaving, note.id, onDone]);

  // A swipe up or to the side dismisses the message on touch screens.
  const onPointerDown = (event) => {
    if (event.pointerType === "mouse" || event.target.closest("button")) return;
    dragRef.current = { x: event.clientX, y: event.clientY, id: event.pointerId };
    event.currentTarget.setPointerCapture?.(event.pointerId);
    setHeld(true);
  };
  const onPointerMove = (event) => {
    if (!dragRef.current || dragRef.current.id !== event.pointerId) return;
    const y = event.clientY - dragRef.current.y;
    // It only gives a little the other way, down the page.
    setDrag({ x: event.clientX - dragRef.current.x, y: y > 0 ? y / 4 : y });
  };
  const onPointerUp = (event) => {
    if (!dragRef.current || dragRef.current.id !== event.pointerId) return;
    dragRef.current = null;
    setHeld(false);
    if (Math.abs(drag.x) > SWIPE_DISMISS || drag.y < -SWIPE_UP) setLeaving(true);
    else setDrag({ x: 0, y: 0 });
  };

  return (
    <Box
      role={note.severity === "error" ? "alert" : "status"}
      onPointerEnter={(event) => event.pointerType === "mouse" && setHeld(true)}
      onPointerLeave={(event) => event.pointerType === "mouse" && setHeld(false)}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      // These follow the finger, so they are not worth a class each.
      style={{
        transform: `translate(${drag.x}px, ${drag.y}px)${leaving ? " translateY(calc(-100% - 16px)) scale(0.98)" : ""}`,
        opacity: leaving ? 0 : 1 - Math.min(0.6, Math.max(Math.abs(drag.x) / 300, -drag.y / 120)),
        transition: dragRef.current ? "none" : `opacity ${LEAVE_MS}ms ease, transform ${LEAVE_MS}ms ease`,
      }}
      sx={(theme) => {
        const color = theme.palette[tone.palette].main;
        return {
          pointerEvents: "auto",
          position: "relative",
          overflow: "hidden",
          display: "flex",
          alignItems: "flex-start",
          gap: 1.25,
          width: "100%",
          boxSizing: "border-box",
          p: 1.25,
          pr: 0.75,
          borderRadius: 3,
          color: "text.primary",
          bgcolor: "rgba(28, 30, 32, 0.92)",
          backdropFilter: "blur(14px) saturate(1.4)",
          border: `1px solid ${alpha(color, 0.35)}`,
          boxShadow: `0 12px 32px rgba(0,0,0,0.5), 0 0 0 1px rgba(255,255,255,0.04) inset`,
          touchAction: "none",
          // It comes down from above the top of the page.
          animation: "noteIn 300ms cubic-bezier(0.2, 0.9, 0.3, 1.15)",
          "@keyframes noteIn": {
            from: { opacity: 0, transform: "translateY(calc(-100% - 16px)) scale(0.97)" },
            to: { opacity: 1, transform: "translateY(0) scale(1)" },
          },
        };
      }}
    >
      <Box
        sx={(theme) => ({
          flex: "0 0 auto",
          width: 32,
          height: 32,
          borderRadius: 2,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          color: theme.palette[tone.palette].main,
          bgcolor: alpha(theme.palette[tone.palette].main, 0.16),
        })}
      >
        <tone.Icon sx={{ fontSize: 20 }} />
      </Box>
      <Box sx={{ flex: "1 1 auto", minWidth: 0, py: 0.25 }}>
        {note.title ? (
          <Typography sx={{ fontSize: "0.875rem", fontWeight: 700, lineHeight: 1.35 }}>{note.title}</Typography>
        ) : null}
        <Typography
          sx={{
            fontSize: "0.875rem",
            lineHeight: 1.45,
            color: note.title ? "rgba(255,255,255,0.75)" : "text.primary",
            overflowWrap: "anywhere",
          }}
        >
          {note.message}
          {note.count > 1 ? (
            <Box
              component="span"
              sx={{
                ml: 0.75,
                px: 0.6,
                borderRadius: 1,
                fontSize: "0.6875rem",
                fontWeight: 700,
                bgcolor: "rgba(255,255,255,0.1)",
                color: "rgba(255,255,255,0.75)",
                verticalAlign: "1px",
              }}
            >
              ×{note.count}
            </Box>
          ) : null}
        </Typography>
        {note.action ? (
          <Button
            size="small"
            onClick={() => {
              note.action.onClick();
              setLeaving(true);
            }}
            sx={{ mt: 0.5, ml: -0.75, fontWeight: 700, color: `${tone.palette}.main` }}
          >
            {note.action.label}
          </Button>
        ) : null}
      </Box>
      <IconButton
        size="small"
        aria-label="Dismiss"
        onClick={() => setLeaving(true)}
        sx={{ flex: "0 0 auto", color: "rgba(255,255,255,0.5)", p: 0.5, "&:hover": { color: "text.primary" } }}
      >
        <CloseIcon sx={{ fontSize: 16 }} />
      </IconButton>
      <Box
        key={note.stamp}
        aria-hidden="true"
        sx={(theme) => ({
          position: "absolute",
          left: 0,
          bottom: 0,
          height: 2,
          width: "100%",
          transformOrigin: "left center",
          bgcolor: alpha(theme.palette[tone.palette].main, 0.7),
          animation: `noteTimer ${note.duration}ms linear forwards`,
          animationPlayState: held ? "paused" : "running",
          "@keyframes noteTimer": { from: { transform: "scaleX(1)" }, to: { transform: "scaleX(0)" } },
        })}
      />
    </Box>
  );
}

/**
 * Shows messages sent with notify(). Mounted once, above every window, at the
 * top of the page with the newest first.
 */
export default function Notifications() {
  const [notes, setNotes] = useState([]);
  const stampRef = useRef(0);

  useEffect(
    () =>
      subscribeNotifications((note) => {
        if (note.dismiss) {
          setNotes((prev) => prev.map((item) => (item.id === note.dismiss || item.also?.includes(note.dismiss) ? { ...item, gone: true } : item)));
          return;
        }
        stampRef.current += 1;
        const stamp = stampRef.current;
        setNotes((prev) => {
          // The same message again refreshes the one on screen instead of stacking.
          const repeat = prev.find(
            (item) => item.message === note.message && item.severity === note.severity
          );
          if (repeat) {
            return prev.map((item) =>
              // It answers to the id of the repeat too.
              item === repeat ? { ...item, stamp, count: (item.count || 1) + 1, also: [...(item.also || []), note.id], gone: false } : item
            );
          }
          return [...prev, { ...note, stamp, count: 1 }].slice(-MAX_SHOWN);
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
        // Just under the bar of apps, which they would hide otherwise, and
        // under the mini player when it is in their corner.
        top: "max(calc(var(--app-chrome-bottom, 0px) + 10px), var(--notes-below, 0px))",
        transition: "top 160ms ease",
        left: "50%",
        transform: "translateX(-50%)",
        width: "min(400px, calc(100vw - 24px))",
        display: "flex",
        flexDirection: "column",
        gap: 1,
        pointerEvents: "none",
        "@media (min-width: 900px)": {
          left: "auto",
          right: 20,
          transform: "none",
        },
      }}
    >
      {[...notes].reverse().map((note) => (
        <Note key={note.id} note={note} onDone={remove} />
      ))}
    </Box>
  );
}
