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
  { type: "moviePlayer", name: "Video Player", videoDir: "/Videos", key: 2 },
  { type: "videoCatalog", name: "Video Library", videoDir: "/Videos", key: 3 },
];

const CATALOG_SPLIT_KEY = "livingroom.videoCatalogSplit";

function withCatalog(modules) {
  if (modules.some((module) => module.type === "videoCatalog")) {
    try {
      localStorage.setItem(CATALOG_SPLIT_KEY, "1");
    } catch {
      // The catalog is already in the list.
    }
    return modules;
  }
  let already = false;
  try {
    already = localStorage.getItem(CATALOG_SPLIT_KEY) === "1";
  } catch {
    already = false;
  }
  if (already) return modules;
  const player = modules.find((module) => module.type === "moviePlayer");
  const maxKey = modules.reduce(
    (max, module) => Math.max(max, typeof module.key === "number" ? module.key : -1),
    -1
  );
  try {
    localStorage.setItem(CATALOG_SPLIT_KEY, "1");
  } catch {
    // The added module is still remembered with the list below.
  }
  return [
    ...modules,
    {
      type: "videoCatalog",
      name: "Video Library",
      videoDir: player?.videoDir || "/Videos",
      key: maxKey + 1,
    },
  ];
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

// A browser with nothing saved starts with Music, the video player, and the
// catalog. After that, the browser copy wins. An existing board gets the
// catalog once, so removing it later stays removed.
export function adoptBrowserModules() {
  const stored = readBrowserModules();
  if (stored) {
    const modules = withLibraryName(withSystem(withCatalog(stored)));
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
