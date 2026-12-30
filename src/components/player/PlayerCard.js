// The player: what plays and every control it has, in a card. On a computer
// the card floats over the windows. It is dragged by anything that is not a
// button and resized by its edges and corners. With room it has the picture:
// the video itself, the cover of the album, or the poster of what is on the
// TV. Without, the same is small beside the name. On a phone the card is the
// Player tab's page. A button there is no room for is still in the card's
// menu, and a panel beside the card, or over its picture on a phone, has the
// lyrics, the queue, or what to watch next.
//
// The music's card and the video's are laid out alike, and so is each while
// the TV plays: the sound and the button for the TV are on the right, and
// what there is to choose is on the left.
//
// Dragged out of the page it goes into the browser's picture-in-picture,
// which stays on top of the other programs too.

import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Box, ListItemIcon, ListItemText, Menu, MenuItem, Typography, useMediaQuery } from "@mui/material";
import { useTheme } from "@mui/material/styles";
import CloseRoundedIcon from "@mui/icons-material/CloseRounded";
import MoreHorizRoundedIcon from "@mui/icons-material/MoreHorizRounded";
import PictureInPictureAltRoundedIcon from "@mui/icons-material/PictureInPictureAltRounded";
import { MUTED } from "../../theme/colors";
import { notify } from "../../utils/notify";
import { useEvent } from "../../utils/useEvent";
import { EdgeHandles, MOVE_THRESHOLD, followPointer, swallowClick } from "../common/pointer";
import ShareButton from "../share/ShareButton";
import { PlayerButton } from "./PlayerControls";
import { belowFor, boxOf, grown, keepInView, placeOf, pulled, readPlace, savePlace } from "./floatingPlace";
import { canPopOut, openCard } from "./pictureCard";

// A press on one of these is for it. Anywhere else grabs the card.
const CONTROLS = "button:not([data-grab]), a, input, [role='slider'], .MuiSlider-root, [data-edge]";

const viewNow = () => ({ w: window.innerWidth, h: window.innerHeight });

const outside = ({ clientX, clientY }) => clientX < 0 || clientY < 0 || clientX > window.innerWidth || clientY > window.innerHeight;

// A card this tall has room for a picture over the controls.
const TALL = 202;

// What an empty card needs to say that nothing is on.
const EMPTY_HEIGHT = 300;

// The panel beside the card, and the room between them.
const PANEL_WIDTH = 340;
const PANEL_GAP = 10;
const PANEL_LEAST = 380;

const plainButton = { p: 0, border: 0, background: "none", color: "inherit", font: "inherit", textAlign: "left" };

// The card's look, on a computer and on a phone.
const cardSx = {
  boxSizing: "border-box",
  overflow: "hidden",
  display: "flex",
  flexDirection: "column",
  justifyContent: "flex-end",
  containerType: "size",
  containerName: "mini",
  color: "text.primary",
  userSelect: "none",
  "& img": { WebkitUserDrag: "none" },
  "& .mini-picture": { display: "none" },
  "&[data-tall]": { "& .mini-picture": { display: "block" }, "& .mini-art": { display: "none" } },
  // Full screen shows the picture, however small the card is.
  "&[data-filling] .mini-picture": { display: "block" },
  // The ones that matter least go when it is narrow. The menu has them all.
  // The sound and the button for the TV always stay.
  "@container mini (max-width: 460px)": { "& .pc-mode, & .pc-speed": { display: "none" } },
  "@container mini (max-width: 400px)": { "& .pc-choice": { display: "none" } },
  "@container mini (max-width: 360px)": { "& .pc-end": { display: "none" } },
};

const panelSx = {
  boxSizing: "border-box",
  overflow: "hidden",
  display: "flex",
  flexDirection: "column",
  borderRadius: "14px",
  border: "1px solid rgba(255, 255, 255, 0.14)",
  bgcolor: "rgba(26, 28, 30, 0.98)",
  boxShadow: "0 14px 44px rgba(0, 0, 0, 0.62)",
  color: "text.primary",
};

// usePlace is where the card is and how big, and the calls that keep it.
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
  const save = (next) => {
    setPlace(next);
    savePlace(next);
  };
  const keep = (box, resized) =>
    save({ ...place, at: placeOf(box, viewNow()), sizes: resized ? { ...place.sizes, [kind]: { w: box.w, h: box.h } } : place.sizes });
  const box = draft || boxOf(place, kind, view);
  return { view, box, setDraft, keep };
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
 * PlayerCard is the player, on the page or out of it.
 * @param {Object} props
 * @param {"music"|"video"|"tv"} props.kind - Each has a size of its own.
 * @param {string} props.label
 * @param {boolean} [props.page] - On a phone, the page of the Player tab.
 * @param {boolean} [props.hidden] - Put away. What is in it stays, so that a video plays on.
 * @param {React.ReactNode} props.picture - Fills what is over the controls, when there is room.
 * @param {React.ReactNode} props.art - The same small, beside the name, when there is not.
 * @param {(tall: boolean) => void} [props.onShape] - Told which of the two shows: the picture, or the small one.
 * @param {string} [props.artLabel] - What pressing the small one does, when that is not what the name does.
 * @param {(() => void)|"grow"} [props.onArt] - Does it. "grow" makes the card big enough for the picture.
 * @param {string} props.title
 * @param {React.ReactNode} [props.subtitle]
 * @param {string} [props.titleLabel] - What pressing the name does.
 * @param {() => void} [props.onTitle] - Opens what plays in the library.
 * @param {React.ReactNode} [props.stop] - The button that ends it.
 * @param {React.ReactNode} props.timeline
 * @param {React.ReactNode} props.transport
 * @param {React.ReactNode} [props.left] - Buttons on the left of the transport,
 * @param {React.ReactNode} [props.right] - and on the right of it.
 * @param {() => void} [props.onShare] - Shares what plays, for whoever may. Its button is beside the menu.
 * @param {Object[]} [props.actions] - All it can do, for the menu: { label, icon, onClick, active, disabled }.
 *   onClick is given the menu's button, for a choice that opens from there.
 * @param {Object|Object[]} [props.panel] - What opens beside it: { label, icon, render }, or several of
 *   those, one of which is open at a time.
 *   render is given { close }.
 * @param {Object} [props.card] - What the browser's window says while it is out: { title, subtitle, art, progress }.
 *   progress answers with how far it is, from 0 to 1.
 * @param {() => Promise} [props.onPopOut] - In place of that window: puts the
 *   video itself into picture-in-picture.
 * @param {(out: boolean) => void} [props.onOut] - The card is out, or back.
 * @param {boolean} [props.empty] - Nothing is on: the picture, which says so, is all there is.
 * @param {() => void} [props.onClose] - Closes an empty card, on a computer.
 * @param {boolean} [props.filling] - The picture fills the screen.
 * @param {{current: Element}} [props.cardRef] - The card, for the keys.
 */
export default function PlayerCard({ card, onPopOut, onOut, hidden, ...rest }) {
  const [out, setOut] = useState(null);
  // Whether there still is a card, for a window that takes a moment to open.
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
  // A video goes out itself, and anything else as a card with its picture.
  const props = { ...rest, hidden, onPopOut: canPopOut && (onPopOut || card) ? popOut : undefined };
  return rest.page ? <PageCard {...props} /> : <FloatingCard {...props} />;
}

/** PanelHead is the top of the panel beside the card: its name and the button that closes it. */
export function PanelHead({ title, onClose, children }) {
  return (
    <Box sx={{ flex: "0 0 auto", display: "flex", alignItems: "center", gap: 0.25, pl: 2, pr: 1, py: 1 }}>
      <Typography sx={{ flex: "1 1 auto", fontSize: "1rem", fontWeight: 700 }}>{title}</Typography>
      {children}
      <PlayerButton label={`Hide ${title.toLowerCase()}`} onClick={onClose}>
        <CloseRoundedIcon />
      </PlayerButton>
    </Box>
  );
}

// MoreMenu is everything the card can do, also what there is no room for.
function MoreMenu({ actions }) {
  const [anchor, setAnchor] = useState(null);
  const buttonRef = useRef(null);
  const shown = (actions || []).filter(Boolean);
  if (!shown.length) return null;
  return (
    <>
      <Box ref={buttonRef} sx={{ display: "inline-flex" }}>
        <PlayerButton label="More" size={32} active={Boolean(anchor)} aria-haspopup="menu" onClick={(event) => setAnchor(event.currentTarget)}>
          <MoreHorizRoundedIcon />
        </PlayerButton>
      </Box>
      <Menu
        anchorEl={anchor}
        open={Boolean(anchor)}
        onClose={() => setAnchor(null)}
        anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
        transformOrigin={{ vertical: "top", horizontal: "right" }}
        slotProps={{ paper: { sx: { minWidth: 220, borderRadius: "12px" } } }}
      >
        {shown.map(({ label, icon: Icon, onClick, active, disabled }) => (
          <MenuItem
            key={label}
            disabled={disabled}
            selected={Boolean(active)}
            onClick={() => {
              setAnchor(null);
              onClick({ currentTarget: buttonRef.current });
            }}
          >
            <ListItemIcon sx={{ color: active ? "primary.main" : "inherit" }}>{Icon ? <Icon fontSize="small" /> : null}</ListItemIcon>
            <ListItemText primary={label} />
          </MenuItem>
        ))}
      </Menu>
    </>
  );
}

// What the card holds, on a computer and on a phone alike: the picture, the
// name with the buttons that are about the card, the time line, and the row
// of controls.
function CardBody({ picture, over, empty, onClose, art, artLabel, onArt, title, subtitle, titleLabel, onTitle, stop, timeline, transport, left, right, actions, panels, open, onPanel, onShare, onPopOut }) {
  // With nothing on there is nothing to control: the picture says so, and
  // leads to the library.
  if (empty) {
    return (
      <Box className="mini-picture" style={{ display: "block" }} sx={{ position: "relative", flex: "1 1 0", minHeight: 0, width: "100%", overflow: "hidden" }}>
        {picture}
        {onClose ? (
          <Box sx={{ position: "absolute", top: 6, right: 6 }}>
            <PlayerButton label="Close" size={32} onClick={onClose}>
              <CloseRoundedIcon />
            </PlayerButton>
          </Box>
        ) : null}
      </Box>
    );
  }
  return (
    <>
      <Box className="mini-picture" sx={{ position: "relative", flex: "1 1 0", minHeight: 0, width: "100%", overflow: "hidden", bgcolor: "#000" }}>
        {picture}
        {over}
      </Box>
      <Box sx={{ flex: "0 0 auto", display: "flex", alignItems: "center", gap: 0.25, pl: 1.25, pr: 0.75, pt: 0.75 }}>
        {/* The small picture does what the name does, unless it has something of its own to do. */}
        {onArt ? (
          <Box
            component="button"
            type="button"
            className="mini-art"
            data-grab=""
            aria-label={artLabel}
            onClick={onArt}
            sx={{ ...plainButton, flex: "0 0 auto", display: "flex", mr: 1.25, borderRadius: "6px", cursor: "pointer", "&:focus-visible": { outline: "2px solid", outlineColor: "primary.main", outlineOffset: 1 } }}
          >
            {art}
          </Box>
        ) : null}
        <Box
          component={onTitle ? "button" : "div"}
          type={onTitle ? "button" : undefined}
          data-grab=""
          aria-label={onTitle ? titleLabel : undefined}
          onClick={onTitle}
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
            ...(onTitle ? { "&:hover .mini-title": { textDecoration: "underline" } } : null),
          }}
        >
          {onArt ? null : (
            <Box className="mini-art" sx={{ flex: "0 0 auto", display: "flex" }}>
              {art}
            </Box>
          )}
          <Box sx={{ minWidth: 0 }}>
            <Typography className="mini-title" noWrap sx={{ fontSize: "0.875rem", fontWeight: 600, lineHeight: 1.3 }}>
              {title}
            </Typography>
            {subtitle ? (
              <Typography noWrap component="div" sx={{ fontSize: "0.75rem", color: MUTED }}>
                {subtitle}
              </Typography>
            ) : null}
          </Box>
        </Box>
        {panels.map(({ label, icon: PanelIcon }) => (
          <PlayerButton key={label} label={open?.label === label ? `Hide ${label.toLowerCase()}` : label} size={32} active={open?.label === label} aria-pressed={open?.label === label} onClick={() => onPanel(label)}>
            <PanelIcon />
          </PlayerButton>
        ))}
        {onShare ? <ShareButton size={32} onClick={onShare} /> : null}
        <MoreMenu actions={actions} />
        {onPopOut ? (
          <PlayerButton label="Pop out, on top of everything" size={32} onClick={onPopOut}>
            <PictureInPictureAltRoundedIcon sx={{ transform: "scale(0.85)" }} />
          </PlayerButton>
        ) : null}
        {stop}
      </Box>
      <Box sx={{ flex: "0 0 auto", px: 1.5 }}>{timeline}</Box>
      {/* The buttons in the middle are in the middle, unless a side needs more room. */}
      <Box sx={{ flex: "0 0 auto", display: "grid", gridTemplateColumns: "1fr auto 1fr", alignItems: "center", px: 0.75, pb: 0.75 }}>
        <Box sx={{ display: "flex", alignItems: "center" }}>{left}</Box>
        {transport}
        <Box sx={{ display: "flex", alignItems: "center", justifyContent: "flex-end" }}>{right}</Box>
      </Box>
    </>
  );
}

// panelBox is where the panel goes beside a card: on the side with room,
// as tall as the card or a little taller, and over the card when neither side
// has room.
function panelBox(box, view) {
  const w = Math.min(PANEL_WIDTH, view.w - 16);
  const h = Math.min(Math.max(box.h, PANEL_LEAST), view.h - 16);
  const y = Math.max(8, Math.min(box.y + box.h - h, view.h - h - 8));
  if (box.x + box.w + PANEL_GAP + w <= view.w - 8) return { x: box.x + box.w + PANEL_GAP, y, w, h };
  if (box.x - PANEL_GAP - w >= 8) return { x: box.x - PANEL_GAP - w, y, w, h };
  return { x: Math.max(8, box.x + box.w - w), y: Math.max(8, box.y - h - PANEL_GAP), w, h };
}

// usePanels is the panels a card has, the one of them that is open, as it
// was for this kind in this page, and the call that opens one by its name,
// or closes it when it is the one that is open.
const openPanels = {};
function usePanels(kind, panel) {
  const panels = [].concat(panel || []).filter(Boolean);
  const [name, setName] = useState(openPanels[kind] || "");
  const pick = (label) => {
    openPanels[kind] = label === name ? "" : label;
    setName(openPanels[kind]);
  };
  const open = panels.find(({ label }) => label === name) || null;
  return { panels, open, pick, close: () => pick(name) };
}

/** FloatingCard is the card on a computer, over the windows. */
function FloatingCard({ kind, label, hidden, filling, cardRef, panel, onPopOut, onShape, onArt, ...body }) {
  const place = usePlace(kind);
  const { view, setDraft, keep } = place;
  // An empty card has what it says to fit, however small it was left.
  const box = body.empty ? keepInView({ ...place.box, y: place.box.y - Math.max(0, EMPTY_HEIGHT - place.box.h), h: Math.max(place.box.h, EMPTY_HEIGHT) }, view) : place.box;
  const tall = box.h >= TALL;
  useEffect(() => {
    onShape?.(tall);
  }, [onShape, tall]);
  const ownRef = useRef(null);
  const nodeRef = cardRef || ownRef;
  const panelRef = useRef(null);
  const { panels, open, pick, close } = usePanels(kind, panel);
  // A finger needs more to hold on to than a mouse.
  const coarse = useMediaQuery("(pointer: coarse)");
  const below = hidden ? 0 : belowFor(box, view);
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty("--notes-below", `${below}px`);
    return () => root.style.removeProperty("--notes-below");
  }, [below]);

  // While it moves only its transform changes, so nothing is drawn again until
  // it is let go. The panel goes along.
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
        const shift = `translate3d(${spot.x - box.x}px, ${spot.y - box.y}px, 0)`;
        node.style.transform = shift;
        if (panelRef.current) panelRef.current.style.transform = shift;
      },
      (end) => {
        if (!spot) return;
        delete node.dataset.moving;
        delete node.dataset.leaving;
        node.style.transform = "";
        if (panelRef.current) panelRef.current.style.transform = "";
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

  const room = panelBox(box, view);
  return createPortal(
    <>
      <Box
        component="section"
        aria-label={label}
        ref={nodeRef}
        tabIndex={-1}
        onPointerDown={grab}
        data-filling={filling ? "" : undefined}
        data-tall={tall ? "" : undefined}
        style={{ left: box.x, top: box.y, width: box.w, height: box.h, display: hidden ? "none" : undefined }}
        sx={{
          ...cardSx,
          position: "fixed",
          // Above the windows, and below a dialog or a menu (1300).
          zIndex: 1250,
          borderRadius: "14px",
          border: "1px solid rgba(255, 255, 255, 0.14)",
          bgcolor: "rgba(26, 28, 30, 0.98)",
          boxShadow: "0 14px 44px rgba(0, 0, 0, 0.62)",
          cursor: "grab",
          touchAction: "none",
          outline: "none",
          "&[data-moving], &[data-moving] *": { cursor: "grabbing !important" },
          "& .mini-leaving": { display: "none" },
          "&[data-leaving] .mini-leaving": { display: "flex" },
        }}
      >
        <CardBody {...body} onArt={onArt === "grow" ? () => keep(grown(box, kind, viewNow()), true) : onArt} panels={panels} open={open} onPanel={pick} onPopOut={onPopOut} />
        <EdgeHandles edge={coarse ? 10 : 6} corner={coarse ? 24 : 14} onGrab={resize} />
        {/* Over everything while it is held outside the page. */}
        <Box
          className="mini-leaving"
          sx={{ position: "absolute", inset: 0, zIndex: 8, alignItems: "center", justifyContent: "center", gap: 1, bgcolor: "rgba(14, 15, 16, 0.86)", color: "primary.main", fontSize: "0.9375rem", fontWeight: 700 }}
        >
          <PictureInPictureAltRoundedIcon />
          Let go to pop it out
        </Box>
      </Box>
      {open && !hidden ? (
        <Box
          component="aside"
          aria-label={open.label}
          ref={panelRef}
          style={{ left: room.x, top: room.y, width: room.w, height: room.h }}
          sx={{ ...panelSx, position: "fixed", zIndex: 1250 }}
        >
          {open.render({ close })}
        </Box>
      ) : null}
    </>,
    document.body
  );
}

/**
 * PageCard is the card on a phone: the page of the Player tab, with the
 * picture over the controls. The panel opens over the picture.
 */
function PageCard({ kind, label, hidden, filling, cardRef, panel, onPopOut, onShape, onArt, ...body }) {
  const { panels, open, pick, close } = usePanels(kind, panel);
  // A page always has the picture.
  useEffect(() => {
    onShape?.(true);
  }, [onShape]);
  return (
    <Box
      component="section"
      aria-label={label}
      ref={cardRef}
      tabIndex={-1}
      data-filling={filling ? "" : undefined}
      data-tall=""
      style={{ display: hidden ? "none" : undefined }}
      sx={{ ...cardSx, flex: "1 1 auto", minHeight: 0, outline: "none" }}
    >
      <CardBody
        {...body}
        onClose={undefined}
        panels={panels}
        open={open}
        onPanel={pick}
        onPopOut={onPopOut}
        over={
          open ? (
            <Box component="aside" aria-label={open.label} sx={{ position: "absolute", inset: 0, zIndex: 3, display: "flex", flexDirection: "column", bgcolor: "background.paper" }}>
              {open.render({ close })}
            </Box>
          ) : null
        }
      />
    </Box>
  );
}
