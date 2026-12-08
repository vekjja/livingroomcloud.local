/**
 * Announces a new release. The server looks for one twice a day; when it has
 * found a version newer than the one running, this opens over the dashboard
 * and offers to install it. "Later" closes it for that version in this
 * browser. The same controls stay in Settings under About.
 *
 * It also says how the update went, and the upgrade of the system that some
 * versions come with, which the device starts once the new version is running.
 */

import React, { useEffect, useRef, useState } from "react";
import { Box } from "@mui/material";
import SystemUpdateAltRoundedIcon from "@mui/icons-material/SystemUpdateAltRounded";
import UpdatePanel from "./UpdatePanel";
import Prompt from "../common/Prompt";
import { useIsAdmin } from "../../utils/access";
import { notify } from "../../utils/notify";
import {
  dismissUpdate,
  installUpdate,
  isUpdateDismissed,
  takeInstalledVersion,
  useUpdateStatus,
} from "../../utils/update";

function offerWords(version, upgrade) {
  const words = `Living Room Cloud ${version} is fresh out of the oven. Installing takes about a minute, and anything playing pauses for a few seconds while the device restarts.`;
  if (!upgrade?.next) return words;
  if (!upgrade.available) {
    return `${words} This one also likes a newer system, so run pnpm provision from your computer once afterwards.`;
  }
  return `${words} This one upgrades the system as well. That takes a few minutes more, and you can carry on while it does.`;
}

export default function UpdatePrompt() {
  const status = useUpdateStatus();
  const isAdmin = useIsAdmin();
  const [open, setOpen] = useState(false);
  const [starting, setStarting] = useState(false);
  const version = status?.latest?.version || "";
  const installing = Boolean(status?.phase);
  const offer = Boolean(status?.available && status.canInstall && version);

  // The page was reloaded by an update that just finished. What there is to
  // say depends on whether the system still has its upgrade to come.
  const ready = Boolean(status);
  const upgrade = status?.upgrade;
  const upgradeToCome = Boolean(upgrade?.available && upgrade.needed);
  useEffect(() => {
    if (!ready) return;
    const installed = takeInstalledVersion();
    if (!installed) return;
    notify(
      upgradeToCome
        ? `Living Room Cloud is now on version ${installed}. The system gets its upgrade next, which takes a few minutes. Carry on!`
        : `All set! Living Room Cloud is now on version ${installed}.`,
      { severity: "success", title: "Updated" }
    );
  }, [ready, upgradeToCome]);

  // An upgrade of the system ends while somebody is doing something else.
  const upgrading = Boolean(upgrade?.running);
  const wasUpgrading = useRef(false);
  useEffect(() => {
    if (!ready || upgrading === wasUpgrading.current) return;
    wasUpgrading.current = upgrading;
    if (upgrading || !isAdmin) return;
    if (upgradeToCome) {
      notify("The system upgrade didn't work out this time. Your device tries again by itself, and Settings › About has the details.", {
        severity: "warning",
        title: "System upgrade",
      });
    } else {
      notify("The system is upgraded too. That's everything!", { severity: "success", title: "All done" });
    }
  }, [ready, upgrading, upgradeToCome, isAdmin]);

  useEffect(() => {
    if (offer && !installing && !isUpdateDismissed(version)) setOpen(true);
  }, [offer, installing, version]);

  if (!open || !status) return null;

  const later = () => {
    // Closing while it installs only hides the window. The install goes on.
    if (!installing) dismissUpdate(version);
    setOpen(false);
  };

  const install = async () => {
    setStarting(true);
    try {
      await installUpdate();
    } catch (error) {
      notify(error.message, { severity: "error", title: "Update" });
    } finally {
      setStarting(false);
    }
  };

  return (
    <Prompt
      icon={SystemUpdateAltRoundedIcon}
      title={installing ? "Updating" : "Update available"}
      detail={installing ? "" : offerWords(version, upgrade)}
      width={560}
      onClose={later}
      cancel={installing ? "Hide" : "Later"}
      go={installing || !offer ? "" : "Update now"}
      onGo={install}
      ready={!starting}
    >
      <Box sx={{ "& > *:last-child": { mb: 0 } }}>
        <UpdatePanel installButton={false} />
      </Box>
    </Prompt>
  );
}
