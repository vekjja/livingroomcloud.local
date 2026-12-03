import { withRememberedLayout } from "../modules/moduleLayout";
import { requestModuleToggle } from "../modules/moduleFocus";

export function hasDashboardModule(config, type, info) {
  return (config?.modules || []).some(
    (mod) => mod.type === type && (info == null || mod.info === info)
  );
}

// True while the card is on the dashboard and not minimized.
export function showsDashboardModule(config, type, info) {
  return (config?.modules || []).some(
    (mod) => mod.type === type && (info == null || mod.info === info) && !mod.minimized
  );
}

// A toolbar button opens its window until that card is on the dashboard.
// After that, the same button minimizes the card and brings it back.
export function activateDashboardModule(config, panel, type, info) {
  if (hasDashboardModule(config, type, info)) {
    panel?.close?.();
    requestModuleToggle({ type, info });
    return;
  }
  panel?.toggle?.();
}

export function addDashboardModule(config, module, saveConfig, saveConfigToDevice) {
  const existing = Array.isArray(config?.modules) ? config.modules : [];
  if (
    existing.some(
      (mod) => mod.type === module.type && (module.info == null || mod.info === module.info)
    )
  ) {
    return;
  }
  const key =
    existing.reduce((max, mod) => Math.max(max, typeof mod.key === "number" ? mod.key : -1), -1) +
    1;
  const next = { modules: [...existing, withRememberedLayout({ ...module, key })] };
  saveConfig?.(next);
  saveConfigToDevice?.(next);
}
