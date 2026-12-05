/**
 * Announces a new release. The server looks for one twice a day; when it has
 * found a version newer than the one running, this opens over the dashboard
 * and offers to install it. "Later" closes it for that version in this
 * browser. The same controls stay in Settings under About.
 */

import React, { useEffect, useState } from "react";
import { Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Typography } from "@mui/material";
import SystemUpdateAltRoundedIcon from "@mui/icons-material/SystemUpdateAltRounded";
import UpdatePanel from "./UpdatePanel";
import { MUTED } from "../deviceSettings/settingsUi";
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
    <Dialog open onClose={later} fullWidth maxWidth="sm" PaperProps={{ sx: { bgcolor: "background.paper", backgroundImage: "none" } }}>
      <DialogTitle sx={{ display: "flex", alignItems: "center", gap: 1 }}>
        <SystemUpdateAltRoundedIcon color="primary" />
        {installing ? "Updating" : "Update available"}
      </DialogTitle>
      <DialogContent sx={{ pb: 0 }}>
        {installing ? null : (
          <Typography sx={{ fontSize: "0.875rem", color: MUTED, mb: 2, textAlign: "left" }}>
            Living Room Cloud {version} is fresh out of the oven. Installing takes about a minute, and anything
            playing pauses for a few seconds while the device restarts.
          </Typography>
        )}
        <Box sx={{ "& > *:last-child": { mb: 0 } }}>
          <UpdatePanel installButton={false} />
        </Box>
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 2 }}>
        <Button onClick={later} sx={{ textTransform: "none", color: "text.primary" }}>
          {installing ? "Hide" : "Later"}
        </Button>
        {installing || !offer ? null : (
          <Button
            variant="contained"
            onClick={install}
            disabled={starting}
            sx={{ textTransform: "none", borderRadius: 5, color: "#000", fontWeight: 700, px: 2.5, boxShadow: "none" }}
          >
            Update now
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
