// The mini player on a computer: what plays and its controls in a little
// window of their own, above all the others. It shows while no window does,
// and goes behind a dialog, which is there to be answered.
// Dragged out of the page it goes into the browser's picture-in-picture, which
// stays on top of the other programs too.

import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Box, Typography, useMediaQuery } from "@mui/material";
import { useTheme } from "@mui/material/styles";
import OpenInFullRoundedIcon from "@mui/icons-material/OpenInFullRounded";
import PictureInPictureAltRoundedIcon from "@mui/icons-material/PictureInPictureAltRounded";
import { MUTED } from "../../theme/colors";
import { notify } from "../../utils/notify";
import { useEvent } from "../../utils/useEvent";
import { EdgeHandles, MOVE_THRESHOLD, followPointer, swallowClick } from "../common/pointer";
import { PlayerButton } from "./PlayerControls";
import { belowFor, boxOf, keepInView, placeOf, pulled, readPlace, savePlace } from "./floatingPlace";
import { canPopOut, openCard } from "./pictureCard";

// A press on one of these is for it. Anywhere else grabs the player.
const CONTROLS = "button:not([data-grab]), a, input, [role='slider'], .MuiSlider-root, [data-edge]";

const viewNow = () => ({ w: window.innerWidth, h: window.innerHeight });

const outside = ({ clientX, clientY }) => clientX < 0 || clientY < 0 || clientX > window.innerWidth || clientY > window.innerHeight;

// With this much height there is room for a picture over the controls.
const TALL = "@container mini (min-height: 200px)";

const plainButton = { p: 0, border: 0, background: "none", color: "inherit", font: "inherit", textAlign: "left" };

function usePlace(kind) {
  const [view, setView] = useState(viewNow);
  const [place, setPlace] = useState(readPlace);
  // Where it is while it is being resized.
  const [draft, setDraft] = useState(null);
  useEffect(() => {
    const measure = () => setView(viewNow());
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);
  const keep = (box, resized) => {
    const next = { at: placeOf(box, viewNow()), sizes: resized ? { ...place.sizes, [kind]: { w: box.w, h: box.h } } : place.sizes };
    setPlace(next);
    savePlace(next);
  };
  const box = draft || boxOf(place, kind, view);
  const below = belowFor(box, view);
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty("--notes-below", `${below}px`);
    return () => root.style.removeProperty("--notes-below");
  }, [below]);
  return { box, setDraft, keep };
}

// CardOut keeps the card in the browser's window up to date. It draws nothing
// on the page. Once a second is enough for the bar, and all that a page in the
// background gets.
function CardOut({ card, about }) {
  const accent = useTheme().palette.primary.main;
  const latest = useRef(null);
  latest.current = { ...about, accent };
  const { art, title, subtitle } = about;
  useEffect(() => {
    const picture = new Image();
    const draw = () => card.draw({ ...latest.current, share: latest.current.progress(), picture });
    picture.crossOrigin = "anonymous";
    picture.onload = draw;
    if (art) picture.src = art;
    draw();
    const timer = setInterval(draw, 1000);
    return () => {
      clearInterval(timer);
      picture.onload = null;
    };
  }, [card, art, title, subtitle]);
  return null;
}

/**
 * FloatingPlayer is the mini player, on the page or out of it.
 * @param {Object} props - What FloatingBox takes, and
 * @param {Object} [props.card] - What the card says while it is out: { title, subtitle, art, progress }.
 *   progress answers with how far it is, from 0 to 1.
 * @param {() => Promise} [props.onPopOut] - In place of the card: puts the
 *   video itself into picture-in-picture. Whoever draws this player leaves it
 *   away then.
 * @param {(out: boolean) => void} [props.onOut] - The card is out, or back.
 */
export default function FloatingPlayer({ card, onPopOut, onOut, ...box }) {
  const [out, setOut] = useState(null);
  // Whether there still is a player, for a window that takes a moment to open.
  const here = useRef(false);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  useEffect(() => {
    if (!out) return undefined;
    onOut?.(true);
    return () => {
      onOut?.(false);
      out.close();
    };
  }, [out, onOut]);

  const popOut = useEvent(async () => {
    try {
      if (onPopOut) {
        await onPopOut();
        return;
      }
      const opened = await openCard(() => setOut(null));
      if (here.current) setOut(opened);
      else opened.close();
    } catch (err) {
      console.warn("🪟 Could not pop the player out:", err.message);
      // The browser wants a press that is no older than a few seconds, and a
      // slow drag takes longer.
      notify(err.name === "NotAllowedError" ? "That took a bit long for the browser. Press the pop-out button instead." : "The browser couldn't pop it out.");
    }
  });

  if (out) return <CardOut card={out} about={card} />;
  return <FloatingBox {...box} onPopOut={canPopOut ? popOut : undefined} />;
}

/**
 * FloatingBox is the mini player on the page. It is dragged by anything that is not a
 * button, and resized by its edges and corners.
 * @param {Object} props
 * @param {"music"|"video"|"tv"} props.kind - Each has a size of its own.
 * @param {string} props.label
 * @param {React.ReactNode} props.picture - Fills what is over the controls, when there is room.
 * @param {React.ReactNode} props.art - The same small, beside the name, when there is not.
 * @param {string} props.title
 * @param {React.ReactNode} [props.subtitle]
 * @param {string} props.openLabel
 * @param {() => void} props.onOpen - Opens the window of the player.
 * @param {() => void} [props.onPopOut] - It was dragged out of the page, or its button was pressed.
 * @param {React.ReactNode} props.stop - The button that ends it.
 * @param {React.ReactNode} props.timeline
 * @param {React.ReactNode} props.transport
 * @param {React.ReactNode} [props.left] - Buttons on the left of the transport,
 * @param {React.ReactNode} [props.right] - and on the right of it.
 */
function FloatingBox({ kind, label, picture, art, title, subtitle, openLabel, onOpen, onPopOut, stop, timeline, transport, left, right }) {
  const { box, setDraft, keep } = usePlace(kind);
  const nodeRef = useRef(null);
  // A finger needs more to hold on to than a mouse.
  const coarse = useMediaQuery("(pointer: coarse)");

  // While it moves only its transform changes, so nothing is drawn again until
  // it is let go.
  const grab = (event) => {
    if (!event.isPrimary || event.button !== 0 || event.target.closest(CONTROLS)) return;
    const node = nodeRef.current;
    const { clientX, clientY } = event;
    let spot = null;
    followPointer(
      (move) => {
        const dx = move.clientX - clientX;
        const dy = move.clientY - clientY;
        if (!spot && Math.hypot(dx, dy) < MOVE_THRESHOLD) return;
        if (!spot) {
          node.dataset.moving = "";
          // So that it is still told of the pointer once that has left the page.
          node.setPointerCapture?.(event.pointerId);
        }
        if (onPopOut && outside(move)) node.dataset.leaving = "";
        else delete node.dataset.leaving;
        spot = keepInView({ ...box, x: box.x + dx, y: box.y + dy }, viewNow());
        node.style.transform = `translate3d(${spot.x - box.x}px, ${spot.y - box.y}px, 0)`;
      },
      (end) => {
        if (!spot) return;
        delete node.dataset.moving;
        delete node.dataset.leaving;
        node.style.transform = "";
        swallowClick();
        // Out of the page it has no place there, and comes back to the last one.
        if (onPopOut && end.type === "pointerup" && outside(end)) {
          onPopOut();
          return;
        }
        node.style.left = `${spot.x}px`;
        node.style.top = `${spot.y}px`;
        keep(spot);
      }
    );
  };

  const resize = (edge, event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const { clientX, clientY } = event;
    let latest = null;
    followPointer(
      (move) => {
        latest = pulled(box, edge, move.clientX - clientX, move.clientY - clientY, viewNow());
        setDraft(latest);
      },
      () => {
        setDraft(null);
        if (latest) keep(latest, true);
      }
    );
  };

  return createPortal(
    <Box
      component="section"
      aria-label={label}
      ref={nodeRef}
      onPointerDown={grab}
      style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
      sx={{
        position: "fixed",
        // Above the windows, and below a dialog or a menu (1300).
        zIndex: 1250,
        boxSizing: "border-box",
        overflow: "hidden",
        display: "flex",
        flexDirection: "column",
        justifyContent: "center",
        containerType: "size",
        containerName: "mini",
        borderRadius: "14px",
        border: "1px solid rgba(255, 255, 255, 0.14)",
        bgcolor: "rgba(26, 28, 30, 0.98)",
        boxShadow: "0 14px 44px rgba(0, 0, 0, 0.62)",
        color: "text.primary",
        cursor: "grab",
        touchAction: "none",
        userSelect: "none",
        "&[data-moving], &[data-moving] *": { cursor: "grabbing !important" },
        "& img": { WebkitUserDrag: "none" },
        "& .mini-leaving": { display: "none" },
        "&[data-leaving] .mini-leaving": { display: "flex" },
        "& .mini-picture": { display: "none" },
        [TALL]: { "& .mini-picture": { display: "block" }, "& .mini-art": { display: "none" } },
        // The ones that matter least go when it is narrow.
        "@container mini (max-width: 490px)": { "& .pc-volume-slider": { display: "none" } },
        "@container mini (max-width: 460px)": { "& .pc-mode": { display: "none" } },
        "@container mini (max-width: 390px)": { "& .pc-choice": { display: "none" } },
        "@container mini (max-width: 340px)": { "& .pc-end": { display: "none" } },
      }}
    >
      <Box
        className="mini-picture"
        component="button"
        type="button"
        data-grab=""
        tabIndex={-1}
        aria-hidden="true"
        onClick={onOpen}
        sx={{ ...plainButton, position: "relative", flex: "1 1 0", minHeight: 0, width: "100%", overflow: "hidden", bgcolor: "#000", cursor: "inherit" }}
      >
        {picture}
      </Box>
      <Box sx={{ flex: "0 0 auto", display: "flex", alignItems: "center", gap: 0.25, pl: 1.25, pr: 0.75, pt: 0.75 }}>
        <Box
          component="button"
          type="button"
          data-grab=""
          aria-label={openLabel}
          onClick={onOpen}
          sx={{
            ...plainButton,
            display: "flex",
            alignItems: "center",
            gap: 1.25,
            minWidth: 0,
            flex: "1 1 auto",
            minHeight: 44,
            borderRadius: 1,
            cursor: "inherit",
            "&:focus-visible": { outline: "2px solid", outlineColor: "primary.main", outlineOffset: -1 },
          }}
        >
          <Box className="mini-art" sx={{ flex: "0 0 auto", display: "flex" }}>
            {art}
          </Box>
          <Box sx={{ minWidth: 0 }}>
            <Typography noWrap sx={{ fontSize: "0.875rem", fontWeight: 600, lineHeight: 1.3 }}>
              {title}
            </Typography>
            {subtitle ? (
              <Typography noWrap component="div" sx={{ fontSize: "0.75rem", color: MUTED }}>
                {subtitle}
              </Typography>
            ) : null}
          </Box>
        </Box>
        {onPopOut ? (
          <PlayerButton label="Pop out, on top of everything" size={32} onClick={onPopOut}>
            <PictureInPictureAltRoundedIcon sx={{ transform: "scale(0.85)" }} />
          </PlayerButton>
        ) : null}
        <PlayerButton label={openLabel} size={32} onClick={onOpen}>
          <OpenInFullRoundedIcon sx={{ transform: "scale(0.8)" }} />
        </PlayerButton>
        {stop}
      </Box>
      <Box sx={{ flex: "0 0 auto", px: 1.5 }}>{timeline}</Box>
      <Box sx={{ flex: "0 0 auto", display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto minmax(0, 1fr)", alignItems: "center", px: 0.75, pb: 0.75 }}>
        <Box sx={{ display: "flex", minWidth: 0 }}>{left}</Box>
        {transport}
        <Box sx={{ display: "flex", justifyContent: "flex-end", minWidth: 0 }}>{right}</Box>
      </Box>
      <EdgeHandles edge={coarse ? 10 : 6} corner={coarse ? 24 : 14} onGrab={resize} />
      {/* Over everything while it is held outside the page. */}
      <Box
        className="mini-leaving"
        sx={{ position: "absolute", inset: 0, zIndex: 8, alignItems: "center", justifyContent: "center", gap: 1, bgcolor: "rgba(14, 15, 16, 0.86)", color: "primary.main", fontSize: "0.9375rem", fontWeight: 700 }}
      >
        <PictureInPictureAltRoundedIcon />
        Let go to pop it out
      </Box>
    </Box>,
    document.body
  );
}
