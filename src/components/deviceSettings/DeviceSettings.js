/**
 * The settings: who this device is, with restarting and shutting down, then
 * its Network, Storage, Appearance, Security, and About tabs. It is the
 * content of the Settings window.
 */

import React, { useRef, useState } from "react";
import {
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Skeleton,
  Tab,
  Tabs,
  Typography,
} from "@mui/material";
import { alpha } from "@mui/material/styles";
import CloudCircleRoundedIcon from "@mui/icons-material/CloudCircleRounded";
import RouterRoundedIcon from "@mui/icons-material/RouterRounded";
import InfoOutlinedIcon from "@mui/icons-material/InfoOutlined";
import LockOutlinedIcon from "@mui/icons-material/LockOutlined";
import LogoutRoundedIcon from "@mui/icons-material/LogoutRounded";
import PaletteOutlinedIcon from "@mui/icons-material/PaletteOutlined";
import PowerSettingsNewRoundedIcon from "@mui/icons-material/PowerSettingsNewRounded";
import RestartAltRoundedIcon from "@mui/icons-material/RestartAltRounded";
import StorageRoundedIcon from "@mui/icons-material/StorageRounded";
import WifiRoundedIcon from "@mui/icons-material/WifiRounded";
import NetworkInfoCard from "./NetworkInfoCard";
import ChipInfoCard from "./ChipInfoCard";
import AuthInfoCard from "./AuthInfoCard";
import WifiCard from "./WifiCard";
import RemoteAccessCard from "./RemoteAccessCard";
import StorageCard from "./StorageCard";
import CustomizationCard from "./CustomizationCard";
import UpdatePanel from "../update/UpdatePanel";
import { useSessionState } from "../modules/moduleSession";
import { pillSx } from "../common/controls";
import { MUTED } from "../../theme/colors";
import { apiJson } from "../../utils/api";
import { clearAuthToken } from "../../utils/auth";
import { bannerTitle, formatUptime } from "../../utils/format";
import { notify } from "../../utils/notify";
import { useIsAdmin } from "../../utils/access";

const TABS = [
  { value: "network", label: "Network", icon: <WifiRoundedIcon /> },
  { value: "storage", label: "Storage", icon: <StorageRoundedIcon /> },
  { value: "appearance", label: "Appearance", icon: <PaletteOutlinedIcon /> },
  { value: "security", label: "Security", icon: <LockOutlinedIcon /> },
  { value: "about", label: "About", icon: <InfoOutlinedIcon /> },
];

const actionSx = { ...pillSx, borderColor: "rgba(255,255,255,0.25)", color: "text.primary" };

function Identity({ deviceInfo, config, onRestart, onShutdown, onLogout }) {
  const name = bannerTitle(config?.deviceName || "Living Room Cloud");
  const uptime = formatUptime(deviceInfo?.uptime);
  const address = deviceInfo?.mdns || deviceInfo?.ip || "";
  const version = deviceInfo?.version ? `Version ${deviceInfo.version}` : "";
  return (
    <Box
      sx={(theme) => ({
        position: "relative",
        overflow: "hidden",
        display: "flex",
        flexWrap: "wrap",
        alignItems: "center",
        gap: 2,
        p: 2,
        mb: 2,
        borderRadius: 2.5,
        background: `linear-gradient(135deg, ${alpha(theme.palette.primary.main, 0.16)} 0%, ${alpha(
          theme.palette.primary.main,
          0.03
        )} 60%, rgba(255,255,255,0.02) 100%)`,
        border: `1px solid ${alpha(theme.palette.primary.main, 0.2)}`,
      })}
    >
      <Box
        sx={(theme) => ({
          width: 56,
          height: 56,
          borderRadius: 2,
          flex: "0 0 auto",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          bgcolor: alpha(theme.palette.primary.main, 0.15),
          color: "primary.main",
          "& svg": { fontSize: 32 },
        })}
      >
        <RouterRoundedIcon />
      </Box>
      <Box sx={{ minWidth: 0, flex: "1 1 200px" }}>
        <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
          <Box sx={{ display: "inline-flex", alignItems: "center", gap: 0.75 }}>
            <Typography sx={{ fontSize: "1.25rem", fontWeight: 700, lineHeight: 1.2 }}>{name}</Typography>
            <CloudCircleRoundedIcon sx={{ fontSize: 24, color: "primary.main" }} />
          </Box>
          <Box
            component="span"
            sx={(theme) => ({
              display: "inline-flex",
              alignItems: "center",
              gap: 0.5,
              px: 1,
              height: 22,
              borderRadius: 11,
              fontSize: "0.6875rem",
              fontWeight: 700,
              color: "success.main",
              bgcolor: alpha(theme.palette.success.main, 0.14),
            })}
          >
            <Box component="span" sx={{ width: 6, height: 6, borderRadius: "50%", bgcolor: "currentColor" }} />
            Online
          </Box>
        </Box>
        <Typography sx={{ fontSize: "0.8125rem", color: MUTED, mt: 0.5 }}>
          {[address, uptime ? `Up ${uptime}` : "", version].filter(Boolean).join(" · ")}
        </Typography>
      </Box>
      <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1, flex: "0 1 auto" }}>
        {onRestart ? (
          <Button
            size="small"
            variant="outlined"
            startIcon={<RestartAltRoundedIcon />}
            onClick={onRestart}
            sx={actionSx}
          >
            Restart
          </Button>
        ) : null}
        {onShutdown ? (
          <Button
            size="small"
            variant="outlined"
            startIcon={<PowerSettingsNewRoundedIcon />}
            onClick={onShutdown}
            sx={actionSx}
          >
            Shut down
          </Button>
        ) : null}
        {onLogout ? (
          <Button
            size="small"
            variant="outlined"
            startIcon={<LogoutRoundedIcon />}
            onClick={onLogout}
            sx={actionSx}
          >
            Sign out
          </Button>
        ) : null}
      </Box>
    </Box>
  );
}

const firstUpper = (text) => text.charAt(0).toUpperCase() + text.slice(1);

// waitForRestart loads the page again once the device is back. It answers for
// a moment more, then goes away, then comes back, so one that has not been
// away yet has not restarted, unless it has been long enough that it must have.
function waitForRestart(name) {
  const started = Date.now();
  let wentAway = false;
  const check = async () => {
    let up = true;
    try {
      await apiJson("/api/ping", { timeoutMs: 3000, cache: "no-store" });
    } catch (err) {
      up = err.status === 401;
    }
    if (!up) wentAway = true;
    const waited = Date.now() - started;
    if (up && (wentAway || waited > 90000)) {
      window.location.reload();
      return;
    }
    if (waited > 5 * 60 * 1000) {
      notify(`${name} still isn't back after five minutes. Is it plugged in?`, { severity: "error", title: "Still restarting" });
      return;
    }
    setTimeout(check, 2000);
  };
  setTimeout(check, 3000);
}

const POWER = {
  restart: {
    title: "Restart?",
    button: "Restart",
    failed: "Could not restart",
    detail: (name) =>
      `${name} will take a quick nap and be back in about a minute. Playback, downloads and conversions pause until it wakes up.`,
    done: (name) => {
      notify(`${name} is restarting. This page will reload when it's back.`, { title: "Back in a minute", duration: 60000 });
      waitForRestart(name);
    },
  },
  shutdown: {
    title: "Shut down?",
    button: "Shut down",
    failed: "Could not shut down",
    detail: (name) =>
      `${name} will tidy up, save everything and power off. This dashboard can't wake it again, so when you want it back, unplug it and plug it in (or press the power button on a Pi 5).`,
    done: (name) =>
      notify(`${name} is shutting down. Give it half a minute before you unplug it. Good night!`, {
        title: "Shutting down",
        duration: 60000,
      }),
  },
};

// PowerDialog asks before the device restarts or shuts down. `action` is the
// name of one of POWER, or "" when there is nothing to ask.
function PowerDialog({ action, name, onClose }) {
  // The words stay while the dialog fades out.
  const shown = useRef(action);
  if (action) shown.current = action;
  const power = POWER[shown.current] || POWER.restart;

  const go = async () => {
    onClose();
    try {
      await apiJson(`/api/${action}`, { method: "POST", timeoutMs: 0 });
      power.done(name);
    } catch (err) {
      // The device answers before it goes down, so no answer means it was
      // never asked.
      const reason = err.status ? firstUpper(err.message) : `${name} did not answer. Check that it is on and connected.`;
      notify(reason, { severity: "error", title: power.failed });
    }
  };

  return (
    <Dialog open={Boolean(action)} onClose={onClose}>
      <DialogTitle>{power.title}</DialogTitle>
      <DialogContent>
        <Typography variant="body2">{power.detail(name)}</Typography>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button color="error" onClick={go}>
          {power.button}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

// The sign-in window comes up once the page is loaded without a token.
function signOut() {
  clearAuthToken();
  window.location.reload();
}

export default function DeviceSettings({ config, deviceInfo, saveConfigToDevice }) {
  const [power, setPower] = useState("");
  const [tab, setTab] = useSessionState("deviceSettings", "tab", "network");
  // A viewer may watch and listen. Of the settings, only the colors, which
  // are kept in this browser, are theirs to change.
  const isAdmin = useIsAdmin();
  const tabs = isAdmin ? TABS : TABS.filter((entry) => entry.value === "appearance");

  if (!deviceInfo || !config) {
    return (
      <Box sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
        <Skeleton variant="rounded" height={92} sx={{ borderRadius: 2.5 }} />
        <Skeleton variant="rounded" height={44} />
        <Skeleton variant="rounded" height={220} sx={{ borderRadius: 2 }} />
      </Box>
    );
  }

  const current = tabs.some((entry) => entry.value === tab) ? tab : tabs[0].value;

  return (
    <>
      <Identity
        deviceInfo={deviceInfo}
        config={config}
        onRestart={isAdmin ? () => setPower("restart") : undefined}
        onShutdown={isAdmin ? () => setPower("shutdown") : undefined}
        onLogout={config.auth?.enabled ? signOut : undefined}
      />
      <Tabs
        value={current}
        onChange={(_, value) => setTab(value)}
        variant="scrollable"
        scrollButtons={false}
        sx={{
          mb: 2.5,
          minHeight: 40,
          borderBottom: "1px solid rgba(255,255,255,0.08)",
          "& .MuiTab-root": {
            minHeight: 40,
            fontWeight: 600,
            fontSize: "0.875rem",
            color: MUTED,
            px: 1.5,
            minWidth: 0,
          },
          "& .MuiTab-root.Mui-selected": { color: "primary.main" },
          "& .MuiTab-iconWrapper": { fontSize: 18 },
        }}
      >
        {tabs.map((entry) => (
          <Tab key={entry.value} value={entry.value} label={entry.label} icon={entry.icon} iconPosition="start" />
        ))}
      </Tabs>

      {current === "network" ? (
        <>
          <WifiCard />
          <NetworkInfoCard deviceInfo={deviceInfo} config={config} />
        </>
      ) : null}
      {current === "storage" ? <StorageCard config={config} onSave={saveConfigToDevice} /> : null}
      {current === "appearance" ? <CustomizationCard /> : null}
      {current === "security" ? (
        <>
          <AuthInfoCard config={config} onSave={saveConfigToDevice} />
          <RemoteAccessCard />
        </>
      ) : null}
      {current === "about" ? (
        <>
          <UpdatePanel />
          <ChipInfoCard deviceInfo={deviceInfo} />
        </>
      ) : null}
      <PowerDialog action={power} name={config.deviceName || "Living Room Cloud"} onClose={() => setPower("")} />
    </>
  );
}
