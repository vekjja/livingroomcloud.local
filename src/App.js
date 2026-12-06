import React, {
  useState,
  useEffect,
  useCallback,
  useRef,
  Suspense,
  lazy,
} from "react";
import { ThemeColorsProvider } from "./theme/themeColors";
import Box from "@mui/material/Box";
import Container from "@mui/material/Container";
import LinearProgress from "@mui/material/LinearProgress";
import CloudCircleIcon from "@mui/icons-material/CloudCircle";
import { bannerTitle } from "./utils/format";
import { apiJson, getApiUrl, UNAUTHORIZED_EVENT } from "./utils/api";
import { getAuthToken } from "./utils/auth";
import { setRole } from "./utils/access";
import { notify } from "./utils/notify";
import {
  configForDevice,
  rememberBrowserModules,
  withBrowserModules,
} from "./components/modules/moduleLayout";
import { MusicPlayerProvider } from "./components/modules/music/MusicPlayerHost";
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
const REQUEST_TIMEOUT_MS = 4000;
// How long the page may sit at "starting" before a missing connection is
// shown as lost.
const STARTUP_GRACE_MS = 12000;

// Lazy-load heavier UI chunks so first paint is faster
const Modules = lazy(() => import("./components/modules/Modules"));
const Login = lazy(() => import("./components/auth/Login"));
const SettingsButtonBar = lazy(() => import("./components/toolbar/SettingsButtonBar"));
const UpdatePrompt = lazy(() => import("./components/update/UpdatePrompt"));
const TvRemote = lazy(() => import("./components/tv/TvRemote"));
const TvLockScreen = lazy(() => import("./components/tv/TvLockScreen"));

function mediaPlaying(music, video) {
  return (
    (music.isPlaying && !music.isPaused) || (video.isPlaying && !video.isPaused)
  );
}

function mediaPaused(music, video) {
  if (mediaPlaying(music, video)) return false;
  return (
    (music.isPlaying && music.isPaused) || (video.isPlaying && video.isPaused)
  );
}

function App() {
  const [config, setConfig] = useState(null);
  const [authenticated, setAuthenticated] = useState(false);
  const [checkingAuth, setCheckingAuth] = useState(false);
  const [networkEnabled, setNetworkEnabled] = useState(false);
  const [authChecked, setAuthChecked] = useState(false);
  const watchSystemInfoRef = useRef(false);
  const [settingsWantInfo, setSettingsWantInfo] = useState(false);
  const onSystemInfoWatch = useCallback((open) => {
    setSettingsWantInfo(Boolean(open));
  }, []);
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
  // Music player state for banner color
  const [musicPlaybackState, setMusicPlaybackState] = useState({
    isPlaying: false,
    isPaused: false,
  });
  const [videoPlaybackState, setVideoPlaybackState] = useState({
    isPlaying: false,
    isPaused: false,
  });

  useEffect(() => {
    document.title = config?.deviceName || "Living Room Cloud";
  }, [config]);

  const apiURL = getApiUrl();
  const headerRef = useRef(null);

  // Measure header height and expose as CSS var to avoid brittle vh math on mobile.
  useEffect(() => {
    const el = headerRef.current;
    if (!el) return;

    const setVar = () => {
      const h = el.getBoundingClientRect?.().height || el.offsetHeight || 0;
      const px = Math.max(0, Math.round(h));
      document.documentElement.style.setProperty(
        "--app-header-height",
        `${px}px`
      );
    };

    setVar();

    let ro = null;
    if (window.ResizeObserver) {
      ro = new ResizeObserver(() => setVar());
      try {
        ro.observe(el);
      } catch {
        // ignore
      }
    }

    window.addEventListener("resize", setVar, { passive: true });
    return () => {
      window.removeEventListener("resize", setVar);
      if (ro) {
        try {
          ro.disconnect();
        } catch {
          // ignore
        }
      }
    };
  }, []);

  // Defer any network activity until the page is fully loaded.
  // This avoids "blank screen on mobile" scenarios where the app immediately
  // starts asking the server before the UI is visible.
  useEffect(() => {
    const enable = () => {
      const run = () => {
        setNetworkEnabled(true);
      };
      // Prefer idle time so render/layout settles before network work begins.
      if (window.requestIdleCallback) {
        window.requestIdleCallback(run, { timeout: 1500 });
      } else {
        setTimeout(run, 750);
      }
    };

    if (document.readyState === "complete") {
      enable();
      return;
    }

    window.addEventListener("load", enable, { once: true });
    return () => window.removeEventListener("load", enable);
  }, []);

  // Find out whether the server asks for a sign-in. A stored token is
  // trusted until the server turns it down.
  useEffect(() => {
    if (!networkEnabled) return;

    let cancelled = false;

    const bootstrapAuth = async () => {
      setCheckingAuth(true);
      let signedIn = true;
      const existing = getAuthToken();
      if (!existing || existing === "null" || existing === "undefined") {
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
    if (!fromServer || typeof fromServer !== "object") return;
    setConfig(withBrowserModules({ ...fromServer, apiURL: getApiUrl() }));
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
    let stopped = false;
    let timer = 0;
    let busy = false;
    let again = false;
    let connected = false;
    let tried = false;

    const beat = async () => {
      if (stopped) return;
      if (busy) {
        again = true;
        return;
      }
      busy = true;
      clearTimeout(timer);
      let reachable = false;
      let offline = false;
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        offline = true;
      } else {
        try {
          if (watchSystemInfoRef.current) {
            const info = await apiJson("/api/info", {
              timeoutMs: REQUEST_TIMEOUT_MS,
              signal: controller.signal,
            });
            if (!stopped) setDeviceInfo(info);
          } else {
            const ping = await apiJson("/api/ping", {
              timeoutMs: REQUEST_TIMEOUT_MS,
              signal: controller.signal,
            });
            setRole(ping?.role);
          }
          reachable = true;
        } catch (err) {
          // 401 is handled where it is reported. Anything else that came
          // with a status is still an answer from the server.
          if (err?.status === 401) {
            busy = false;
            return;
          }
          reachable = Number(err?.status) > 0;
        }
      }
      if (stopped) return;
      if (reachable && !connected) {
        try {
          // What this person may do can have changed while the server was
          // away: a new password, or the owner changing a guest's role.
          const ping = await apiJson("/api/ping", { signal: controller.signal });
          setRole(ping?.role);
          applyConfig(await apiJson("/api/config", { signal: controller.signal }));
        } catch (err) {
          if (err?.status === 401) {
            busy = false;
            return;
          }
          reachable = false;
        }
      }
      if (stopped) return;
      connected = reachable;
      setConnectionSettled(true);
      setServerStatus(
        reachable ? "connected" : offline ? "offline" : tried ? "reconnecting" : "connecting"
      );
      tried = true;
      busy = false;
      const wait = !reachable ? RETRY_MS : watchSystemInfoRef.current ? INFO_MS : PING_MS;
      if (again) {
        again = false;
        beat();
        return;
      }
      timer = setTimeout(beat, wait);
    };

    // The network or the tab coming back is a reason to ask right away.
    const poke = () => {
      if (document.visibilityState === "hidden") return;
      beat();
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
   * Update the settings in this browser only.
   * Used for immediate UI updates, and for the module layout, which is
   * never sent to the server.
   * @param {Object} newConfig - The new configuration object (can be partial)
   */
  const updateLocalConfig = useCallback(
    (newConfig) => {
      if (Array.isArray(newConfig?.modules)) {
        rememberBrowserModules(newConfig.modules);
      }
      setConfig((prev) => ({ ...prev, ...newConfig, apiURL }));
    },
    [apiURL]
  );

  /**
   * Save settings on the server and show them here.
   * Answers true when the server has them, false when it refused or could
   * not be reached. The reason is shown as a notification.
   * @param {Object} newConfig - The settings to save (can be partial)
   */
  const saveConfigFromButton = useCallback(
    async (newConfig) => {
      updateLocalConfig(newConfig);
      // Modules stay in this browser, so a modules-only save is not sent.
      const forServer = configForDevice(newConfig);
      if (!forServer || Object.keys(forServer).length === 0) return true;
      try {
        applyConfig(
          await apiJson("/api/config", {
            method: "PUT",
            body: JSON.stringify(forServer),
          })
        );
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
    [applyConfig, updateLocalConfig]
  );

  /**
   * Read the settings and system info again.
   * Used when opening settings to show the latest state.
   */
  const refreshConfigFromDevice = useCallback(async () => {
    try {
      applyConfig(await apiJson("/api/config"));
      setDeviceInfo(await apiJson("/api/info"));
    } catch (err) {
      console.warn("⚙️ Could not refresh the settings:", err?.message || err);
    }
  }, [applyConfig]);

  const modulesWantInfo = (config?.modules || []).some(
    (mod) => mod.type === "systemInfo"
  );
  const wantInfo = modulesWantInfo || settingsWantInfo;
  watchSystemInfoRef.current = wantInfo;

  // Something started showing system info. Fetch it now, not at the next beat.
  useEffect(() => {
    if (wantInfo) pokeRef.current?.();
  }, [wantInfo]);

  // Login is the next step when a token is required, so that is not "starting".
  const starting = !connectionSettled && (!authChecked || authenticated);
  const connectionLost = !serverOnline && !starting;
  const playing = mediaPlaying(musicPlaybackState, videoPlaybackState);
  const paused = mediaPaused(musicPlaybackState, videoPlaybackState);

  return (
    <ThemeColorsProvider>
      <Box
        sx={{
          height: "100dvh",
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
        data-app-chrome=""
        disableGutters
        maxWidth={false}
        sx={{
          fontFamily: (theme) => theme.typography.headerFontFamily,
          backgroundColor: connectionLost
            ? "error.main"
            : starting
            ? "secondary.light"
            : paused
            ? "activity.paused"
            : playing
            ? "activity.main"
            : "secondary.light",
          color: connectionLost || (!starting && (playing || paused)) ? "white" : "primary.main",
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
          // Above an open view on a wider screen, as the toolbar is.
          zIndex: { xs: 1000, sm: 1305 },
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
        <span
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
            maxWidth: "100%",
            overflow: "hidden",
            whiteSpace: "nowrap",
            padding: "2px 4px",
          }}
        >
          <span
            style={{
              overflow: "hidden",
              textOverflow: "ellipsis",
            }}
          >
            {bannerTitle(config?.deviceName || "Living Room Cloud")}
          </span>
          <CloudCircleIcon sx={{ fontSize: "1.15em", flexShrink: 0 }} />
        </span>
      </Container>

      <MusicPlayerProvider
        deviceOnline={serverOnline}
        globalConfig={config}
        onMusicPlaybackChange={setMusicPlaybackState}
      >
        {/* Settings Button Bar */}
        <Suspense fallback={null}>
          <SettingsButtonBar
            config={config}
            deviceOnline={serverOnline}
            serverStatus={serverStatus}
            saveConfig={updateLocalConfig}
            saveConfigToDevice={saveConfigFromButton}
            onRefreshConfig={refreshConfigFromDevice}
            onSystemInfoWatch={onSystemInfoWatch}
            deviceInfo={deviceInfo}
            musicPlayback={musicPlaybackState}
            videoPlayback={videoPlaybackState}
          />
        </Suspense>

        <Container
          className="dashboard-scroll"
          maxWidth={false}
          disableGutters
          sx={{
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
              config={config}
              saveConfig={updateLocalConfig}
              saveConfigToDevice={saveConfigFromButton}
              deviceOnline={serverOnline}
              deviceInfo={deviceInfo}
              onVideoPlaybackChange={setVideoPlaybackState}
            />
          </Suspense>
        </Container>
        {/* The remote for the screen plugged into the device. It shows on
            every dashboard while something plays there. */}
        {authenticated && authChecked && (
          <Suspense fallback={null}>
            <TvRemote />
            {/* The same remote on a phone's lock screen. */}
            <TvLockScreen localPlaying={playing} />
          </Suspense>
        )}
      </MusicPlayerProvider>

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
