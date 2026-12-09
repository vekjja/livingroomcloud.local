import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from "react";
import { ThemeColorsProvider } from "./theme/themeColors";
import Box from "@mui/material/Box";
import Container from "@mui/material/Container";
import LinearProgress from "@mui/material/LinearProgress";
import { apiJson, UNAUTHORIZED_EVENT } from "./utils/api";
import { getAuthToken } from "./utils/auth";
import { setRole } from "./utils/access";
import { notify } from "./utils/notify";
import { loadWindows, saveWindows } from "./components/modules/windowLayout";
import DeviceName, { deviceNameOf } from "./components/common/DeviceName";
import { MusicDockGate, MusicProvider } from "./components/modules/music/MusicSession";
import Notifications from "./components/common/Notifications";

// How often the server is asked whether it is still there. Each request
// reuses the connection the page already has, so this costs the Pi almost
// nothing.
const PING_MS = 5000;
// While it is not answering, ask more often so the page comes back quickly.
const RETRY_MS = 2000;
// CPU, memory, and network move every moment, but only while something on
// screen is showing them.
const INFO_MS = 2000;
// Nobody is looking at a tab in the background. A song there plays on from
// its own requests.
const HIDDEN_MS = 30000;
const REQUEST_TIMEOUT_MS = 4000;
// How long the page may sit at "starting" before a missing connection is
// shown as lost.
const STARTUP_GRACE_MS = 12000;

// The page comes up first, and then the sign-in or the desktop. What belongs
// to the desktop is one file: on its own, each part would be another to wait
// for.
const onDesktop = (name) => lazy(() => import("./components/desktop").then((code) => ({ default: code[name] })));
const Modules = onDesktop("Modules");
const SettingsButtonBar = onDesktop("SettingsButtonBar");
const UpdatePrompt = onDesktop("UpdatePrompt");
const TvRemote = onDesktop("TvRemote");
const TvLockScreen = onDesktop("TvLockScreen");
const Login = lazy(() => import("./components/auth/Login"));

const STOPPED = { isPlaying: false, isPaused: false };
const NO_WINDOWS = [];

// What plays in this browser: "playing", "paused", or "" for nothing.
function mediaState(...players) {
  if (players.some((player) => player.isPlaying && !player.isPaused)) return "playing";
  return players.some((player) => player.isPlaying) ? "paused" : "";
}

// A page opened at the device's name at home stops working when the device
// is renamed: the name goes with it. It says so once, with the new address.
let movedTo = "";
function noticeMove(local) {
  const here = window.location.hostname;
  if (!local || !here.endsWith(".local") || here === local || movedTo === local) return;
  movedTo = local;
  const port = window.location.port ? `:${window.location.port}` : "";
  notify(`This device answers at ${local} on your network now, and ${here} stops working. You sign in again at the new address.`, {
    title: "A new address at home",
    duration: 60000,
    action: { label: "Open", onClick: () => window.location.assign(`${window.location.protocol}//${local}${port}/`) },
  });
}

function App() {
  // The device's settings, or null until they have been read.
  const [config, setConfig] = useState(null);
  // The windows on the desktop. They belong to this browser, not the device.
  const [modules, setModules] = useState(loadWindows);
  const [authenticated, setAuthenticated] = useState(false);
  const [checkingAuth, setCheckingAuth] = useState(false);
  const [networkEnabled, setNetworkEnabled] = useState(false);
  const [authChecked, setAuthChecked] = useState(false);
  const watchSystemInfoRef = useRef(false);
  // Asks the server now instead of at the next beat.
  const pokeRef = useRef(null);
  // "connecting", "connected", "reconnecting", or "offline".
  const [serverStatus, setServerStatus] = useState("connecting");
  const serverOnline = serverStatus === "connected";
  // Nothing has been tried when the page opens, so "not connected" is not a
  // failure yet. The banner turns red once the first attempt has an answer.
  const [connectionSettled, setConnectionSettled] = useState(false);
  useEffect(() => {
    if (connectionSettled) return undefined;
    // An unreachable server can leave the first attempt hanging. Past this,
    // call it what it is.
    const timer = setTimeout(() => setConnectionSettled(true), STARTUP_GRACE_MS);
    return () => clearTimeout(timer);
  }, [connectionSettled]);
  const [deviceInfo, setDeviceInfo] = useState(null);
  const [musicPlayback, setMusicPlayback] = useState(STOPPED);
  const [videoPlayback, setVideoPlayback] = useState(STOPPED);
  const deviceName = deviceNameOf(config);

  useEffect(() => {
    document.title = deviceName;
  }, [deviceName]);

  const headerRef = useRef(null);

  // Measure header height and expose as CSS var to avoid brittle vh math on mobile.
  useEffect(() => {
    const el = headerRef.current;
    const measure = () =>
      document.documentElement.style.setProperty("--app-header-height", `${Math.round(el.getBoundingClientRect().height)}px`);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Ask nothing of the server until the page has been drawn, so that a phone
  // never sits on a blank screen. This does not wait for the page's "load":
  // that comes after the fonts, which are on the internet, and a device
  // without it would keep everybody waiting.
  useEffect(() => {
    const start = () => setNetworkEnabled(true);
    if (!window.requestIdleCallback) {
      const timer = setTimeout(start, 100);
      return () => clearTimeout(timer);
    }
    const idle = window.requestIdleCallback(start, { timeout: 500 });
    return () => window.cancelIdleCallback(idle);
  }, []);

  // Find out whether the server asks for a sign-in. A stored token is
  // trusted until the server turns it down.
  useEffect(() => {
    if (!networkEnabled) return;

    let cancelled = false;

    const bootstrapAuth = async () => {
      setCheckingAuth(true);
      let signedIn = true;
      if (!getAuthToken()) {
        try {
          const health = await apiJson("/api/health", { timeoutMs: 8000 });
          signedIn = !health?.auth;
        } catch (err) {
          // If the server cannot be reached, don't trap the UI in login.
          console.warn("🔑 Could not ask whether sign-in is on:", err?.message || err);
        }
      }
      if (cancelled) return;
      setAuthenticated(signedIn);
      setAuthChecked(true);
      setCheckingAuth(false);
    };

    bootstrapAuth();
    return () => {
      cancelled = true;
    };
  }, [networkEnabled]);

  // The server turned a request down: the token is missing, a day old, or
  // the password changed. Ask for a sign-in.
  useEffect(() => {
    const requireLogin = () => {
      setAuthenticated(false);
      setAuthChecked(true);
      setCheckingAuth(false);
    };
    window.addEventListener(UNAUTHORIZED_EVENT, requireLogin);
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, requireLogin);
  }, []);

  const applyConfig = useCallback((fromServer) => {
    if (fromServer && typeof fromServer === "object") setConfig(fromServer);
  }, []);

  const changeWindows = useCallback((next) => {
    saveWindows(next);
    setModules(next);
  }, []);

  // Keep in touch with the server. One small request every few seconds
  // says whether it is there. When something on screen shows CPU, memory,
  // or the network, that request is the system info instead, so there is
  // still only one. The settings are read whenever the server comes back,
  // because it may have restarted with different ones.
  useEffect(() => {
    if (!networkEnabled) return;
    if (!authenticated) return;

    const controller = new AbortController();
    const ask = (path) => apiJson(path, { timeoutMs: REQUEST_TIMEOUT_MS, signal: controller.signal });
    let stopped = false;
    let timer = 0;
    let busy = false;
    let again = false;
    let connected = false;
    let tried = false;

    const askAll = async () => {
      const wantInfo = watchSystemInfoRef.current;
      if (connected) {
        if (wantInfo) setDeviceInfo(await ask("/api/info"));
        else {
          const ping = await ask("/api/ping");
          setRole(ping.role);
          noticeMove(ping.local);
        }
        return;
      }
      // What this person may do can have changed while the server was away:
      // a new password, or the owner changing a guest's role.
      const [ping, settings, info] = await Promise.all([
        ask("/api/ping"),
        ask("/api/config"),
        wantInfo ? ask("/api/info") : null,
      ]);
      setRole(ping.role);
      noticeMove(ping.local);
      applyConfig(settings);
      if (info) setDeviceInfo(info);
    };

    const beat = async () => {
      if (stopped) return;
      if (busy) {
        again = true;
        return;
      }
      busy = true;
      clearTimeout(timer);
      const offline = navigator.onLine === false;
      let reachable = false;
      if (!offline) {
        try {
          await askAll();
          reachable = true;
        } catch (err) {
          // The sign-in window is up, and signing in starts this again.
          if (err?.status === 401) return;
          // Anything else that came with a status is still an answer, once
          // the settings are known.
          reachable = connected && err?.status > 0;
        }
      }
      if (stopped) return;
      connected = reachable;
      setConnectionSettled(true);
      setServerStatus(reachable ? "connected" : offline ? "offline" : tried ? "reconnecting" : "connecting");
      tried = true;
      busy = false;
      if (again) {
        again = false;
        beat();
        return;
      }
      const wait = !reachable ? RETRY_MS : watchSystemInfoRef.current ? INFO_MS : PING_MS;
      timer = setTimeout(beat, document.hidden ? HIDDEN_MS : wait);
    };

    // The network or the tab coming back is a reason to ask right away.
    const poke = () => {
      if (!document.hidden) beat();
    };
    pokeRef.current = poke;
    window.addEventListener("online", poke);
    window.addEventListener("offline", poke);
    document.addEventListener("visibilitychange", poke);
    beat();

    return () => {
      stopped = true;
      clearTimeout(timer);
      controller.abort();
      if (pokeRef.current === poke) pokeRef.current = null;
      window.removeEventListener("online", poke);
      window.removeEventListener("offline", poke);
      document.removeEventListener("visibilitychange", poke);
    };
  }, [networkEnabled, authenticated, applyConfig]);

  const handleLoginSuccess = () => {
    // Login stores the token. The effect above starts asking the server.
    setAuthenticated(true);
    setAuthChecked(true);
    setCheckingAuth(false);
  };

  /**
   * Save settings on the server and show them here.
   * Answers true when the server has them, false when it refused or could
   * not be reached. The reason is shown as a notification.
   * @param {Object} newConfig - The settings to save (can be partial)
   */
  const saveConfig = useCallback(
    async (newConfig) => {
      setConfig((known) => ({ ...known, ...newConfig }));
      try {
        applyConfig(await apiJson("/api/config", { method: "PUT", json: newConfig }));
        pokeRef.current?.();
        return true;
      } catch (err) {
        if (err?.status !== 401) {
          const reason = String(err?.message || "The server did not answer");
          notify(reason, { severity: "error", title: "Settings were not saved" });
        }
        // Show what the server still has, not what was typed.
        try {
          applyConfig(await apiJson("/api/config"));
        } catch {
          // ignore
        }
        return false;
      }
    },
    [applyConfig]
  );

  /**
   * Read the settings and system info again.
   * Used when opening settings to show the latest state.
   */
  const refreshConfig = useCallback(async () => {
    try {
      const [settings, info] = await Promise.all([apiJson("/api/config"), apiJson("/api/info")]);
      applyConfig(settings);
      setDeviceInfo(info);
    } catch (err) {
      console.warn("⚙️ Could not refresh the settings:", err?.message || err);
    }
  }, [applyConfig]);

  // The System and Settings windows show what the device reports about
  // itself, so it is read while one of them is showing.
  // Until the settings have been read there is nothing to show in a window.
  const windows = config ? modules : NO_WINDOWS;
  const wantInfo = windows.some(
    (module) => (module.type === "systemInfo" || module.type === "settings") && !module.minimized
  );
  watchSystemInfoRef.current = wantInfo;

  // Something started showing system info. Fetch it now, not at the next beat.
  useEffect(() => {
    if (wantInfo) pokeRef.current?.();
  }, [wantInfo]);

  // Login is the next step when a token is required, so that is not "starting".
  const starting = !connectionSettled && (!authChecked || authenticated);
  const connectionLost = !serverOnline && !starting;
  const media = mediaState(musicPlayback, videoPlayback);
  const bannerColor = connectionLost
    ? "error.main"
    : !starting && media
    ? media === "paused"
      ? "activity.paused"
      : "activity.main"
    : "secondary.light";

  return (
    <ThemeColorsProvider>
      <Box
        sx={{
          // The terminal makes the page shorter while a phone's keyboard is
          // up, so that what is typed into stays in view above it.
          height: "var(--app-height, 100dvh)",
          minHeight: 0,
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
        }}
      >
      {/* Show connection progress bar while we're determining auth/config */}
      {(checkingAuth || starting) && (
        <LinearProgress
          color="inherit"
          sx={{
            position: "fixed",
            top: 0,
            left: 0,
            right: 0,
            zIndex: 1002,
          }}
        />
      )}

      <Container
        ref={headerRef}
        disableGutters
        maxWidth={false}
        sx={{
          fontFamily: (theme) => theme.typography.fontFamily,
          backgroundColor: bannerColor,
          color: bannerColor === "secondary.light" ? "primary.main" : "white",
          fontSize: { xs: "0.7rem", sm: "0.8rem" },
          fontWeight: 500,
          letterSpacing: { xs: "0.02em", md: "0.04em" },
          lineHeight: 1,
          minHeight: {
            xs: "calc(18px + env(safe-area-inset-top, 0px))",
            sm: "calc(24px + env(safe-area-inset-top, 0px))",
          },
          height: "auto",
          px: 2,
          pt: "env(safe-area-inset-top)",
          zIndex: 1000,
          textAlign: "center",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          width: "100%",
          position: "sticky",
          top: 0,
          flexShrink: 0,
          boxSizing: "border-box",
          transition: "background-color 0.3s ease",
        }}
      >
        <DeviceName name={deviceName} plain sx={{ gap: "6px", p: "2px 4px" }} />
      </Container>

        <Suspense fallback={null}>
          <SettingsButtonBar
            modules={windows}
            deviceOnline={serverOnline}
            serverStatus={serverStatus}
            musicPlayback={musicPlayback}
            videoPlayback={videoPlayback}
          />
        </Suspense>

        <MusicProvider deviceOnline={serverOnline && authenticated} onPlaybackChange={setMusicPlayback}>
        <Container
          className="dashboard-scroll"
          maxWidth={false}
          disableGutters
          sx={{
            position: "relative",
            width: "100%",
            flex: "1 1 auto",
            minHeight: 0,
            overflow: "auto",
            scrollbarWidth: "thin",
            scrollbarColor: "rgba(255, 255, 255, 0.3) transparent",
            // The TV remote floats over the bottom of the dashboard. This is
            // room to scroll the last cards clear of it.
            pb: "var(--tv-remote-height, 0px)",
          }}
        >
          <Suspense fallback={<LinearProgress color="inherit" />}>
            <Modules
              modules={windows}
              onChange={changeWindows}
              ready={Boolean(config)}
              config={config}
              deviceInfo={deviceInfo}
              deviceOnline={serverOnline}
              saveConfigToDevice={saveConfig}
              onRefreshConfig={refreshConfig}
              onVideoPlaybackChange={setVideoPlayback}
            />
          </Suspense>
        </Container>
        {/* What plays in this browser, while no Music window shows it. */}
        {authenticated && authChecked && <MusicDockGate />}
        </MusicProvider>
        {/* The remote for the screen plugged into the device. It shows on
            every dashboard while something plays there. */}
        {authenticated && authChecked && (
          <Suspense fallback={null}>
            <TvRemote />
            {/* The same remote on a phone's lock screen. */}
            <TvLockScreen localPlaying={media === "playing"} />
          </Suspense>
        )}

      {/* Show login modal when not authenticated */}
      {!authenticated && authChecked && !checkingAuth && (
        <Suspense fallback={null}>
          <Login onLoginSuccess={handleLoginSuccess} />
        </Suspense>
      )}
      {/* Stays mounted while the server is away: it is what reloads this
          page once an update has restarted the server. */}
      {authenticated && authChecked && (
        <Suspense fallback={null}>
          <UpdatePrompt />
        </Suspense>
      )}
      <Notifications />
      </Box>
    </ThemeColorsProvider>
  );
}

export default App;
