/**
 * Announces a new release. The server looks for one twice a day; when it has
 * found a version newer than the one running, this opens over the dashboard
 * and offers to install it. "Later" closes it for that version in this
 * browser. The same controls stay in Settings under About.
 */

import React, { useEffect, useState } from "react";
import { Box } from "@mui/material";
import SystemUpdateAltRoundedIcon from "@mui/icons-material/SystemUpdateAltRounded";
import UpdatePanel from "./UpdatePanel";
import Prompt from "../common/Prompt";
import { notify } from "../../utils/notify";
import {
  dismissUpdate,
  installUpdate,
  isUpdateDismissed,
  takeInstalledVersion,
  useUpdateStatus,
} from "../../utils/update";

export default function UpdatePrompt() {
  const status = useUpdateStatus();
  const [open, setOpen] = useState(false);
  const [starting, setStarting] = useState(false);
  const version = status?.latest?.version || "";
  const installing = Boolean(status?.phase);
  const offer = Boolean(status?.available && status.canInstall && version);

  // The page was reloaded by an update that just finished.
  useEffect(() => {
    const installed = takeInstalledVersion();
    if (installed) notify(`All set! Living Room Cloud is now on version ${installed}.`, { severity: "success", title: "Updated" });
  }, []);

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
      detail={
        installing
          ? ""
          : `Living Room Cloud ${version} is fresh out of the oven. Installing takes about a minute, and anything playing pauses for a few seconds while the device restarts.`
      }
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
