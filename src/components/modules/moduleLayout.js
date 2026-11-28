const MODULES_KEY = "livingroom.browserModules";

function readJson(key) {
  try {
    const parsed = JSON.parse(localStorage.getItem(key) || "null");
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function writeJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // The in-memory copy still applies for this session.
  }
}

const DEFAULT_MODULES = [
  { type: "musicPlayer", name: "Music", musicDir: "/Music", key: 1 },
  { type: "moviePlayer", name: "Videos", videoDir: "/Videos", key: 2 },
];

export function readBrowserModules() {
  const stored = readJson(MODULES_KEY);
  return stored && Array.isArray(stored.modules) ? stored.modules : null;
}

export function rememberBrowserModules(modules) {
  writeJson(MODULES_KEY, { modules: Array.isArray(modules) ? modules : [] });
}

// A browser with nothing saved starts with Music and Videos. After that, the
// browser copy wins.
export function adoptBrowserModules() {
  const stored = readBrowserModules();
  if (stored) return stored;
  const seeded = DEFAULT_MODULES.map((module) => ({ ...module }));
  rememberBrowserModules(seeded);
  return seeded;
}

export function withBrowserModules(config) {
  const modules = adoptBrowserModules();
  if (!config || config.modules === modules) return config;
  return { ...config, modules };
}

// Module list, placement, and card settings never go to the device.
export function configForDevice(config) {
  if (!config || typeof config !== "object" || !("modules" in config)) {
    return config;
  }
  const next = { ...config };
  delete next.modules;
  return next;
}
