import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from "react";
import { Box, Drawer, Paper, Stack, Typography } from "@mui/material";
import { alpha } from "@mui/material/styles";
import { DndContext, DragOverlay, PointerSensor, pointerWithin, rectIntersection, useSensor, useSensors } from "@dnd-kit/core";
import { SortableContext, arrayMove, horizontalListSortingStrategy, rectSortingStrategy, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { APPS, isApp } from "../apps";
import { requestModuleToggle, useWindows } from "../modules/moduleFocus";
import ToolbarButton from "./ToolbarButton";
import Logo from "../common/Logo";
import { usePhone } from "../../utils/phone";
import { barSx, playerSlot } from "../player/playerSlot";
import { mediaActivity, useConversionActivity, useDownloadActivity } from "./activity";
import { useCanDownload, useIsAdmin, useMayOpen, useTerminalOn } from "../../utils/access";
import { lastSound, useSoundOwner } from "../../utils/sound";
import { safeGetItem, safeSetItem } from "../../utils/storage";
import { useTvStatus } from "../../utils/tv";


// The toolbar is how apps are opened. On a computer it is a row of round
// buttons under the header that works as a taskbar does: a press opens an
// app's window, brings it to the front, or minimizes it when it is already
// in front. On a phone it is a bar of tabs along the bottom, where a thumb
// reaches, with the apps used less behind the logo, which opens "More".
//
// Both can be rearranged, and each keeps its own order. On a computer a
// button is held and dragged along the bar. On a phone the "More" sheet
// holds the apps that are not on the bar. While it is up, an app is held and
// dragged onto a tab to swap the two, or along its row to move it there.

const ORDER_KEY = "settingsButtonOrder.v2";
const PHONE_ORDER_KEY = "settingsButtonOrder.phone.v1";

// The logo in 3D, on the tab that opens "More". Three.js is big, so the flat
// logo stands in until it is here.
const Cloud = lazy(() => import("../three/Cloud"));

// How many apps the phone's bar holds, beside "More".
const PHONE_TABS = 4;
// The tabs a phone starts with. The rest follow in the order of APPS.
const PHONE_START = ["player", "library", "search", "downloads"];

// The order a new browser starts with is the order of APPS.
function loadOrder(key, start = []) {
  try {
    const saved = JSON.parse(safeGetItem(key) || "null");
    return Array.isArray(saved) ? saved : start;
  } catch {
    return start;
  }
}

// Every app once: the saved ones in their saved order. One that is new goes
// behind the one it follows in APPS, or with `last` to the end, so that it does
// not push a tab off a phone's bar.
function ordered(apps, order, last) {
  const byId = new Map(apps.map((app) => [app.id, app]));
  const out = order.map((id) => byId.get(id)).filter(Boolean);
  apps.forEach((app, i) => {
    if (!out.includes(app)) out.splice(last ? out.length : i && out.indexOf(apps[i - 1]) + 1, 0, app);
  });
  return out;
}

const busiest = (...activities) => ["processing", "paused"].find((activity) => activities.includes(activity)) || "";

// What the TV does for the color of the player's button: "video playing",
// "music paused", or "" for nothing.
const tvMedia = (tv) => (tv?.available && tv.kind ? `${tv.kind} ${tv.paused ? "paused" : "playing"}` : "");

// What plays on the TV counts for the player's button as much as what plays
// in this browser. `kind` is "video" or "music".
function playerActivity(tv, kind, playback) {
  const [onTv, state] = tv.split(" ");
  return mediaActivity(onTv === kind ? { isPlaying: true, isPaused: state === "paused" } : playback);
}

function SortableBarItem({ id, children }) {
  // The sortable attributes would make this wrapper a second, unnamed button
  // in the tab order ahead of the real one. Reordering is pointer-only, so
  // only the pointer listeners are used.
  const { listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id });
  return (
    <Box
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.6 : 1 }}
      {...listeners}
      sx={{ touchAction: "pan-y", cursor: "grab" }}
    >
      {children}
    </Box>
  );
}

function tabTone(theme, { active, activity }) {
  if (activity === "processing") return theme.palette.activity?.main || theme.palette.primary.main;
  if (activity === "paused") return theme.palette.activity?.paused || theme.palette.warning.main;
  return active ? theme.palette.primary.main : "rgba(255, 255, 255, 0.6)";
}

// How a tab or a tile looks while an app is dragged: `lifted` is the place of
// the one that is held, `target` the one it would swap with, and `zone` one it
// could swap with.
const dragLook = (theme, { lifted, target, zone }) => ({
  opacity: lifted ? 0.3 : 1,
  outline: target ? `2px solid ${theme.palette.primary.main}` : zone ? `1px dashed ${alpha(theme.palette.primary.main, 0.45)}` : "none",
  outlineOffset: -3,
  transform: target ? "scale(1.06)" : undefined,
  backgroundColor: target ? alpha(theme.palette.primary.main, 0.16) : undefined,
});

function PhoneTab({ label, icon: Icon, active, activity, disabled, onClick, sortable = {}, look = {} }) {
  const { setNodeRef, listeners, style, editing } = sortable;
  return (
    <Box
      ref={setNodeRef}
      component="button"
      type="button"
      aria-label={label}
      aria-current={active ? "page" : undefined}
      disabled={disabled}
      onClick={onClick}
      {...listeners}
      style={style}
      sx={(theme) => ({
        appearance: "none",
        flex: "1 1 0",
        minWidth: 0,
        border: 0,
        margin: 0,
        padding: "6px 2px 4px",
        background: "none",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        gap: "2px",
        cursor: disabled ? "default" : "pointer",
        // The icons are in the logo's color, or a busy app's. The name says
        // which tab is in front.
        color: disabled ? theme.palette.text.disabled : tabTone(theme, { active, activity }),
        WebkitTapHighlightColor: "transparent",
        transition: "color 160ms ease, transform 160ms ease, background-color 160ms ease, opacity 160ms ease",
        borderRadius: "14px",
        // While "More" is up a tab can be held and moved, so a held finger
        // must not scroll or bring up the text menu.
        touchAction: editing ? "none" : "manipulation",
        userSelect: "none",
        WebkitTouchCallout: "none",
        ...dragLook(theme, look),
        "& .tab-pill": {
          width: 52,
          height: 28,
          borderRadius: 14,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          transition: "background-color 160ms ease",
          backgroundColor: active ? alpha(tabTone(theme, { active, activity }), 0.16) : "transparent",
        },
        "&:active .tab-pill": { backgroundColor: "rgba(255, 255, 255, 0.1)" },
        "& svg": { fontSize: 22, color: disabled ? theme.palette.text.disabled : tabTone(theme, { active: true, activity }) },
      })}
    >
      <span className="tab-pill">
        <Icon />
      </span>
      <Typography component="span" noWrap sx={{ fontSize: "0.6875rem", fontWeight: active ? 700 : 500, lineHeight: 1.2, maxWidth: "100%" }}>
        {label}
      </Typography>
    </Box>
  );
}

// A tab that can be held and moved while "More" is up. The pointer listeners
// alone are used, as on a computer: the sortable attributes would make a
// second, unnamed button of it.
function SortableTab({ app, editing, look, ...tab }) {
  const { listeners, setNodeRef, transform, transition } = useSortable({ id: app.id, disabled: !editing });
  return (
    <PhoneTab
      {...tab}
      look={look}
      sortable={{ setNodeRef, listeners: editing ? listeners : undefined, editing, style: { transform: CSS.Transform.toString(transform), transition } }}
    />
  );
}

// One app in the "More" sheet. It opens with a tap, and is held and dragged
// onto a tab to swap the two, or among the others to move it there.
function AppTile({ app, state, disabled, onClick, look = {} }) {
  const Icon = app.icon;
  const { listeners, setNodeRef, transform, transition } = useSortable({ id: app.id });
  return (
    <Box
      ref={setNodeRef}
      component="button"
      type="button"
      aria-label={app.title}
      disabled={disabled}
      onClick={onClick}
      {...listeners}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      sx={(theme) => ({
        appearance: "none",
        margin: 0,
        minWidth: 0,
        padding: "12px 2px 10px",
        borderRadius: "14px",
        border: 0,
        background: state.active ? alpha(theme.palette.primary.main, 0.14) : "rgba(255, 255, 255, 0.05)",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        gap: "6px",
        cursor: disabled ? "default" : "pointer",
        color: disabled ? theme.palette.text.disabled : tabTone(theme, { active: true, activity: state.activity }),
        WebkitTapHighlightColor: "transparent",
        // A held tile is being moved, so the page under it must not scroll
        // or bring up the text menu.
        touchAction: "none",
        userSelect: "none",
        WebkitTouchCallout: "none",
        transition: "transform 160ms ease, opacity 160ms ease, background-color 160ms ease",
        "&:active": { background: "rgba(255, 255, 255, 0.1)" },
        ...dragLook(theme, look),
        "& svg": { fontSize: 24 },
      })}
    >
      <Icon />
      <Typography component="span" noWrap sx={{ fontSize: "0.75rem", fontWeight: 600, color: disabled ? "text.disabled" : "text.primary", maxWidth: "100%" }}>
        {app.short}
      </Typography>
    </Box>
  );
}

// The app that is held, under the finger.
function HeldApp({ app }) {
  const Icon = app.icon;
  return (
    <Box
      sx={(theme) => ({
        width: 76,
        py: 1.25,
        borderRadius: "16px",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        gap: "6px",
        color: "primary.main",
        bgcolor: alpha(theme.palette.background.paper, 0.96),
        border: `1px solid ${alpha(theme.palette.primary.main, 0.5)}`,
        boxShadow: "0 16px 36px rgba(0, 0, 0, 0.6)",
        transform: "scale(1.08)",
        "& svg": { fontSize: 26 },
      })}
    >
      <Icon />
      <Typography component="span" noWrap sx={{ fontSize: "0.75rem", fontWeight: 700, color: "text.primary", maxWidth: "100%" }}>
        {app.short}
      </Typography>
    </Box>
  );
}

// The tab that opens "More": the logo, which spins when it is pressed, on
// the bar as it is. A dot on it says an app in there is busy.
function MoreTab({ activity, onPress }) {
  const flat = (
    <Box component="button" type="button" aria-label="More apps" onClick={onPress} sx={{ appearance: "none", border: 0, p: 0, background: "none", width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", WebkitTapHighlightColor: "transparent" }}>
      <Logo sx={{ fontSize: 34 }} />
    </Box>
  );
  return (
    <Box sx={{ flex: "1 1 0", minWidth: 0, display: "flex", alignItems: "center", justifyContent: "center", py: "4px" }}>
      <Box sx={{ position: "relative", width: 60, height: 44 }}>
        <Suspense fallback={flat}>
          <Cloud distance={2.35} label="More apps" onPress={onPress} fallback={flat} />
        </Suspense>
        {activity ? (
          <Box
            aria-hidden="true"
            sx={(theme) => ({
              position: "absolute",
              top: 3,
              right: 5,
              width: 8,
              height: 8,
              borderRadius: "50%",
              bgcolor: tabTone(theme, { activity }),
              boxShadow: `0 0 0 2px ${theme.palette.background.paper}`,
              pointerEvents: "none",
            })}
          />
        ) : null}
      </Box>
    </Box>
  );
}

export default function SettingsButtonBar({
  modules,
  deviceOnline,
  serverStatus,
  musicPlayback,
  videoPlayback,
}) {
  const offlineTitle =
    serverStatus === "connecting"
      ? "Connecting…"
      : serverStatus === "offline"
      ? "This device is offline"
      : "Reconnecting…";

  const isAdmin = useIsAdmin();
  const canDownload = useCanDownload();
  const mayOpen = useMayOpen();
  const hasTerminal = useTerminalOn();
  const phone = usePhone();
  const windows = useWindows();
  const tv = useTvStatus(tvMedia);
  const downloads = useDownloadActivity(deviceOnline && canDownload);
  const conversions = useConversionActivity(deviceOnline && isAdmin);
  const activities = {
    player: deviceOnline ? busiest(playerActivity(tv, "video", videoPlayback), playerActivity(tv, "music", musicPlayback)) : "",
    downloads,
    conversions,
  };

  // eslint-disable-next-line react-hooks/exhaustive-deps -- mayOpen changes only with the role and the terminal's switch
  const apps = useMemo(() => APPS.filter(mayOpen), [isAdmin, canDownload, hasTerminal]);
  const [order, setOrder] = useState(() => loadOrder(ORDER_KEY));
  const bar = useMemo(() => ordered(apps, order), [apps, order]);
  const [phoneOrder, setPhoneOrder] = useState(() => loadOrder(PHONE_ORDER_KEY, PHONE_START));
  const phoneBar = useMemo(() => ordered(apps, phoneOrder, true), [apps, phoneOrder]);

  // A button was dragged to another's place.
  const drop = (key, shown, setOrderOf) => ({ active, over }) => {
    const ids = shown.map((app) => app.id);
    const from = ids.indexOf(active.id);
    const to = ids.indexOf(over?.id);
    if (from < 0 || to < 0 || from === to) return;
    const next = arrayMove(ids, from, to);
    setOrderOf(next);
    safeSetItem(key, JSON.stringify(next));
  };

  // The window of an app, the one in view when there is another.
  const windowOf = (app) => {
    const all = modules.filter((item) => isApp(app, item));
    return all.find((item) => !item.minimized) || all[0];
  };

  // The player that has something on, here or else on the TV.
  const playing = useSoundOwner() || tv.split(" ")[0];
  const playerType = () => {
    if (playing) return playing === "music" ? "musicPlayer" : "moviePlayer";
    return windowOf(APPS.find((app) => app.players))?.type || (lastSound.get() === "music" ? "musicPlayer" : "moviePlayer");
  };

  // What the button shows about its app's window.
  const stateOf = (app) => {
    const module = windowOf(app);
    const shown = Boolean(module) && !module.minimized;
    return {
      open: Boolean(module),
      shown,
      front: shown && isApp(app, { type: windows.frontType, info: windows.frontInfo }),
      activity: app.activity ? activities[app.activity] : "",
    };
  };

  const press = (app) => requestModuleToggle(app.players ? { ...app.module, type: playerType() } : app.module);

  // A long press picks a button up to move it. A plain press still clicks.
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { delay: 250, tolerance: 6 } }));

  // Windows and messages keep clear of the header and the bar. This tells
  // them where the bar ends. The player's row on a phone is not counted.
  const barRef = useRef(null);
  useEffect(() => {
    const el = barRef.current;
    const root = document.documentElement;
    if (!el) return undefined;
    const set = () => {
      const rect = el.getBoundingClientRect();
      if (phone) {
        const header = parseFloat(getComputedStyle(root).getPropertyValue("--app-header-height")) || 0;
        root.style.setProperty("--app-chrome-bottom", `${Math.round(header)}px`);
        root.style.setProperty("--app-tabbar-height", `${Math.round(rect.height)}px`);
      } else {
        root.style.setProperty("--app-chrome-bottom", `${Math.round(rect.bottom)}px`);
        root.style.setProperty("--app-tabbar-height", "0px");
      }
    };
    set();
    const ro = new ResizeObserver(set);
    ro.observe(el);
    window.addEventListener("resize", set);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", set);
    };
  }, [phone]);

  const [moreOpen, setMoreOpen] = useState(false);
  useEffect(() => {
    if (!phone) setMoreOpen(false);
  }, [phone]);

  // The player over the tabs moves up onto "More" while it is open, so it
  // does not cover the apps there. This tells it how tall that is.
  const [sheet, setSheet] = useState(null);
  useEffect(() => {
    const root = document.documentElement;
    if (!moreOpen || !sheet) return undefined;
    const set = () => root.style.setProperty("--app-more-height", `${Math.round(sheet.offsetHeight)}px`);
    set();
    const ro = new ResizeObserver(set);
    ro.observe(sheet);
    return () => {
      ro.disconnect();
      root.style.removeProperty("--app-more-height");
    };
  }, [moreOpen, sheet]);

  // On a phone: the app that is held, the one under it, and until when a tap
  // is the end of a drag and opens nothing.
  const [dragging, setDragging] = useState(null);
  const [over, setOver] = useState(null);
  const quietUntil = useRef(0);

  // An app dropped on another: along the same row it moves there, and between
  // the bar and "More" the two swap places.
  const moveOnPhone = ({ active, over: target }) => {
    setDragging(null);
    setOver(null);
    quietUntil.current = performance.now() + 400;
    const ids = phoneBar.map((app) => app.id);
    const from = ids.indexOf(active.id);
    const to = ids.indexOf(target?.id);
    if (from < 0 || to < 0 || from === to) return;
    let next;
    if (from < PHONE_TABS === to < PHONE_TABS) next = arrayMove(ids, from, to);
    else {
      next = [...ids];
      [next[from], next[to]] = [next[to], next[from]];
    }
    setPhoneOrder(next);
    safeSetItem(PHONE_ORDER_KEY, JSON.stringify(next));
  };

  if (phone) {
    const tabs = phoneBar.slice(0, PHONE_TABS);
    const rest = phoneBar.slice(PHONE_TABS);
    const onBar = (id) => tabs.some((app) => app.id === id);
    const moreStates = rest.map((app) => ({ app, state: stateOf(app) }));
    const moreActivity = moreStates.some(({ state }) => state.activity === "processing")
      ? "processing"
      : moreStates.some(({ state }) => state.activity === "paused")
      ? "paused"
      : "";
    const held = phoneBar.find((app) => app.id === dragging);
    // How a tab or a tile looks while an app is held: one on the other side is
    // where it could go, and the one under the finger is where it goes.
    const lookOf = (app) => {
      if (!dragging) return {};
      if (app.id === dragging) return { lifted: true };
      const across = onBar(app.id) !== onBar(dragging);
      return { zone: across, target: across && over === app.id };
    };
    // A tap that ends a drag opens nothing.
    const tapped = (open) => () => {
      if (performance.now() < quietUntil.current) return;
      open();
    };
    return (
      <DndContext
        sensors={sensors}
        collisionDetection={(args) => {
          const under = pointerWithin(args);
          return under.length ? under : rectIntersection(args);
        }}
        onDragStart={({ active }) => {
          setDragging(active.id);
          navigator.vibrate?.(8);
        }}
        onDragOver={({ over: hovered }) => setOver(hovered?.id ?? null)}
        onDragCancel={() => {
          setDragging(null);
          setOver(null);
        }}
        onDragEnd={moveOnPhone}
      >
        <Box
          sx={{
            // After the dashboard: the bar is along the bottom.
            order: 1,
            flexShrink: 0,
            position: "relative",
            // Under a dialog or a menu, which may reach the bottom edge.
            zIndex: 1200,
            // The player's row leaves its place empty while it is up on
            // "More", and the apps that show through there can be pressed.
            pointerEvents: "none",
            "& > *, & > .player-slot > *": { pointerEvents: "auto" },
            "& > .player-slot": { pointerEvents: "none" },
          }}
        >
          {/* What plays, here or on the TV, while the player is not the app in view. */}
          <Box className="player-slot" ref={playerSlot.set} />
          <Paper
            ref={barRef}
            component="nav"
            aria-label="Apps"
            elevation={0}
            sx={{
              ...barSx,
              // The player's row comes up from behind the tabs.
              position: "relative",
              zIndex: 1,
              display: "flex",
              alignItems: "stretch",
              borderTop: "1px solid rgba(255, 255, 255, 0.08)",
              borderRadius: 0,
              px: "max(4px, env(safe-area-inset-left))",
              pb: "env(safe-area-inset-bottom)",
              // With the player's row over them the two are one bar.
              ".player-slot:not(:empty) + &": { borderTopColor: "transparent" },
            }}
          >
            <SortableContext items={tabs.map((app) => app.id)} strategy={horizontalListSortingStrategy}>
              {tabs.map((app) => {
                const state = stateOf(app);
                return (
                  <SortableTab
                    key={app.id}
                    app={app}
                    editing={moreOpen}
                    look={lookOf(app)}
                    label={app.short}
                    icon={app.icon}
                    active={state.front}
                    activity={state.activity}
                    disabled={!deviceOnline && !state.open}
                    onClick={tapped(() => {
                      setMoreOpen(false);
                      press(app);
                    })}
                  />
                );
              })}
            </SortableContext>
            <MoreTab activity={moreActivity} onPress={tapped(() => setMoreOpen((on) => !on))} />
          </Paper>
        </Box>
        <Drawer
          anchor="bottom"
          open={moreOpen}
          onClose={() => setMoreOpen(false)}
          // Under the tabs, so the bar stays where it is while this is up,
          // and apps can be dragged onto it.
          sx={{ zIndex: 1199 }}
          PaperProps={{
            ref: setSheet,
            sx: {
              // Round on top, but with the player's row there, which is round instead.
              borderRadius: "max(0px, 18px - var(--app-player-height, 0px)) max(0px, 18px - var(--app-player-height, 0px)) 0 0",
              backgroundImage: "none",
              bgcolor: "background.paper",
              px: 2,
              pt: 1.25,
              // The apps sit just over the bar they are dragged onto.
              pb: "calc(var(--app-tabbar-height, 56px) + 8px)",
            },
          }}
        >
          <Box sx={{ width: 36, height: 4, borderRadius: 2, bgcolor: "rgba(255,255,255,0.2)", mx: "auto", mb: 1.25 }} />
          <Typography sx={{ mb: 1.5, fontSize: "0.75rem", textAlign: "center", color: "text.secondary" }}>
            {rest.length ? "Hold an app and drag it onto the bar below to swap it in." : "Every app is on the bar. Hold a tab to move it."}
          </Typography>
          {!deviceOnline ? (
            <Typography variant="body2" sx={{ mb: 1.5, textAlign: "center", color: "text.secondary" }}>
              {offlineTitle}
            </Typography>
          ) : null}
          <SortableContext items={rest.map((app) => app.id)} strategy={rectSortingStrategy}>
            <Box sx={{ display: "grid", gridTemplateColumns: `repeat(${PHONE_TABS}, minmax(0, 1fr))`, gap: 1 }}>
              {rest.map((app) => {
                const state = stateOf(app);
                return (
                  <AppTile
                    key={app.id}
                    app={app}
                    look={lookOf(app)}
                    state={{ ...state, active: state.front }}
                    disabled={!deviceOnline && !state.open}
                    onClick={tapped(() => {
                      setMoreOpen(false);
                      press(app);
                    })}
                  />
                );
              })}
            </Box>
          </SortableContext>
        </Drawer>
        <DragOverlay zIndex={1300} dropAnimation={{ duration: 180, easing: "cubic-bezier(0.2, 0.9, 0.3, 1)" }}>
          {held ? <HeldApp app={held} /> : null}
        </DragOverlay>
      </DndContext>
    );
  }

  return (
    <Paper
      ref={barRef}
      elevation={0}
      sx={{
        position: "sticky",
        top: "var(--app-header-height, 52px)",
        flexShrink: 0,
        zIndex: 1000,
        backgroundColor: "background.paper",
        borderRadius: 0,
        // Snug under the buttons: a window pushed to the top of the desktop
        // comes to rest against them.
        pt: "6px",
        pb: "4px",
        pl: "max(8px, env(safe-area-inset-left))",
        pr: "max(8px, env(safe-area-inset-right))",
      }}
    >
      <DndContext
        sensors={sensors}
        onDragEnd={drop(ORDER_KEY, bar, setOrder)}
      >
        <Stack direction="row" spacing={0} justifyContent="center" alignItems="center" sx={{ flexWrap: "wrap", gap: "6px", minHeight: 40 }}>
          <SortableContext items={bar.map((app) => app.id)} strategy={rectSortingStrategy}>
            {bar.map((app) => {
              const state = stateOf(app);
              const Icon = app.icon;
              return (
                <SortableBarItem key={app.id} id={app.id}>
                  <ToolbarButton
                    title={!deviceOnline && !state.open ? offlineTitle : app.title}
                    disabled={!deviceOnline && !state.open}
                    shown={state.shown}
                    open={state.open}
                    front={state.front}
                    activity={state.activity}
                    onClick={() => press(app)}
                  >
                    <Icon />
                  </ToolbarButton>
                </SortableBarItem>
              );
            })}
          </SortableContext>
          <DragOverlay />
        </Stack>
      </DndContext>
    </Paper>
  );
}
