/**
 * Updates for the app, for the system it stands on, and for the packages of
 * the operating system.
 * Shown in Settings under About, and inside the popup that announces a release.
 */

import React, { useState } from "react";
import { Box, Button, CircularProgress, LinearProgress, Typography } from "@mui/material";
import CloudDownloadRoundedIcon from "@mui/icons-material/CloudDownloadRounded";
import HandymanRoundedIcon from "@mui/icons-material/HandymanRounded";
import Inventory2RoundedIcon from "@mui/icons-material/Inventory2Rounded";
import { MUTED } from "../../theme/colors";
import { pillSx, primaryPillSx, scrollbarSx } from "../common/controls";
import { SettingsNote, SettingsRow, SettingsSection } from "../deviceSettings/settingsUi";
import { notify } from "../../utils/notify";
import {
  checkForUpdate,
  installUpdate,
  releaseNoteLines,
  startSystemUpdate,
  startSystemUpgrade,
  timeAgo,
  useUpdateStatus,
} from "../../utils/update";

const quietSx = { ...pillSx, borderColor: "rgba(255,255,255,0.25)", color: "text.primary" };

const INSTALL_STEPS = {
  downloading: "Downloading",
  verifying: "Checking the download",
  installing: "Installing",
  restarting: "Restarting",
};

const UPGRADE_STEPS = {
  downloading: "Fetching the upgrade",
  installing: "Upgrading the system",
};

const SYSTEM_STEPS = {
  refreshing: "Looking for package updates",
  downloading: "Downloading packages",
  installing: "Installing packages",
};

function ProgressRow({ label, value, detail }) {
  const known = typeof value === "number";
  const percent = known ? Math.round(Math.max(0, Math.min(1, value)) * 100) : null;
  return (
    <Box sx={{ px: 2, py: 1.5 }}>
      <Box sx={{ display: "flex", justifyContent: "space-between", gap: 2, mb: 0.75 }}>
        <Typography sx={{ fontSize: "0.8125rem" }}>{label}</Typography>
        {known ? (
          <Typography sx={{ fontSize: "0.8125rem", color: MUTED, fontVariantNumeric: "tabular-nums" }}>
            {percent}%
          </Typography>
        ) : null}
      </Box>
      <LinearProgress
        variant={known ? "determinate" : "indeterminate"}
        value={known ? percent : undefined}
        aria-label={label}
        sx={{ height: 6, borderRadius: 3, backgroundColor: "rgba(255,255,255,0.08)", "& .MuiLinearProgress-bar": { borderRadius: 3 } }}
      />
      {detail ? (
        <Typography noWrap sx={{ fontSize: "0.75rem", color: MUTED, mt: 0.75 }}>
          {detail}
        </Typography>
      ) : null}
    </Box>
  );
}

function ReleaseNotes({ notes }) {
  const lines = releaseNoteLines(notes);
  if (!lines.length) return null;
  return (
    <Box sx={{ px: 2, py: 1.5, maxHeight: 180, overflowY: "auto", ...scrollbarSx }}>
      {lines.map((line, index) =>
        line.heading ? (
          <Typography key={index} sx={{ fontSize: "0.8125rem", fontWeight: 700, mt: index ? 1 : 0, mb: 0.25 }}>
            {line.text}
          </Typography>
        ) : (
          <Typography key={index} sx={{ fontSize: "0.8125rem", color: MUTED, lineHeight: 1.5, overflowWrap: "anywhere", pl: line.bullet ? 1.5 : 0, textIndent: line.bullet ? "-0.75em" : 0 }}>
            {line.bullet ? "• " : ""}
            {line.text}
          </Typography>
        )
      )}
    </Box>
  );
}

function plural(count, word) {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

function appDetail(status) {
  if (!status) return "Reading the installed version";
  const parts = [];
  const latest = status.latest?.version;
  if (status.phase) parts.push(`${status.current} to ${latest}`);
  else if (status.available) parts.push(`Version ${latest} is available`, `${status.current} installed`);
  else if (status.current === "dev") parts.push("Development build");
  else if (status.checkedAt) parts.push("Up to date", `version ${status.current}`);
  else parts.push(`Version ${status.current}`);
  if (!status.phase && status.checkedAt) parts.push(`checked ${timeAgo(status.checkedAt)}`);
  return parts.join(" · ");
}

// Most versions only change the app. Now and then one needs something new from
// the system it stands on, and the device sees to that by itself.
function upgradeDetail(upgrade) {
  if (!upgrade.available) {
    return "This version likes a newer system. Run pnpm provision once more from your computer, and from then on your device takes care of that itself";
  }
  if (upgrade.running) return `Getting it ready for version ${upgrade.wanted}. You can carry on meanwhile`;
  if (upgrade.needed) return upgrade.error ? "The upgrade hasn't worked out yet" : `An upgrade for version ${upgrade.wanted} is about to start`;
  if (upgrade.next) return `Gets an upgrade along with version ${upgrade.next}`;
  if (upgrade.phase === "done" && upgrade.finishedAt) return `Upgraded for version ${upgrade.installed} · ${timeAgo(upgrade.finishedAt)}`;
  return upgrade.installed ? `Up to date · last upgraded for version ${upgrade.installed}` : "Up to date";
}

function systemDetail(system) {
  if (!system) return "";
  if (!system.available) return "Provision this device again to turn on system updates";
  if (system.running) {
    return system.packages > 0 ? plural(system.packages, "package") : "Runs apt update and apt upgrade";
  }
  if (system.phase === "done") {
    const result = system.packages > 0 ? `${plural(system.packages, "package")} updated` : "Already up to date";
    return system.finishedAt ? `${result} · ${timeAgo(system.finishedAt)}` : result;
  }
  return "Runs apt update and apt upgrade";
}

/**
 * @param {boolean} [installButton=true] - False when the caller draws its own
 *   button for installing the release, as the popup does.
 */
export default function UpdatePanel({ installButton = true }) {
  const status = useUpdateStatus();
  const [starting, setStarting] = useState("");
  const system = status?.system;
  const upgrade = status?.upgrade;
  const installing = Boolean(status?.phase);

  const run = (name, action) => async () => {
    setStarting(name);
    try {
      await action();
    } catch (error) {
      notify(error.message, { severity: "error", title: "Update" });
    } finally {
      setStarting("");
    }
  };

  const checking = Boolean(status?.checking) || starting === "check";
  let appAction = null;
  if (status && !installing) {
    if (status.canInstall) {
      // The popup has its own "Update now" under the panel.
      appAction = installButton && (
        <Button variant="contained" size="small" onClick={run("install", installUpdate)} disabled={Boolean(starting)} sx={primaryPillSx}>
          Update and restart
        </Button>
      );
    } else {
      appAction = (
        <Button
          variant="outlined"
          size="small"
          onClick={run("check", checkForUpdate)}
          disabled={checking}
          startIcon={checking ? <CircularProgress size={14} color="inherit" /> : null}
          sx={quietSx}
        >
          {checking ? "Checking" : "Check for updates"}
        </Button>
      );
    }
  }

  return (
    <SettingsSection title="Updates">
      <SettingsRow icon={<CloudDownloadRoundedIcon />} label="Living Room Cloud" detail={appDetail(status)}>
        {appAction}
      </SettingsRow>
      {installing ? (
        <ProgressRow
          label={INSTALL_STEPS[status.phase] || "Updating"}
          value={status.phase === "downloading" ? status.progress : undefined}
          detail={status.phase === "restarting" ? "This page will reload as soon as the new version is up." : ""}
        />
      ) : null}
      {status?.available && !installing && status.latest?.notes ? <ReleaseNotes notes={status.latest.notes} /> : null}
      {status?.available && !installing && status.blocked ? <SettingsNote>{status.blocked}</SettingsNote> : null}
      {status?.error && !installing ? <SettingsNote tone="error">{status.error}</SettingsNote> : null}
      {status?.checkError && !checking ? <SettingsNote tone="error">{status.checkError}</SettingsNote> : null}

      {upgrade && (upgrade.available || upgrade.needed) ? (
        <SettingsRow icon={<HandymanRoundedIcon />} label="System" detail={upgradeDetail(upgrade)}>
          {upgrade.available && upgrade.needed && upgrade.error && !upgrade.running ? (
            <Button
              variant="outlined"
              size="small"
              onClick={run("upgrade", startSystemUpgrade)}
              disabled={Boolean(starting) || installing || Boolean(system?.running)}
              sx={quietSx}
            >
              Try again
            </Button>
          ) : null}
        </SettingsRow>
      ) : null}
      {upgrade?.running ? (
        <ProgressRow
          label={UPGRADE_STEPS[upgrade.phase] || "Upgrading the system"}
          value={upgrade.phase === "installing" ? upgrade.progress : undefined}
          detail={upgrade.detail}
        />
      ) : null}
      {upgrade?.needed && upgrade.error && !upgrade.running ? (
        <SettingsNote tone="error">{upgrade.error} Your device tries again by itself in a while.</SettingsNote>
      ) : null}

      <SettingsRow icon={<Inventory2RoundedIcon />} label="System packages" detail={systemDetail(system)}>
        {system?.available && !system.running ? (
          <Button
            variant="outlined"
            size="small"
            onClick={run("system", startSystemUpdate)}
            disabled={Boolean(starting) || installing || Boolean(upgrade?.running)}
            sx={quietSx}
          >
            Update
          </Button>
        ) : null}
      </SettingsRow>
      {system?.running ? (
        <ProgressRow
          label={SYSTEM_STEPS[system.phase] || "Updating"}
          value={system.phase === "refreshing" ? undefined : system.progress}
          detail={system.detail}
        />
      ) : null}
      {system?.phase === "failed" && system.error ? <SettingsNote tone="error">{system.error}</SettingsNote> : null}
      {system?.rebootRequired ? (
        <SettingsNote>Restart the device to finish up the system updates.</SettingsNote>
      ) : null}
    </SettingsSection>
  );
}
