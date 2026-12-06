import React, { useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import IButton from "../common/IButton";
import { Box, Card, CardContent, Typography } from "@mui/material";
import CloseRoundedIcon from "@mui/icons-material/CloseRounded";
import CropSquareRoundedIcon from "@mui/icons-material/CropSquareRounded";
import FilterNoneRoundedIcon from "@mui/icons-material/FilterNoneRounded";
import RemoveRoundedIcon from "@mui/icons-material/RemoveRounded";
import RestartAltIcon from "@mui/icons-material/RestartAlt";
import SettingsIcon from "@mui/icons-material/Settings";
import { MODULE_GUTTER, MODULE_SIZES, chromeForModule, frameSxForModule, moduleScrollbarSx } from "./moduleConfig";
import SectionTitle from "../common/SectionTitle";
import { titleBarSx } from "../common/InfoCard";
import { ModuleLayoutContext, WindowContext } from "./moduleLayoutContext";
import { ModuleActionsSlot } from "./moduleActionsContext";

// A window button: a 28px target around a small icon, like the buttons at
// the corner of a window on a computer.
const WINDOW_BUTTON_SX = {
  p: 0,
  width: 28,
  height: 28,
  borderRadius: "8px",
  color: "rgba(255, 255, 255, 0.72)",
  cursor: "pointer",
  "& .MuiSvgIcon-root": { fontSize: 16 },
  "&:hover": { backgroundColor: "rgba(255, 255, 255, 0.1)", color: "#fff" },
};

const CLOSE_BUTTON_SX = {
  ...WINDOW_BUTTON_SX,
  "&:hover": { backgroundColor: "error.main", color: "#fff" },
};

const MIN_MODULE_WIDTH = 280;
const MIN_MODULE_HEIGHT = 180;
// The strips along the edges that resize the window. They are thin, as a
// window's content now reaches its border.
const RESIZE_EDGE = 6;
const RESIZE_CORNER = 14;
const RESIZE_SKIP =
  "button, a, input, textarea, select, label, [role='button'], .MuiIconButton-root, .MuiSlider-root, .MuiSwitch-root, .MuiCheckbox-root";

function resizeEdge(clientX, clientY, rect) {
  const x = clientX - rect.left;
  const y = clientY - rect.top;
  if (x < 0 || y < 0 || x > rect.width || y > rect.height) return "";
  const left = x <= RESIZE_CORNER;
  const right = rect.width - x <= RESIZE_CORNER;
  const top = y <= RESIZE_CORNER;
  const bottom = rect.height - y <= RESIZE_CORNER;
  if (top && left) return "nw";
  if (top && right) return "ne";
  if (bottom && left) return "sw";
  if (bottom && right) return "se";
  if (y <= RESIZE_EDGE) return "n";
  if (rect.height - y <= RESIZE_EDGE) return "s";
  if (x <= RESIZE_EDGE) return "w";
  if (rect.width - x <= RESIZE_EDGE) return "e";
  return "";
}

function resizeCursor(edge) {
  if (edge === "n" || edge === "s") return "ns-resize";
  if (edge === "e" || edge === "w") return "ew-resize";
  if (edge === "nw" || edge === "se") return "nwse-resize";
  if (edge === "ne" || edge === "sw") return "nesw-resize";
  return "";
}
const SCALE_BASIS = 340;
const MIN_SCALE = 0.85;

export { ModuleLayoutContext };

function moduleScale(width, height, grow) {
  const parts = [Number(width), Number(height)].filter((n) => n > 0);
  if (!parts.length) return 1;
  const basis = Math.min(...parts) / SCALE_BASIS;
  const capped = grow ? Math.min(2.4, basis) : Math.min(1, basis);
  return Math.round(Math.max(MIN_SCALE, capped) * 100) / 100;
}

// A scrolling list keeps its own overflow. Extra rows should not shrink the
// text; the scrollbar takes them.
function fittedSize(content, availableH, availableW) {
  const scroll = content.hasAttribute("data-fit-scroll")
    ? content
    : content.querySelector("[data-fit-scroll]");
  let naturalH = content.offsetHeight;
  let naturalW = content.scrollWidth;
  if (!scroll) return { naturalH, naturalW };
  const visibleH = Math.min(scroll.clientHeight || availableH, availableH);
  const visibleW = Math.min(scroll.clientWidth || availableW, availableW);
  naturalH = Math.max(8, content.offsetHeight - Math.max(0, scroll.scrollHeight - visibleH));
  naturalW = Math.max(8, content.scrollWidth - Math.max(0, scroll.scrollWidth - visibleW));
  return { naturalH, naturalW };
}

// Scale the fitted body to the card. Transform leaves the layout box at its
// natural height, so the extra space is pulled back with a negative margin
// and the card does not scroll. A data-fit-scroll region is left to scroll.
function scaleFittedContent(node) {
  const content = node.firstElementChild;
  if (!content) return;
  if (content.style.zoom || content.style.width) {
    content.style.zoom = "";
    content.style.width = "";
  }
  const availableH = node.clientHeight;
  const availableW = node.clientWidth;
  const { naturalH, naturalW } = fittedSize(content, availableH, availableW);
  if (availableH < 8 || naturalH < 8 || availableW < 8) return;
  const ratioH = naturalH > availableH + 1 ? availableH / naturalH : 1;
  const ratioW = naturalW > availableW + 1 ? availableW / naturalW : 1;
  const ratio = Math.min(ratioH, ratioW);
  if (ratio >= 1) {
    if (content.style.transform) {
      content.style.transform = "";
      content.style.marginBottom = "";
    }
    return;
  }
  const scaled = Math.max(0.1, Math.round(ratio * 100) / 100);
  const margin = `${-Math.round(naturalH * (1 - scaled))}px`;
  const transform = `scale(${scaled})`;
  if (content.style.transform === transform && content.style.marginBottom === margin) return;
  content.style.transformOrigin = naturalW > availableW + 1 ? "top left" : "top center";
  content.style.transform = transform;
  content.style.marginBottom = margin;
}

function explicitSize(moduleConfig, liveSize) {
  if (liveSize?.width > 0 && liveSize?.height > 0) return liveSize;
  if (!moduleConfig) return null;
  if (moduleConfig.size === "custom" && Number(moduleConfig.width) > 0) {
    return {
      width: Number(moduleConfig.width),
      height: Number(moduleConfig.height) || Number(moduleConfig.width),
    };
  }
  if (moduleConfig.size && MODULE_SIZES[moduleConfig.size]) {
    return MODULE_SIZES[moduleConfig.size];
  }
  return null;
}

export default function Module({
  title,
  icon,
  children,
  onSettings,
  onDelete,
  onReconnect,
  settingsTooltip = "Settings",
  closeLabel = "Close",
  reconnectTooltip = "Reconnect",
  reconnectIcon = RestartAltIcon,
  reconnectColor = "secondary",
  sx = {},
  bottomContent, // Add new prop
  settingsDisabled = false, // Add new prop for disabling settings
  errorOutline = false, // Add new prop for error outline
  onResize,
  onToggleWide,
  moduleConfig,
  connectionStatus,
  online,
  active,
  playback,
}) {
  const cardRef = useRef(null);
  const resizeRef = useRef(null);
  const layout = useContext(ModuleLayoutContext);
  const desk = useContext(WindowContext);
  // On a phone the app fills the screen: no frame, no window buttons.
  const phone = desk.phone;
  const front = moduleConfig?.key != null && desk.frontKey === moduleConfig.key;
  const [liveSize, setLiveSize] = useState(null);
  // The element at the right end of the title row that holds the window
  // buttons. A card with no title row keeps them in its top right corner.
  const [actionsSlot, setActionsSlot] = useState(null);
  const wide = !!moduleConfig?.wide;
  const maximized = !!moduleConfig?.maximized;
  const frame = moduleConfig ? frameSxForModule(moduleConfig) : null;
  const [measuredWidth, setMeasuredWidth] = useState(0);
  const chosen = explicitSize(moduleConfig, liveSize);
  const sizeScale = chosen
    ? moduleScale(chosen.width, chosen.height, moduleConfig?.size === "custom" || !!liveSize)
    : measuredWidth > 0
      ? moduleScale(measuredWidth, 0, false)
      : 1;
  const [fitScale, setFitScale] = useState(null);
  const [contentFloor, setContentFloor] = useState(0);
  const contentFloorRef = useRef(0);
  const fitScaleRef = useRef(fitScale);
  const fitSettledRef = useRef(false);
  const fitBoxRef = useRef({ w: 0, h: 0 });
  fitScaleRef.current = fitScale;
  const scale = fitScale == null ? sizeScale : Math.min(sizeScale, fitScale);
  const chrome = chromeForModule({
    connectionStatus,
    online,
    active,
    playback,
  });

  // A double click on the title bar maximizes the window and puts it back.
  const handleDoubleClick = (event) => {
    if (!onToggleWide || phone) return;
    const target = event.target;
    if (!(target instanceof Element)) return;
    if (!target.closest(".window-titlebar")) return;
    if (
      target.closest(
        "[data-no-dnd], input, textarea, select, button, a, label, [role='button'], .MuiSlider-root, .MuiIconButton-root, .MuiSwitch-root, .MuiCheckbox-root"
      )
    ) {
      return;
    }
    event.preventDefault();
    onToggleWide();
  };

  const startResize = (event, edge) => {
    if (moduleConfig?.maximized || phone) return;
    event.stopPropagation();
    event.preventDefault();
    const rect = cardRef.current?.getBoundingClientRect();
    if (!rect) return;
    const slot = cardRef.current.parentElement;
    if (slot) slot.setAttribute("data-resizing", "true");
    const origin = layout.origin?.(moduleConfig?.key) || { x: 0, y: 0 };
    resizeRef.current = {
      x: event.clientX,
      y: event.clientY,
      width: rect.width,
      height: rect.height,
      left: origin.x,
      top: origin.y,
      edge,
      horizontal: !wide && edge !== "n" && edge !== "s",
      vertical: edge !== "e" && edge !== "w",
      moveLeft: edge === "w" || edge === "nw" || edge === "sw",
      moveTop: edge === "n" || edge === "nw" || edge === "ne",
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const moveResize = (event) => {
    const drag = resizeRef.current;
    if (!drag) return;
    let width = drag.width;
    let height = drag.height;
    if (drag.horizontal) {
      width = Math.max(
        MIN_MODULE_WIDTH,
        Math.round(drag.width + (drag.moveLeft ? drag.x - event.clientX : event.clientX - drag.x))
      );
    }
    if (drag.vertical) {
      height = Math.max(
        MIN_MODULE_HEIGHT,
        Math.round(drag.height + (drag.moveTop ? drag.y - event.clientY : event.clientY - drag.y))
      );
    }
    let left = drag.horizontal && drag.moveLeft ? drag.left + drag.width - width : drag.left;
    let top = drag.vertical && drag.moveTop ? drag.top + drag.height - height : drag.top;
    if (drag.horizontal && left < 0) {
      width = Math.max(MIN_MODULE_WIDTH, width + left);
      left = 0;
    }
    // The top edge stops where the window meets the toolbar.
    if (drag.vertical && top < -MODULE_GUTTER) {
      height = Math.max(MIN_MODULE_HEIGHT, height + top + MODULE_GUTTER);
      top = -MODULE_GUTTER;
    }
    const board = layout.boardWidth?.() || 0;
    if (drag.horizontal && board > 0) {
      const limit = Math.max(MIN_MODULE_WIDTH, board - MODULE_GUTTER * 2 - left);
      if (width > limit) {
        if (drag.moveLeft) left += width - limit;
        width = limit;
      }
    }
    const size = { edge: drag.edge };
    if (drag.horizontal) {
      size.width = width;
      if (drag.moveLeft) size.x = Math.round(left);
    }
    if (drag.vertical) {
      size.height = height;
      if (drag.moveTop) size.y = Math.round(top);
    }
    drag.size = size;
    setLiveSize(drag.size);
    if (moduleConfig?.key != null) layout.previewResize(moduleConfig.key, drag.size);
  };

  const endResize = (event) => {
    const drag = resizeRef.current;
    resizeRef.current = null;
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    const slot = cardRef.current?.parentElement;
    if (slot) slot.removeAttribute("data-resizing");
    if (moduleConfig?.key != null) layout.previewResize(moduleConfig.key, null);
    if (drag?.size && onResize) onResize(drag.size);
  };

  useLayoutEffect(() => {
    fitSettledRef.current = false;
    setFitScale(null);
  }, [sizeScale]);

  const hasExplicitSize = Boolean(chosen);
  useLayoutEffect(() => {
    const card = cardRef.current;
    if (!card || hasExplicitSize) return undefined;
    const measure = () => {
      const width = card.getBoundingClientRect().width;
      setMeasuredWidth((prev) => (Math.abs(prev - width) < 2 ? prev : width));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(card);
    return () => ro.disconnect();
  }, [hasExplicitSize]);

  // Memory and network grow to their content. Storage's floor is one volume
  // so the card can scroll between system storage and the media library.
  useLayoutEffect(() => {
    const card = cardRef.current;
    if (!card) return undefined;
    const measure = () => {
      const hug = card.querySelector("[data-hug]");
      const block = card.querySelector("[data-min-block]");
      let floor = 0;
      if (hug?.firstElementChild && hug.clientHeight >= 8) {
        floor = Math.ceil(
          card.offsetHeight -
            hug.clientHeight +
            hug.firstElementChild.offsetHeight
        );
      } else if (block?.parentElement && block.parentElement.clientHeight >= 8) {
        const scroll = block.parentElement;
        floor = Math.ceil(
          card.offsetHeight - scroll.clientHeight + block.offsetHeight
        );
      } else {
        return;
      }
      floor = Math.max(MIN_MODULE_HEIGHT, floor);
      contentFloorRef.current = floor;
      setContentFloor((prev) => (Math.abs(prev - floor) < 2 ? prev : floor));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(card);
    return () => ro.disconnect();
  }, [scale, moduleConfig?.height, moduleConfig?.info]);

  // Shrink a fitted body until it sits inside the card. Lists opt out and scroll.
  // Applying zoom changes the same measurement, so this settles once per card
  // size. A later pass that only exists because zoom changed must not set
  // state again, or React hits its nested update limit.
  useLayoutEffect(() => {
    const card = cardRef.current;
    if (!card) return undefined;
    const fit = (allowGrow) => {
      const node = card.querySelector("[data-module-fit]");
      if (node?.hasAttribute("data-scale-content")) {
        scaleFittedContent(node);
        return;
      }
      if (fitSettledRef.current) return;
      if (!node) return;
      const content = node.firstElementChild;
      const available = node.clientHeight;
      const needed = content ? content.offsetHeight : node.scrollHeight;
      if (available < 8 || needed < 8) return;
      fitBoxRef.current = { w: card.clientWidth, h: card.clientHeight };
      const requested = Number(node.getAttribute("data-fit-min"));
      const floor = requested > 0 && requested < 1 ? requested : MIN_SCALE;
      const current =
        fitScaleRef.current == null
          ? sizeScale
          : Math.min(fitScaleRef.current, sizeScale);
      const overflowing = needed > available + 1;
      const roomy = allowGrow && needed < available - 24 && current < sizeScale - 0.02;
      fitSettledRef.current = true;
      if (!overflowing && !roomy) return;
      const raw = Math.round(current * (available / needed) * 100) / 100;
      const next = overflowing
        ? Math.max(floor, Math.min(current, raw))
        : Math.min(sizeScale, Math.max(current, raw));
      if (Math.abs(next - current) < 0.02) return;
      fitScaleRef.current = next;
      setFitScale(next);
    };
    fit(false);
    const ro = new ResizeObserver(() => {
      const scaling = card.querySelector("[data-scale-content]");
      if (scaling) {
        scaleFittedContent(scaling);
        return;
      }
      const width = card.clientWidth;
      const height = card.clientHeight;
      const box = fitBoxRef.current;
      if (Math.abs(width - box.w) <= 2 && Math.abs(height - box.h) <= 2) return;
      box.w = width;
      box.h = height;
      fitSettledRef.current = false;
      fit(true);
    });
    ro.observe(card);
    const scaling = card.querySelector("[data-scale-content]");
    const mo = scaling
      ? new MutationObserver(() => scaleFittedContent(scaling))
      : null;
    if (scaling && mo) {
      mo.observe(scaling, { childList: true, subtree: true, characterData: true });
    }
    return () => {
      ro.disconnect();
      mo?.disconnect();
    };
  }, [sizeScale, fitScale]);

  useEffect(() => {
    if (!liveSize) return;
    const width = Number(moduleConfig?.width);
    const height = Number(moduleConfig?.height);
    const widthOk = !(Number(liveSize.width) > 0) || width === liveSize.width;
    const heightOk = !(Number(liveSize.height) > 0) || height === liveSize.height;
    if (moduleConfig?.size === "custom" && widthOk && heightOk) {
      setLiveSize(null);
    }
  }, [liveSize, moduleConfig]);

  const userSized =
    liveSize != null ||
    (moduleConfig?.size === "custom" && Number(moduleConfig?.height) > 0);
  const configuredHeight =
    liveSize?.height ||
    (Number(moduleConfig?.height) > 0 ? Number(moduleConfig.height) : 0);
  const flooredHeight =
    !userSized && contentFloor > 0 ? Math.max(configuredHeight, contentFloor) : 0;
  const grow = scale > 1 ? scale : 1;
  const liveFrame = liveSize
    ? {
        ...(Number(liveSize.height) > 0
          ? {
              height: liveSize.height,
              minHeight: liveSize.height,
              maxHeight: liveSize.height,
            }
          : null),
        ...(wide || !(Number(liveSize.width) > 0)
          ? null
          : {
              width: liveSize.width,
              minWidth: liveSize.width,
              maxWidth: liveSize.width,
            }),
      }
    : null;

  // Reconnect and settings first, then the three window buttons: minimize,
  // maximize, and close at the far right. A phone has none of them: there
  // the tabs along the bottom switch between apps.
  const windowActions = phone ? null : (
    <div className="module-actions" data-no-dnd="true" style={{ display: "flex", alignItems: "center", gap: 2 }}>
      {onReconnect && (
        <IButton
          onClick={(e) => {
            e.stopPropagation();
            onReconnect();
          }}
          tooltip={reconnectTooltip}
          Icon={reconnectIcon}
          color={reconnectColor}
          tooltipPlacement="bottom"
          sx={WINDOW_BUTTON_SX}
        />
      )}
      {onSettings && (
        <IButton
          color="inherit"
          onClick={onSettings}
          tooltip={settingsTooltip}
          tooltipPlacement="bottom"
          Icon={SettingsIcon}
          disabled={settingsDisabled}
          sx={WINDOW_BUTTON_SX}
        />
      )}
      {moduleConfig?.key != null && (
        <IButton
          onClick={(event) => {
            event.stopPropagation();
            desk.minimize(moduleConfig.key);
          }}
          tooltip="Minimize"
          tooltipPlacement="bottom"
          Icon={RemoveRoundedIcon}
          color="inherit"
          sx={WINDOW_BUTTON_SX}
        />
      )}
      {onToggleWide && (
        <IButton
          onClick={(event) => {
            event.stopPropagation();
            onToggleWide();
          }}
          tooltip={maximized ? "Restore" : "Maximize"}
          tooltipPlacement="bottom"
          Icon={maximized ? FilterNoneRoundedIcon : CropSquareRoundedIcon}
          color="inherit"
          sx={{ ...WINDOW_BUTTON_SX, "& .MuiSvgIcon-root": { fontSize: maximized ? 13 : 15 } }}
        />
      )}
      {onDelete && (
        <IButton
          color="inherit"
          onClick={onDelete}
          tooltip={closeLabel}
          tooltipPlacement="bottom"
          Icon={CloseRoundedIcon}
          sx={CLOSE_BUTTON_SX}
        />
      )}
    </div>
  );

  return (
    <Card
      ref={cardRef}
      className="module-card"
      data-front={front ? "true" : undefined}
      onDoubleClick={handleDoubleClick}
      onPointerDownCapture={(event) => {
        if (!onResize || maximized || phone || event.button !== 0) return;
        const target = event.target;
        if (!(target instanceof Element) || target.closest(RESIZE_SKIP)) return;
        const rect = cardRef.current?.getBoundingClientRect();
        const edge = rect && resizeEdge(event.clientX, event.clientY, rect);
        if (!edge) return;
        startResize(event, edge);
      }}
      onPointerMove={(event) => {
        if (resizeRef.current) {
          moveResize(event);
          return;
        }
        const rect = cardRef.current?.getBoundingClientRect();
        const edge = rect && onResize && !maximized && !phone ? resizeEdge(event.clientX, event.clientY, rect) : "";
        event.currentTarget.style.cursor = resizeCursor(edge);
      }}
      onPointerLeave={(event) => {
        if (!resizeRef.current) event.currentTarget.style.cursor = "";
      }}
      onPointerUp={(event) => {
        if (resizeRef.current) endResize(event);
      }}
      onPointerCancel={(event) => {
        if (resizeRef.current) endResize(event);
      }}
      sx={{
        padding: 0,
        margin: "10px",
        border: "1px solid",
        // The window in front wears the accent color. What is playing,
        // downloading, or converting keeps its own, set by chrome below.
        borderColor: front ? "primary.main" : "rgba(255, 255, 255, 0.14)",
        borderRadius: "12px",
        backgroundColor: "background.paper",
        backgroundImage: "linear-gradient(rgba(255, 255, 255, 0.05), rgba(255, 255, 255, 0.05))",
        boxShadow: front ? "0 18px 50px rgba(0, 0, 0, 0.6)" : "0 8px 24px rgba(0, 0, 0, 0.4)",
        transition: "box-shadow 160ms ease, border-color 160ms ease",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        position: "relative",
        maxWidth: "100%",
        boxSizing: "border-box",
        overflow: "hidden",
        ...moduleScrollbarSx,
        "--module-scale": String(grow),
        // The title bar is what moves the window.
        "& .window-titlebar": { cursor: maximized || phone ? "default" : "grab" },
        "& .window-titlebar:active": { cursor: maximized || phone ? "default" : "grabbing" },
        ...frame,
        ...chrome,
        ...(errorOutline ? { borderColor: "error.main" } : null),
        ...sx,
        ...(maximized ? null : liveFrame),
        ...(flooredHeight > 0 && !maximized
          ? {
              minHeight: contentFloor,
              height: flooredHeight,
              maxHeight: flooredHeight,
            }
          : null),
        ...(maximized
          ? {
              width: "100%",
              maxWidth: "100%",
              minWidth: 0,
              height: "100%",
              minHeight: 0,
              maxHeight: "100%",
              margin: 0,
              borderRadius: 0,
              borderWidth: phone ? 0 : "1px 0 0",
              boxShadow: "none",
            }
          : {
              minHeight: 0,
              maxHeight: "calc(100dvh - var(--app-chrome-bottom, 116px) - 20px)",
            }),
      }}
    >
      <CardContent
        sx={{
          width: "100%",
          maxWidth: "100%",
          flex: "1 1 auto",
          padding: 0,
          "&:last-child": { paddingBottom: 0 },
          display: "flex",
          flexDirection: "column",
          alignItems: "stretch",
          justifyContent: "flex-start",
          minHeight: 0,
          overflow: "hidden",
          boxSizing: "border-box",
          position: "relative",
          filter: online === false ? "blur(1.5px)" : "none",
          opacity: online === false ? 0.7 : 1,
          pointerEvents: online === false ? "none" : "auto",
          transition: "filter 180ms ease, opacity 180ms ease",
          "& > .MuiCard-root": {
            flex: "1 1 auto",
            minHeight: 0,
            width: "100%",
          },
        }}
      >
        {icon ? (
          <Box className="window-titlebar" sx={titleBarSx}>
            <SectionTitle icon={icon} title={title} actionsSlot={setActionsSlot} />
          </Box>
        ) : title ? (
          <Typography variant="body1" align="center" component="div">
            {title}
          </Typography>
        ) : null}
        <ModuleActionsSlot.Provider value={icon ? null : setActionsSlot}>{children}</ModuleActionsSlot.Provider>
      </CardContent>
      {!windowActions ? null : actionsSlot ? createPortal(windowActions, actionsSlot) : (
        <div style={{ position: "absolute", right: 6, top: 6, height: 28, display: "flex", alignItems: "center", zIndex: 8 }}>
          {windowActions}
        </div>
      )}
      {bottomContent ? (
        <div className="module-footer" style={{ width: "100%", zIndex: 1 }}>
          {bottomContent}
        </div>
      ) : null}
      {onResize && !maximized && !phone
        ? [
            ["n", { top: 0, left: RESIZE_CORNER, right: RESIZE_CORNER, height: RESIZE_EDGE }, "ns-resize"],
            ["s", { bottom: 0, left: RESIZE_CORNER, right: RESIZE_CORNER, height: RESIZE_EDGE }, "ns-resize"],
            ["w", { left: 0, top: RESIZE_CORNER, bottom: RESIZE_CORNER, width: RESIZE_EDGE }, "ew-resize"],
            ["e", { right: 0, top: RESIZE_CORNER, bottom: RESIZE_CORNER, width: RESIZE_EDGE }, "ew-resize"],
            ["nw", { top: 0, left: 0, width: RESIZE_CORNER, height: RESIZE_CORNER }, "nwse-resize"],
            ["ne", { top: 0, right: 0, width: RESIZE_CORNER, height: RESIZE_CORNER }, "nesw-resize"],
            ["sw", { bottom: 0, left: 0, width: RESIZE_CORNER, height: RESIZE_CORNER }, "nesw-resize"],
            ["se", { bottom: 0, right: 0, width: RESIZE_CORNER, height: RESIZE_CORNER }, "nwse-resize"],
          ].map(([edge, place, cursor]) => (
            <Box
              key={edge}
              data-no-dnd="true"
              onPointerDown={(event) => startResize(event, edge)}
              onPointerMove={moveResize}
              onPointerUp={endResize}
              onPointerCancel={endResize}
              sx={{
                position: "absolute",
                zIndex: edge.length === 1 ? 6 : 7,
                touchAction: "none",
                cursor,
                ...place,
              }}
            />
          ))
        : null}
    </Card>
  );
}
