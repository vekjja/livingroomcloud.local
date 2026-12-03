import React, {
  useState,
  useEffect,
  useCallback,
  useRef,
  useMemo,
  Suspense,
  lazy,
} from "react";
import { ThemeColorsProvider } from "./theme/themeColors";
import Box from "@mui/material/Box";
import Container from "@mui/material/Container";
import LinearProgress from "@mui/material/LinearProgress";
import CloudCircleIcon from "@mui/icons-material/CloudCircle";
import { bannerTitle } from "./utils/format";
import { getApiUrl, buildWebSocketUrl } from "./utils/api";
import { getAuthToken, clearAuthToken } from "./utils/auth";
import { createSocketSession } from "./utils/socketSession";
import {
  configForDevice,
  rememberBrowserModules,
  withBrowserModules,
} from "./components/modules/moduleLayout";
import { MusicPlayerProvider } from "./components/modules/music/MusicPlayerHost";
import Notifications from "./components/common/Notifications";

// A .local name can stall on its IPv6 lookup. Once the server reports its
// address, later connections use that and can fail fast.
const DEVICE_ADDRESS_KEY = "livingroom.deviceAddress";
const NAME_CONNECT_TIMEOUT_MS = 8000;
const ADDRESS_CONNECT_TIMEOUT_MS = 2000;
// How long the page may sit at "starting" before a missing connection is
// shown as lost. Longer than one connect attempt by name.
const STARTUP_GRACE_MS = 12000;

function isDeviceIpv4(value) {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(value || "");
  if (!match) return false;
  if (value === "0.0.0.0") return false;
  return match.slice(1).every((part) => Number(part) <= 255);
}

function readDeviceAddress() {
  try {
    const saved = sessionStorage.getItem(DEVICE_ADDRESS_KEY);
    return isDeviceIpv4(saved) ? saved : "";
  } catch {
    return "";
  }
}

function writeDeviceAddress(address) {
  try {
    if (address) sessionStorage.setItem(DEVICE_ADDRESS_KEY, address);
    else sessionStorage.removeItem(DEVICE_ADDRESS_KEY);
  } catch {
    // Private mode can reject storage. The in-memory address still works.
  }
}

function socketUrlForAddress(url, address) {
  if (!url || !isDeviceIpv4(address)) return url;
  const parsed = new URL(url);
  parsed.hostname = address;
  return parsed.toString();
}

// Lazy-load heavier UI chunks so first paint is faster
const Modules = lazy(() => import("./components/modules/Modules"));
const Login = lazy(() => import("./components/auth/Login"));
const SettingsButtonBar = lazy(() => import("./components/toolbar/SettingsButtonBar"));
const UpdatePrompt = lazy(() => import("./components/update/UpdatePrompt"));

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
  const [localConfig, setLocalConfig] = useState(null);
  const [saving] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);
  const [checkingAuth, setCheckingAuth] = useState(false);
  const [networkEnabled, setNetworkEnabled] = useState(false);
  const [authChecked, setAuthChecked] = useState(false);
  const controlWsRef = useRef(null);
  const watchSystemInfoRef = useRef(false);
  const wasWatchingSystemInfo = useRef(false);
  const [settingsWantInfo, setSettingsWantInfo] = useState(false);
  const onSystemInfoWatch = useCallback((open) => {
    setSettingsWantInfo(Boolean(open));
  }, []);
  const controlSessionRef = useRef(null);
  const logsFetchRef = useRef({
    inProgress: false,
    expectOffset: null,
    buffer: "",
    chunks: 0,
    maxBytes: 0,
    tailBytes: 0,
  });
  const [controlStatus, setControlStatus] = useState("disconnected");
  const controlConnected = controlStatus === "connected";
  // Nothing has been tried when the page opens, so "not connected" is not a
  // failure yet. The banner turns red once the first attempt has an answer.
  const [connectionSettled, setConnectionSettled] = useState(false);
  useEffect(() => {
    if (connectionSettled) return undefined;
    // An unreachable device can leave the first attempt hanging. Past this,
    // call it what it is.
    const timer = setTimeout(() => setConnectionSettled(true), STARTUP_GRACE_MS);
    return () => clearTimeout(timer);
  }, [connectionSettled]);
  const [cloudDeviceConfig, setCloudDeviceConfig] = useState(null);
  const [cloudDeviceInfo, setCloudDeviceInfo] = useState(null);
  const [cloudLogs, setCloudLogs] = useState("");
  const [cloudLogsError, setCloudLogsError] = useState("");
  // Music player state for banner color
  const [musicPlaybackState, setMusicPlaybackState] = useState({
    isPlaying: false,
    isPaused: false,
  });
  const [videoPlaybackState, setVideoPlaybackState] = useState({
    isPlaying: false,
    isPaused: false,
  });
  // Use a ref to track music state in the connection check interval
  // This avoids recreating the WebSocket when music state changes
  const musicPlaybackStateRef = useRef(musicPlaybackState);

  // Keep ref in sync with state
  useEffect(() => {
    musicPlaybackStateRef.current = musicPlaybackState;
  }, [musicPlaybackState]);

  useEffect(() => {
    const name =
      localConfig?.deviceName || config?.deviceName || "Living Room Cloud";
    document.title = name;
  }, [localConfig, config]);

  const apiURL = getApiUrl();
  const headerRef = useRef(null);
  const pendingCommandsRef = useRef(new Map()); // Map of cmd -> {resolve, reject, timeout}
  // Replies are matched by command name, so only one command can be in
  // flight. Music and movies both list files on connect; queue them.
  const commandQueueRef = useRef(Promise.resolve());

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
  // starts hitting device endpoints / websockets before the UI is visible.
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

  // Determine whether auth is required (and whether we already have a token).
  // We intentionally probe /api/auth/login since it is excluded from auth.
  useEffect(() => {
    if (!networkEnabled) return;

    let cancelled = false;

    const bootstrapAuth = async () => {
      setCheckingAuth(true);
      try {
        const existing = getAuthToken();
        if (existing && existing !== "null" && existing !== "undefined") {
          if (!cancelled) {
            setAuthenticated(true);
            setAuthChecked(true);
            setCheckingAuth(false);
          }
          return;
        }

        // Probe: if auth is disabled, this returns 200 with token:""
        // If auth is enabled, this returns 401.
        const resp = await fetch(`${apiURL}/api/auth/login`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ username: "", password: "" }),
        });

        if (cancelled) return;

        if (resp.ok) {
          // Auth disabled → allow access without storing a token.
          setAuthenticated(true);
        } else if (resp.status === 401) {
          // Auth enabled → require Login modal.
          setAuthenticated(false);
        } else {
          // Unexpected response; don't hard-block the UI.
          setAuthenticated(true);
        }
        setAuthChecked(true);
        setCheckingAuth(false);
      } catch (err) {
        // If we're offline / device not reachable, don't trap the UI in login.
        if (!cancelled) {
          console.warn("🔑 Auth bootstrap failed:", err);
          setAuthenticated(true);
          setAuthChecked(true);
          setCheckingAuth(false);
        }
      }
    };

    bootstrapAuth();
    return () => {
      cancelled = true;
    };
  }, [networkEnabled, apiURL]);

  // Direct connection to control WebSocket
  const controlWsUrl = useMemo(() => {
    // Use local WebSocket connection
    if (process.env.REACT_APP_API_HOST) {
      return buildWebSocketUrl("/ws/control", process.env.REACT_APP_API_HOST);
    }
    return buildWebSocketUrl("/ws/control");
    // Recompute when auth state changes so the URL picks up ?token=...
    // (buildWebSocketUrl reads the token from storage).
  }, [authenticated]);

  // Once boot phase is complete, keep the control socket up.
  // Reconnects use backoff, pause while the browser is offline, and retry
  // as soon as the network or the tab comes back. A bad token (close 1008)
  // stops the loop and asks for login. A dropped network (1006) does not.
  useEffect(() => {
    if (!networkEnabled) return;
    if (!authenticated) return;
    if (!controlWsUrl) return;

    const rejectPending = (reason) => {
      for (const [, pending] of pendingCommandsRef.current.entries()) {
        clearTimeout(pending.timeout);
        pending.reject(new Error(reason));
      }
      pendingCommandsRef.current.clear();
    };

    const handleControlMessage = (evt, ws) => {
      let msg;
      try {
        msg = JSON.parse(evt?.data || "{}");
      } catch {
        return;
      }

      if (msg?.cmd === "get_config" && msg?.config) {
        const nextConfig = withBrowserModules(msg.config);
        setConfig(nextConfig);
        setLocalConfig(nextConfig);
        setCloudDeviceConfig(nextConfig);
      }
      if (msg?.cmd === "get_info" && msg?.info) {
        setCloudDeviceInfo(msg.info);
        if (isDeviceIpv4(msg.info.ip)) rememberAddress(msg.info.ip);
      }
      if (msg?.cmd && pendingCommandsRef.current.has(msg.cmd)) {
        const pending = pendingCommandsRef.current.get(msg.cmd);
        clearTimeout(pending.timeout);
        pendingCommandsRef.current.delete(msg.cmd);
        if (msg.ok === false) {
          pending.reject(new Error(msg.error || "Command failed"));
        } else {
          pending.resolve(msg);
        }
        return;
      }

      if (msg?.cmd === "get_logs") {
        if (msg?.ok === false) {
          setCloudLogsError(msg?.error || "get_logs_failed");
          logsFetchRef.current.inProgress = false;
          logsFetchRef.current.expectOffset = null;
          logsFetchRef.current.buffer = "";
          logsFetchRef.current.chunks = 0;
        } else {
          setCloudLogsError("");
        }
        if (typeof msg?.logs === "string") {
          const lf = logsFetchRef.current;
          if (!lf.inProgress) {
            setCloudLogs(msg.logs);
          } else {
            const off = Number.isFinite(msg?.offset) ? Number(msg.offset) : null;
            if (lf.expectOffset !== null && off !== lf.expectOffset) {
              return;
            }

            lf.buffer += msg.logs;
            lf.chunks += 1;
            lf.expectOffset = Number.isFinite(msg?.next) ? Number(msg.next) : null;

            if (msg?.eof || lf.chunks % 4 === 0) {
              setCloudLogs(lf.buffer);
            }

            if (!msg?.eof && lf.expectOffset !== null) {
              try {
                ws.send(
                  JSON.stringify({
                    cmd: "get_logs",
                    offset: lf.expectOffset,
                    maxBytes: lf.maxBytes,
                    tailBytes: lf.tailBytes,
                  })
                );
              } catch {
                lf.inProgress = false;
              }
            } else {
              lf.inProgress = false;
              lf.expectOffset = null;
            }
          }
        }
      }
    };

    let infoBeat = 0;
    let deviceAddress = readDeviceAddress();
    let usedDeviceAddress = false;
    let opened = false;

    const rememberAddress = (ip) => {
      if (!isDeviceIpv4(ip) || ip === deviceAddress) return;
      deviceAddress = ip;
      writeDeviceAddress(ip);
    };

    const forgetAddress = () => {
      deviceAddress = "";
      usedDeviceAddress = false;
      writeDeviceAddress("");
    };

    console.log(
      "🔌 Connecting control socket:",
      controlWsUrl
    );

    const session = createSocketSession({
      getUrl: () => {
        // A saved address that never opened is stale. Fall back to the name.
        if (usedDeviceAddress && !opened) forgetAddress();
        opened = false;
        if (deviceAddress) {
          usedDeviceAddress = true;
          return socketUrlForAddress(controlWsUrl, deviceAddress);
        }
        usedDeviceAddress = false;
        return controlWsUrl;
      },
      binary: true,
      heartbeatMs: 1000,
      // A busy stream or upload can delay a reply. Stay connected through
      // three missed heartbeats, then drop without waiting on the browser
      // to finish closing a dead socket.
      heartbeatTimeoutMs: 1500,
      maxMissedHeartbeats: 3,
      // The name lookup stalls on IPv6 for about five seconds. An address
      // we already learned connects immediately, so that attempt can fail fast.
      connectTimeoutMs: () =>
        deviceAddress ? ADDRESS_CONNECT_TIMEOUT_MS : NAME_CONNECT_TIMEOUT_MS,
      heartbeat: () => {
        infoBeat += 1;
        // CPU, memory, and storage only move while a module or the system
        // settings are actually showing them.
        if (infoBeat % 2 === 0 && watchSystemInfoRef.current) {
          const socket = controlWsRef.current;
          if (socket && socket.readyState === WebSocket.OPEN) {
            try {
              socket.send(JSON.stringify({ cmd: "get_info" }));
            } catch {
              // ignore
            }
          }
        }
        return JSON.stringify({ cmd: "ping" });
      },
      onSocket: (ws) => {
        ws.sendCommand = (cmd, timeoutMs = 10000) => {
          const run = () =>
            new Promise((resolve, reject) => {
              if (ws.readyState !== WebSocket.OPEN) {
                reject(new Error("WebSocket not connected"));
                return;
              }

              const timeout = setTimeout(() => {
                pendingCommandsRef.current.delete(cmd.cmd);
                reject(new Error("Command timeout"));
              }, timeoutMs);

              pendingCommandsRef.current.set(cmd.cmd, {
                resolve,
                reject,
                timeout,
              });
              try {
                ws.send(JSON.stringify(cmd));
              } catch (error) {
                clearTimeout(timeout);
                pendingCommandsRef.current.delete(cmd.cmd);
                reject(error);
              }
            });
          const queued = commandQueueRef.current.then(run, run);
          commandQueueRef.current = queued.then(
            () => {},
            () => {}
          );
          return queued;
        };
        controlWsRef.current = ws;
      },
      onStatus: (status) => {
        const down =
          status === "disconnected" ||
          status === "offline" ||
          status === "error" ||
          status === "auth";
        if (down) {
          controlWsRef.current = null;
        }
        // "disconnected" is this session being torn down, not an answer.
        if (status !== "connecting" && status !== "disconnected") {
          setConnectionSettled(true);
        }
        setControlStatus(status);
      },
      onOpen: (ws) => {
        opened = true;
        console.log("🔌 Control socket connected");
        try {
          ws.send(JSON.stringify({ cmd: "ping" }));
          ws.send(JSON.stringify({ cmd: "get_config" }));
          if (watchSystemInfoRef.current) {
            ws.send(JSON.stringify({ cmd: "get_info" }));
          }
        } catch {
          // ignore
        }
      },
      onMessage: handleControlMessage,
      onClose: (evt) => {
        console.log("🔌 Control socket closed, code:", evt?.code);
        controlWsRef.current = null;
        logsFetchRef.current.inProgress = false;
        rejectPending("WebSocket closed");
      },
      onAuthFailure: () => {
        console.warn(
          "🔑 Control socket rejected the token. Requiring login."
        );
        clearAuthToken();
        setAuthenticated(false);
        setAuthChecked(true);
      },
    });

    controlSessionRef.current = session;
    session.start();

    return () => {
      session.dispose();
      if (controlSessionRef.current === session) {
        controlSessionRef.current = null;
      }
      controlWsRef.current = null;
      rejectPending("WebSocket closed");
    };
  }, [networkEnabled, authenticated, controlWsUrl]);

  const handleLoginSuccess = () => {
    // Login component stores the token; now allow WS connection.
    setAuthenticated(true);
    setAuthChecked(true);
    setCheckingAuth(false);
  };

  /**
   * Update local config only (no device API calls)
   * Used for immediate UI updates before saving to device
   * @param {Object} newConfig - The new configuration object (can be partial)
   */
  const updateLocalConfig = (newConfig) => {
    if (Array.isArray(newConfig?.modules)) {
      rememberBrowserModules(newConfig.modules);
    }
    setLocalConfig((prevConfig) => ({ ...prevConfig, ...newConfig, apiURL }));
    // If we're operating from a tunneled device config, keep it in sync for
    // immediate UI updates.
    setCloudDeviceConfig((prev) => (prev ? { ...prev, ...newConfig } : prev));
  };

  /**
   * Save configuration to device and update local state
   * Used by buttons and components that need to persist changes
   * Includes timeout handling and offline detection
   * @param {Object} newConfig - The new configuration to save
   */
  const saveConfigFromButton = useCallback(
    (newConfig) => {
      // One mode: send config over control WS (no HTTP config endpoint).
      // Modules stay in this browser, so a modules-only save is not sent.
      if (Array.isArray(newConfig?.modules)) {
        rememberBrowserModules(newConfig.modules);
      }
      const forDevice = configForDevice(newConfig);
      setLocalConfig((prevConfig) => ({
        ...prevConfig,
        ...newConfig,
        apiURL,
      }));
      setCloudDeviceConfig((prev) => (prev ? { ...prev, ...newConfig } : prev));

      if (!forDevice || Object.keys(forDevice).length === 0) {
        return Promise.resolve(true);
      }

      const ws = controlWsRef.current;
      if (!ws || ws.readyState !== 1) {
        console.warn("⚙️ Control socket not connected; config saved locally only.");
        return Promise.resolve(null);
      }
      try {
        ws.send(JSON.stringify({ cmd: "set_config", config: forDevice }));
        setTimeout(() => {
          try {
            ws.send(JSON.stringify({ cmd: "get_config" }));
            if (watchSystemInfoRef.current) {
              ws.send(JSON.stringify({ cmd: "get_info" }));
            }
          } catch {
            // ignore
          }
        }, 750);
        return Promise.resolve(true);
      } catch (e) {
        console.warn("⚙️ Failed to send set_config over the control socket:", e);
        return Promise.resolve(false);
      }
    },
    [apiURL]
  );

  /**
   * Refresh config and info from device
   * Used when opening settings to get latest state
   */
  const refreshConfigFromDevice = useCallback(() => {
    const ws = controlWsRef.current;
    if (!ws || ws.readyState !== 1) {
      console.warn("⚙️ Control socket not connected; cannot refresh config.");
      return;
    }
    try {
      console.log("📡 Refreshing config and info from device...");
      ws.send(JSON.stringify({ cmd: "get_config" }));
      ws.send(JSON.stringify({ cmd: "get_info" }));
    } catch (err) {
      console.error("📡 Error refreshing config from device:", err);
    }
  }, []);

  const effectiveConfig = cloudDeviceConfig || localConfig;
  const modulesWantInfo = (effectiveConfig?.modules || []).some(
    (mod) => mod.type === "systemInfo"
  );
  watchSystemInfoRef.current = modulesWantInfo || settingsWantInfo;

  useEffect(() => {
    const watching = modulesWantInfo || settingsWantInfo;
    if (watching && !wasWatchingSystemInfo.current) {
      const ws = controlWsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(JSON.stringify({ cmd: "get_info" }));
        } catch {
          // ignore
        }
      }
    }
    wasWatchingSystemInfo.current = watching;
  }, [modulesWantInfo, settingsWantInfo]);

  // Login is the next step when a token is required, so that is not "starting".
  const starting = !connectionSettled && (!authChecked || authenticated);
  const connectionLost = !controlConnected && !starting;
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
      {/* Show saving progress bar at the top when saving */}
      {saving && (
        <LinearProgress
          color="primary"
          sx={{
            position: "fixed",
            top: 0,
            left: 0,
            right: 0,
            zIndex: 1002,
          }}
        />
      )}

      {/* Show connection progress bar while we're determining auth/config */}
      {(checkingAuth || starting) && !saving && (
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
            {bannerTitle(
              localConfig?.["deviceName"] || config?.["deviceName"] || "Living Room Cloud"
            )}
          </span>
          <CloudCircleIcon sx={{ fontSize: "1.15em", flexShrink: 0 }} />
        </span>
      </Container>

      <MusicPlayerProvider
        deviceOnline={controlConnected}
        controlWs={controlWsRef.current}
        globalConfig={effectiveConfig}
        onMusicPlaybackChange={setMusicPlaybackState}
      >
        {/* Settings Button Bar */}
        <Suspense fallback={null}>
          <SettingsButtonBar
            config={effectiveConfig}
            deviceOnline={controlConnected}
            controlStatus={controlStatus}
            saveConfig={updateLocalConfig}
            saveConfigToDevice={saveConfigFromButton}
            onRefreshConfig={refreshConfigFromDevice}
            onSystemInfoWatch={onSystemInfoWatch}
            logsText={cloudLogs}
            logsError={cloudLogsError}
            onRequestLogs={() => {
              const ws = controlWsRef.current;
              if (!ws || ws.readyState !== 1) return;
              try {
                const lf = logsFetchRef.current;
                if (lf.inProgress) return;

                const tailBytes = 256 * 1024;
                const maxBytes = 8 * 1024;

                lf.inProgress = true;
                lf.expectOffset = null;
                lf.buffer = "";
                lf.chunks = 0;
                lf.maxBytes = maxBytes;
                lf.tailBytes = tailBytes;

                setCloudLogs("");
                setCloudLogsError("");

                ws.send(JSON.stringify({ cmd: "get_logs", tailBytes, maxBytes }));
              } catch {
                // ignore
              }
            }}
            controlConnected={controlConnected}
            deviceInfoOverride={cloudDeviceInfo}
            controlWs={controlWsRef.current}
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
          }}
        >
          <Suspense fallback={<LinearProgress color="inherit" />}>
            <Modules
              config={effectiveConfig}
              saveConfig={updateLocalConfig}
              saveConfigToDevice={saveConfigFromButton}
              deviceOnline={controlConnected}
              deviceInfo={cloudDeviceInfo}
              controlWs={controlWsRef.current}
              onVideoPlaybackChange={setVideoPlaybackState}
            />
          </Suspense>
        </Container>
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
