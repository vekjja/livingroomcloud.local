import React, { useEffect, useMemo, useRef, useState } from "react";
import { Box, Drawer, Paper, Stack, Typography, useMediaQuery } from "@mui/material";
import { alpha } from "@mui/material/styles";
import MoreHorizRoundedIcon from "@mui/icons-material/MoreHorizRounded";
import PlayCircleRoundedIcon from "@mui/icons-material/PlayCircleRounded";
import { DndContext, DragOverlay, PointerSensor, useSensor, useSensors } from "@dnd-kit/core";
import { SortableContext, arrayMove, rectSortingStrategy, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { APPS, PLAYERS, isApp } from "../apps";
import { requestModuleToggle, useWindows } from "../modules/moduleFocus";
import ToolbarButton from "./ToolbarButton";
import { mediaActivity, useConversionActivity, useDownloadActivity } from "./activity";
import { useCanDownload, useIsAdmin, useMayOpen } from "../../utils/access";
import { lastSound, useSoundOwner } from "../../utils/sound";
import { safeGetItem, safeSetItem } from "../../utils/storage";
import { useTvStatus } from "../../utils/tv";

// The toolbar is how apps are opened. On a computer it is a row of round
// buttons under the header that works as a taskbar does: a press opens an
// app's window, brings it to the front, or minimizes it when it is already
// in front. On a phone it is a bar of tabs along the bottom, where a thumb
// reaches, with the apps used less behind "More".
//
// Both can be rearranged, and each keeps its own order. On a computer a
// button is held and dragged along the bar. On a phone the "More" sheet
// shows every app in one grid to drag around: the top row is the tab bar.

const ORDER_KEY = "settingsButtonOrder.v2";
const PHONE_ORDER_KEY = "settingsButtonOrder.phone.v1";

// How many apps the phone's bar holds, beside "More".
const PHONE_TABS = 4;
// The tabs a phone starts with. The rest follow in the order of APPS.
const PHONE_START = ["library", "music", "player", "files"];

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

// A phone has one tab for both players, as one has something on at a time.
const onPhone = (apps) =>
  apps.filter((app) => app.id !== "musicPlayer").map((app) => (app.id === "player" ? { ...app, title: "Player", icon: PlayCircleRoundedIcon, both: true } : app));

const busiest = (...activities) => ["processing", "paused"].find((activity) => activities.includes(activity)) || "";

// What the TV does for the color of a player's button: "video playing",
// "music paused", or "" for nothing.
const tvMedia = (tv) => (tv?.available && tv.kind ? `${tv.kind} ${tv.paused ? "paused" : "playing"}` : "");

// What plays on the TV counts for a player's button as much as what plays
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

function PhoneTab({ label, icon: Icon, active, activity, disabled, onClick }) {
  return (
    <Box
      component="button"
      type="button"
      aria-label={label}
      aria-current={active ? "page" : undefined}
      disabled={disabled}
      onClick={onClick}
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
        color: disabled ? theme.palette.text.disabled : tabTone(theme, { active, activity }),
        WebkitTapHighlightColor: "transparent",
        transition: "color 160ms ease",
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
        "& svg": { fontSize: 22 },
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

// One app in the phone's grid. It opens with a tap, and is held and dragged
// to another place. onBar marks the ones in the top row, which are the tabs.
function AppTile({ app, state, onBar, disabled, onClick }) {
  const Icon = app.icon;
  const { listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: app.id });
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
        border: "1px solid",
        borderColor: onBar ? alpha(theme.palette.primary.main, 0.35) : "transparent",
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
        position: "relative",
        zIndex: isDragging ? 2 : "auto",
        boxShadow: isDragging ? "0 12px 28px rgba(0, 0, 0, 0.6)" : "none",
        opacity: isDragging ? 0.92 : 1,
        "&:active": { background: "rgba(255, 255, 255, 0.1)" },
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
  const phone = useMediaQuery("(max-width: 599.95px)", { noSsr: true });
  const windows = useWindows();
  const tv = useTvStatus(tvMedia);
  const downloads = useDownloadActivity(deviceOnline && canDownload);
  const conversions = useConversionActivity(deviceOnline && isAdmin);
  const activities = {
    video: deviceOnline ? playerActivity(tv, "video", videoPlayback) : "",
    music: deviceOnline ? playerActivity(tv, "music", musicPlayback) : "",
    downloads,
    conversions,
  };

  // eslint-disable-next-line react-hooks/exhaustive-deps -- mayOpen changes only with the role
  const apps = useMemo(() => APPS.filter(mayOpen), [isAdmin, canDownload]);
  const [order, setOrder] = useState(() => loadOrder(ORDER_KEY));
  const bar = useMemo(() => ordered(apps, order), [apps, order]);
  const [phoneOrder, setPhoneOrder] = useState(() => loadOrder(PHONE_ORDER_KEY, PHONE_START));
  const phoneBar = useMemo(() => ordered(onPhone(apps), phoneOrder, true), [apps, phoneOrder]);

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

  // The player that has something on, here or else on the TV.
  const playing = useSoundOwner() || tv.split(" ")[0];

  // What the button shows about its app's window.
  const stateOf = (app) => {
    if (app.both) {
      const front = Boolean(PLAYERS[windows.frontType]);
      return { open: Boolean(playing), shown: front, front, activity: busiest(activities.video, activities.music) };
    }
    const module = modules.find((item) => isApp(app, item));
    const shown = Boolean(module) && !module.minimized;
    return {
      open: Boolean(module),
      shown,
      front: shown && isApp(app, { type: windows.frontType, info: windows.frontInfo }),
      activity: app.activity ? activities[app.activity] : "",
    };
  };

  const press = (app) => {
    if (app.both) requestModuleToggle({ type: (playing || lastSound.get()) === "music" ? "musicPlayer" : "moviePlayer" });
    else requestModuleToggle(app.module);
  };

  // A long press picks a button up to move it. A plain press still clicks.
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { delay: 250, tolerance: 6 } }));

  // Windows and the TV's remote keep clear of the header and the bar. This
  // tells them where the bar ends.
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

  if (phone) {
    const tabs = phoneBar.slice(0, PHONE_TABS);
    const moreStates = phoneBar.slice(PHONE_TABS).map((app) => ({ app, state: stateOf(app) }));
    const moreActive = moreStates.some(({ state }) => state.front);
    const moreActivity = moreStates.some(({ state }) => state.activity === "processing")
      ? "processing"
      : moreStates.some(({ state }) => state.activity === "paused")
      ? "paused"
      : "";
    return (
      <>
        <Paper
          ref={barRef}
          component="nav"
          aria-label="Apps"
          elevation={0}
          sx={{
            // After the dashboard: the tabs are along the bottom.
            order: 1,
            flexShrink: 0,
            position: "relative",
            // Under a dialog or a menu, which may reach the bottom edge.
            zIndex: 1200,
            display: "flex",
            alignItems: "stretch",
            backgroundColor: "background.paper",
            backgroundImage: "linear-gradient(rgba(255, 255, 255, 0.06), rgba(255, 255, 255, 0.06))",
            borderTop: "1px solid rgba(255, 255, 255, 0.08)",
            borderRadius: 0,
            px: "max(4px, env(safe-area-inset-left))",
            pb: "env(safe-area-inset-bottom)",
          }}
        >
          {tabs.map((app) => {
            const state = stateOf(app);
            return (
              <PhoneTab
                key={app.id}
                label={app.short}
                icon={app.icon}
                active={state.front}
                activity={state.activity}
                disabled={!deviceOnline && !state.open}
                onClick={() => press(app)}
              />
            );
          })}
          <PhoneTab
            label="More"
            icon={MoreHorizRoundedIcon}
            active={moreActive || moreOpen}
            activity={moreActivity}
            onClick={() => setMoreOpen((on) => !on)}
          />
        </Paper>
        <Drawer
          anchor="bottom"
          open={moreOpen}
          onClose={() => setMoreOpen(false)}
          // Under the tabs, so the bar stays where it is while this is up.
          sx={{ zIndex: 1199 }}
          PaperProps={{
            sx: {
              borderRadius: "18px 18px 0 0",
              backgroundImage: "none",
              bgcolor: "background.paper",
              px: 2,
              pt: 1.25,
              pb: "calc(var(--app-tabbar-height, 56px) + 16px)",
            },
          }}
        >
          <Box sx={{ width: 36, height: 4, borderRadius: 2, bgcolor: "rgba(255,255,255,0.2)", mx: "auto", mb: 1.75 }} />
          <DndContext
            sensors={sensors}
            onDragEnd={drop(PHONE_ORDER_KEY, phoneBar, setPhoneOrder)}
          >
            <SortableContext items={phoneBar.map((app) => app.id)} strategy={rectSortingStrategy}>
              <Box sx={{ display: "grid", gridTemplateColumns: `repeat(${PHONE_TABS}, minmax(0, 1fr))`, gap: 1 }}>
                {phoneBar.map((app, index) => {
                  const state = stateOf(app);
                  return (
                    <AppTile
                      key={app.id}
                      app={app}
                      onBar={index < PHONE_TABS}
                      state={{ ...state, active: state.front }}
                      disabled={!deviceOnline && !state.open}
                      onClick={() => {
                        setMoreOpen(false);
                        press(app);
                      }}
                    />
                  );
                })}
              </Box>
            </SortableContext>
          </DndContext>
          <Typography sx={{ mt: 1.5, fontSize: "0.75rem", textAlign: "center", color: "text.secondary" }}>
            Hold and drag to rearrange. The top row is your tab bar.
          </Typography>
          {!deviceOnline ? (
            <Typography variant="body2" sx={{ mt: 1.5, textAlign: "center", color: "text.secondary" }}>
              {offlineTitle}
            </Typography>
          ) : null}
        </Drawer>
      </>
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
