const MODULES_KEY = "livingroom.browserModules";
const LAYOUT_KEY = "livingroom.moduleLayout";

export function moduleLayoutKey(module) {
  if (!module?.type) return "";
  return module.info ? `${module.type}:${module.info}` : module.type;
}

function layoutFields(module) {
  if (!module || typeof module !== "object") return null;
  const saved = {};
  if (Number.isFinite(Number(module.x))) saved.x = Number(module.x);
  if (Number.isFinite(Number(module.y))) saved.y = Number(module.y);
  if (module.size) saved.size = module.size;
  if (Number(module.width) > 0) saved.width = Number(module.width);
  if (Number(module.height) > 0) saved.height = Number(module.height);
  if (typeof module.wide === "boolean") saved.wide = module.wide;
  return Object.keys(saved).length ? saved : null;
}

export function rememberModuleLayout(module) {
  const key = moduleLayoutKey(module);
  const fields = layoutFields(module);
  if (!key || !fields) return;
  const all = readJson(LAYOUT_KEY) || {};
  all[key] = fields;
  writeJson(LAYOUT_KEY, all);
}

export function withRememberedLayout(module) {
  const key = moduleLayoutKey(module);
  const saved = key ? layoutFields(readJson(LAYOUT_KEY)?.[key]) : null;
  if (!saved) return module;
  return { ...module, ...saved };
}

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

const EMPTY_DASHBOARD_KEY = "livingroom.emptyDashboard";
const TOOLBAR_HOME_KEY = "livingroom.toolbarHome";
const TOOLBAR_TYPES = new Set([
  "musicPlayer",
  "moviePlayer",
  "videoLibrary",
  "torrentDownloads",
  "videoConversions",
]);

// The first visit starts with a clear dashboard. Cards added after that stay.
function withEmptyDashboard(modules) {
  let done = false;
  try {
    done = localStorage.getItem(EMPTY_DASHBOARD_KEY) === "1";
  } catch {
    done = false;
  }
  if (done) return modules;
  try {
    localStorage.setItem(EMPTY_DASHBOARD_KEY, "1");
  } catch {
    // This session still opens with no cards.
  }
  return [];
}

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

function withVideoLibrary(modules) {
  const layouts = readJson(LAYOUT_KEY);
  if (layouts?.videoCatalog) {
    if (!layouts.videoLibrary) layouts.videoLibrary = layouts.videoCatalog;
    delete layouts.videoCatalog;
    writeJson(LAYOUT_KEY, layouts);
  }
  if (!modules.some((module) => module.type === "videoCatalog")) return modules;
  return modules.map((module) =>
    module.type === "videoCatalog"
      ? {
          ...module,
          type: "videoLibrary",
          name: module.name === "Video Catalog" ? "Video Library" : module.name,
        }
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
  const base = stored
    ? withToolbarHome(withVideoLibrary(withSystem(stored)))
    : DEFAULT_MODULES.map((module) => ({ ...module }));
  const modules = withEmptyDashboard(base);
  if (!stored || modules !== stored) rememberBrowserModules(modules);
  return modules;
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
