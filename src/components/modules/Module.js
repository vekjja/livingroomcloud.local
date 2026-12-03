import React, { useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import IButton from "../common/IButton";
import { Box, Card, CardContent, Typography } from "@mui/material";
import CloseIcon from "@mui/icons-material/Close";
import RestartAltIcon from "@mui/icons-material/RestartAlt";
import SettingsIcon from "@mui/icons-material/Settings";
import PhotoSizeSelectSmallIcon from "@mui/icons-material/PhotoSizeSelectSmall";
import { MODULE_GUTTER, MODULE_SIZES, chromeForModule, frameSxForModule, moduleScrollbarSx } from "./moduleConfig";
import SectionTitle from "../common/SectionTitle";
import { ModuleLayoutContext } from "./moduleLayoutContext";

const FOOTER_ICON_SX = {
  p: 0,
  width: 16,
  height: 16,
  cursor: "pointer",
  "& .MuiSvgIcon-root": { fontSize: 16 },
};

const WINDOW_ICON_SX = {
  ...FOOTER_ICON_SX,
  color: "primary.main",
  "& .MuiSvgIcon-root": { fontSize: 16, color: "primary.main" },
};

// The icons stay 16px. The area that takes the click is 24px so the corner
// controls are not a precision target. A side that touches another control
// is left alone so the two do not overlap.
function hitArea({ left = true, right = true } = {}) {
  return {
    "&::after": {
      content: '""',
      position: "absolute",
      top: -4,
      bottom: -4,
      left: left ? -4 : 0,
      right: right ? -4 : 0,
    },
  };
}

const MIN_MODULE_WIDTH = 120;
const MIN_MODULE_HEIGHT = 88;
const RESIZE_EDGE = 14;
const RESIZE_CORNER = 20;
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
  const [liveSize, setLiveSize] = useState(null);
  const [touched, setTouched] = useState(false);
  const [touchTick, setTouchTick] = useState(0);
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

  const handleDoubleClick = (event) => {
    if (!onToggleWide) return;
    const target = event.target;
    if (!(target instanceof Element)) return;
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
    if (moduleConfig?.maximized) return;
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
    if (drag.vertical && top < 0) {
      height = Math.max(MIN_MODULE_HEIGHT, height + top);
      top = 0;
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

  useEffect(() => {
    if (!touched) return undefined;
    const hide = setTimeout(() => setTouched(false), 6000);
    const close = (event) => {
      if (!cardRef.current?.contains(event.target)) setTouched(false);
    };
    document.addEventListener("pointerdown", close);
    return () => {
      clearTimeout(hide);
      document.removeEventListener("pointerdown", close);
    };
  }, [touched, touchTick]);

  const revealOnTouch = () => {
    if (window.matchMedia("(hover: hover) and (pointer: fine)").matches) return;
    setTouched(true);
    setTouchTick((tick) => tick + 1);
  };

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

  return (
    <Card
      ref={cardRef}
      className={["module-card", touched ? "module-touched" : "", liveSize ? "module-actions-live" : ""]
        .filter(Boolean)
        .join(" ")}
      onClick={revealOnTouch}
      onDoubleClick={handleDoubleClick}
      onPointerDownCapture={(event) => {
        if (!onResize || maximized || event.button !== 0) return;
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
        const edge = rect && onResize && !maximized ? resizeEdge(event.clientX, event.clientY, rect) : "";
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
        padding: "10px",
        margin: "10px",
        border: "1px solid",
        borderColor: "primary.main",
        borderRadius: "5px",
        backgroundColor: "secondary.light",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        position: "relative",
        cursor: "grab",
        maxWidth: "100%",
        boxSizing: "border-box",
        overflow: "hidden",
        ...moduleScrollbarSx,
        "--module-scale": String(grow),
        "&:active": {
          cursor: "grabbing",
        },
        ...frame,
        ...chrome,
        ...(errorOutline ? { borderColor: "error.main" } : null),
        ...sx,
        ...(maximized ? null : liveFrame),
        "@media (max-width: 599.95px)": {
          margin: "10px 0",
          padding: "10px",
          borderRadius: "12px",
          boxShadow: "0 10px 28px rgba(0, 0, 0, 0.28)",
          // A width set on a wider screen is kept up to the width of the phone.
          ...(Number(liveSize?.width) > 0 ||
          (moduleConfig?.size === "custom" && Number(moduleConfig?.width) > 0)
            ? { maxWidth: "100%", minWidth: 0 }
            : { width: "100%", maxWidth: "100%", minWidth: 0 }),
        },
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
          <SectionTitle icon={icon} title={title} sx={{ mb: 1 }} />
        ) : title ? (
          <Typography variant="body1" align="center" component="div">
            {title}
          </Typography>
        ) : null}
        {children}
      </CardContent>
      <div
        className="module-actions"
        style={{
          position: "absolute",
          left: 10,
          right: 10,
          top: 10,
          height: 16,
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          zIndex: 8,
          cursor: "pointer",
        }}
      >
          <div style={{ display: "flex", alignItems: "center" }}>
            {onDelete && (
              <IButton
                color="inherit"
                onClick={onDelete}
                label={closeLabel}
                Icon={CloseIcon}
                sx={{ ...WINDOW_ICON_SX, ...hitArea({ right: !onSettings }) }}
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
                sx={{ ...WINDOW_ICON_SX, ...hitArea({ left: !onDelete }) }}
              />
            )}
          </div>
          <div
            style={{
              display: "flex",
              alignItems: "center",
            }}
          >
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
                sx={{ ...FOOTER_ICON_SX, mr: 0.5, ...hitArea({ right: !onToggleWide }) }}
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
                Icon={PhotoSizeSelectSmallIcon}
                color="inherit"
                sx={{ ...WINDOW_ICON_SX, ...hitArea() }}
              />
            )}
          </div>
        </div>
      {bottomContent ? (
        <div className="module-footer" style={{ width: "100%", zIndex: 1 }}>
          {bottomContent}
        </div>
      ) : null}
      {onResize && !maximized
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
