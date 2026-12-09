/**
 * The settings: who this device is, with restarting and shutting down, then
 * its Network, Storage, Appearance, Security, and About tabs. It is the
 * content of the Settings window.
 */

import React, { useRef, useState } from "react";
import {
  Box,
  Button,
  ButtonBase,
  InputBase,
  Skeleton,
  Tab,
  Tabs,
  Typography,
} from "@mui/material";
import { alpha } from "@mui/material/styles";
import EditRoundedIcon from "@mui/icons-material/EditRounded";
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
import CreditsCard from "./CreditsCard";
import AuthInfoCard from "./AuthInfoCard";
import WifiCard from "./WifiCard";
import RemoteAccessCard from "./RemoteAccessCard";
import StorageCard from "./StorageCard";
import CustomizationCard from "./CustomizationCard";
import UpdatePanel from "../update/UpdatePanel";
import { useSessionState } from "../modules/moduleSession";
import { pillSx } from "../common/controls";
import { deviceNameOf, netNameOf } from "../common/DeviceName";
import Logo from "../common/Logo";
import Prompt from "../common/Prompt";
import { MUTED } from "../../theme/colors";
import { apiJson } from "../../utils/api";
import { clearAuthToken } from "../../utils/auth";
import { formatUptime } from "../../utils/format";
import { notify } from "../../utils/notify";
import { useIsAdmin } from "../../utils/access";
import { usePoll } from "../../utils/live";
import { fetchRemote } from "../../utils/remote";

const TABS = [
  { value: "network", label: "Network", icon: <WifiRoundedIcon /> },
  { value: "storage", label: "Storage", icon: <StorageRoundedIcon /> },
  { value: "appearance", label: "Appearance", icon: <PaletteOutlinedIcon /> },
  { value: "security", label: "Security", icon: <LockOutlinedIcon /> },
  { value: "about", label: "About", icon: <InfoOutlinedIcon /> },
];

const actionSx = { ...pillSx, borderColor: "rgba(255,255,255,0.25)", color: "text.primary" };

const NAME_SX = { fontSize: "1.25rem", fontWeight: 700, lineHeight: 1.2 };

// The hidden copy of the text makes the field as wide as what is in it.
const growSx = { display: "inline-grid", minWidth: 0, maxWidth: "100%", verticalAlign: "bottom", "& > *": { gridArea: "1 / 1" } };

// NameField is the name at the top of Settings. An admin presses it to rename
// the device, while remote access is off: livingroom.cloud checks a new name
// as remote access is turned on. Enter or leaving the field keeps the new name,
// and Escape puts the old one back. `draft` is what is typed, or null.
function NameField({ name, draft, setDraft, locked, onRename }) {
  const keep = useRef(true);
  const shown = (
    <Typography component="span" noWrap sx={{ ...NAME_SX, minWidth: 0 }}>
      {name}
    </Typography>
  );
  if (!onRename) return shown;

  const finish = () => {
    const next = draft.replace(/\s+/g, " ").trim();
    setDraft(null);
    if (keep.current && next && next !== name) onRename(next);
  };

  if (draft !== null) {
    return (
      <Box component="span" sx={{ ...growSx, ...NAME_SX }}>
        <Box component="span" aria-hidden="true" sx={{ visibility: "hidden", whiteSpace: "pre", overflow: "hidden", pr: "2px" }}>
          {draft || " "}
        </Box>
        <InputBase
          autoFocus
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onFocus={(event) => event.target.select()}
          onBlur={finish}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === "Escape") {
              keep.current = event.key === "Enter";
              event.currentTarget.blur();
            }
          }}
          inputProps={{ maxLength: 40, "aria-label": "Device name", enterKeyHint: "done", spellCheck: false }}
          // With no width of its own, it takes the width of the copy.
          sx={(theme) => ({
            font: "inherit",
            color: "inherit",
            width: 0,
            minWidth: "100%",
            "& input": { p: 0, width: "100%", height: "auto", boxShadow: `0 2px 0 ${theme.palette.primary.main}` },
          })}
        />
      </Box>
    );
  }

  return (
    <ButtonBase
      onClick={() => {
        if (locked) {
          notify(`Turn remote access off under Security to rename ${name}. The new name is checked with livingroom.cloud when you turn it back on.`, {
            title: "Remote access is on",
          });
          return;
        }
        keep.current = true;
        setDraft(name);
      }}
      aria-label={`Rename ${name}`}
      title={locked ? "Turn remote access off to rename" : "Rename"}
      sx={{
        gap: 0.75,
        minWidth: 0,
        maxWidth: "100%",
        mx: -0.75,
        px: 0.75,
        borderRadius: 1.5,
        textAlign: "left",
        "&:hover, &.Mui-focusVisible": { bgcolor: "rgba(255,255,255,0.06)" },
        "&:hover .rename, &.Mui-focusVisible .rename": { opacity: 1 },
      }}
    >
      {shown}
      <EditRoundedIcon className="rename" sx={{ fontSize: 16, color: MUTED, opacity: locked ? 0.35 : 0.6, transition: "opacity 120ms ease", flexShrink: 0 }} />
    </ButtonBase>
  );
}

// renameNote says, while a new name is typed, what the device will be called
// on the home network, and that the address it has now stops working there.
function renameNote(draft, mdns) {
  const next = `${netNameOf(draft)}.local`;
  if (!mdns || mdns === next) return `On your network it is ${next}`;
  return `On your network it becomes ${next}, and ${mdns} stops working`;
}

function Identity({ deviceInfo, config, locked, onRename, onRestart, onShutdown, onLogout }) {
  const [draft, setDraft] = useState(null);
  const name = deviceNameOf(config);
  const uptime = formatUptime(deviceInfo?.uptime);
  const mdns = deviceInfo?.mdns || "";
  const address = mdns || deviceInfo?.ip || "";
  const version = deviceInfo?.version ? `Version ${deviceInfo.version}` : "";

  // A page that was opened at the old name at home has to be opened at the
  // new one: the old one stops answering.
  const rename = async (next) => {
    if (!(await onRename(next))) return;
    const moved = `${netNameOf(next)}.local`;
    if (mdns && moved !== mdns && window.location.hostname === mdns) {
      const port = window.location.port ? `:${window.location.port}` : "";
      notify(`${next} is at ${moved} on your network now. Bookmarks to ${mdns} stop working, and you sign in again there.`, {
        title: "A new address at home",
        duration: 30000,
        action: { label: "Open", onClick: () => window.location.assign(`${window.location.protocol}//${moved}${port}/`) },
      });
    }
  };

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
        })}
      >
        <Logo sx={{ fontSize: 40 }} />
      </Box>
      <Box sx={{ minWidth: 0, flex: "1 1 200px" }}>
        <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
          <NameField name={name} draft={draft} setDraft={setDraft} locked={locked} onRename={onRename ? rename : undefined} />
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
        <Typography sx={{ fontSize: "0.8125rem", color: draft !== null ? "primary.main" : MUTED, mt: 0.5 }}>
          {draft !== null ? renameNote(draft, mdns) : [address, uptime ? `Up ${uptime}` : "", version].filter(Boolean).join(" · ")}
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
    icon: RestartAltRoundedIcon,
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
    icon: PowerSettingsNewRoundedIcon,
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
  const power = POWER[action] || POWER.restart;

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
    <Prompt
      open={Boolean(action)}
      danger
      icon={power.icon}
      title={power.title}
      detail={power.detail(name)}
      onClose={onClose}
      go={power.button}
      onGo={go}
    />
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
  // The name only changes while remote access is off.
  const [remote, setRemote] = useState(null);
  usePoll(fetchRemote, { every: 10000, enabled: isAdmin, onData: setRemote });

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
        locked={Boolean(remote?.enabled)}
        onRename={isAdmin ? (deviceName) => saveConfigToDevice({ deviceName }) : undefined}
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
          <CreditsCard />
        </>
      ) : null}
      <PowerDialog action={power} name={deviceNameOf(config)} onClose={() => setPower("")} />
    </>
  );
}
