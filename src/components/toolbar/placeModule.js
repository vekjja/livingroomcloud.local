import { withRememberedLayout } from "../modules/moduleLayout";

export function hasDashboardModule(config, type, info) {
  return (config?.modules || []).some(
    (mod) => mod.type === type && (info == null || mod.info === info)
  );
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
