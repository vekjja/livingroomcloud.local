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

const DEFAULT_MODULES = [];

const TOOLBAR_HOME_KEY = "livingroom.toolbarHome";
const TOOLBAR_TYPES = new Set([
  "musicPlayer",
  "moviePlayer",
  "videoCatalog",
  "torrentDownloads",
  "videoConversions",
]);

// Music, the library, downloads, and conversions live on the toolbar. Move
// those cards off an existing dashboard once so their buttons show.
function withToolbarHome(modules) {
  let done = false;
  try {
    done = localStorage.getItem(TOOLBAR_HOME_KEY) === "1";
  } catch {
    done = false;
  }
  if (done) return modules;
  try {
    localStorage.setItem(TOOLBAR_HOME_KEY, "1");
  } catch {
    // The filtered list is still returned for this session.
  }
  return modules.filter((module) => !TOOLBAR_TYPES.has(module.type));
}

function withLibraryName(modules) {
  if (!modules.some((module) => module.type === "videoCatalog" && module.name === "Video Catalog")) {
    return modules;
  }
  return modules.map((module) =>
    module.type === "videoCatalog" && module.name === "Video Catalog"
      ? { ...module, name: "Video Library" }
      : module
  );
}

function withSystem(modules) {
  const hasOld = modules.some(
    (module) => module.type === "systemInfo" && module.info !== "system"
  );
  if (!hasOld) return modules;
  const hasSystem = modules.some(
    (module) => module.type === "systemInfo" && module.info === "system"
  );
  let converted = false;
  return modules.flatMap((module) => {
    if (module.type !== "systemInfo" || module.info === "system") return [module];
    if (hasSystem || converted) return [];
    converted = true;
    return [{ ...module, info: "system", name: "System" }];
  });
}

export function readBrowserModules() {
  const stored = readJson(MODULES_KEY);
  return stored && Array.isArray(stored.modules) ? stored.modules : null;
}

export function rememberBrowserModules(modules) {
  writeJson(MODULES_KEY, { modules: Array.isArray(modules) ? modules : [] });
}

// A browser with nothing saved starts with an empty dashboard. Toolbar
// buttons open music, the library, downloads, and conversions.
export function adoptBrowserModules() {
  const stored = readBrowserModules();
  if (stored) {
    const modules = withToolbarHome(withLibraryName(withSystem(stored)));
    if (modules !== stored) rememberBrowserModules(modules);
    return modules;
  }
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
