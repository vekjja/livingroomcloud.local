/**
 * Device Settings Modal Component
 * Manages device configuration including network, auth, OTA, and device info
 * Organized into tabs for better UX and maintainability
 */

import React, { useState, useCallback } from "react";
import {
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Typography,
} from "@mui/material";
import SettingsIcon from "@mui/icons-material/Settings";
import CloseIcon from "@mui/icons-material/Close";
import IButton from "../common/IButton";
import SettingsModal from "../common/SettingsModal";
import DeviceSettingsInfoTab from "./DeviceSettingsInfoTab";
import { buildApiUrl, getFetchOptions } from "../../utils/api";
import { clearAuthToken } from "../../utils/auth";
import { notify } from "../../utils/notify";

export default function DeviceSettingsModal({
  config,
  saveConfig,
  saveConfigToDevice,
  open = false,
  onClose,
  deviceInfo = null,
  docked = false,
}) {
  const [confirmRestart, setConfirmRestart] = useState(false);
  const [confirmShutdown, setConfirmShutdown] = useState(false);

  /**
   * Handle modal close
   */
  const handleCloseModal = useCallback(() => {
    if (onClose) onClose();
  }, [onClose]);

  /**
   * Restart device
   */
  const handleRestart = useCallback(async () => {
    setConfirmRestart(false);
    const name = config?.deviceName || "Living Room Cloud";
    const restartUrl = buildApiUrl("/api/restart");
    try {
      const res = await fetch(restartUrl, getFetchOptions({ method: "POST" }));
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        const reason = String(body.error || `The device answered ${res.status}.`);
        notify(reason.charAt(0).toUpperCase() + reason.slice(1), { severity: "error", title: "Could not restart" });
        return;
      }
    } catch (error) {
      // The device answers before it goes down, so no answer means it was never asked.
      console.warn("🔄 restart request did not get an answer:", error?.message || error);
      notify(`${name} did not answer. Check that it is on and connected.`, {
        severity: "error",
        title: "Could not restart",
      });
      return;
    }
    handleCloseModal();
    notify(`${name} is restarting. This page reloads when it is back.`, { title: "Restarting", duration: 60000 });

    // The device answers for a moment more, then goes away, then comes back.
    // Reload once it has been away, or after long enough that it must have been.
    const infoUrl = buildApiUrl("/api/info");
    const started = Date.now();
    let wentAway = false;
    const check = async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3000);
      let up = false;
      try {
        const res = await fetch(infoUrl, getFetchOptions({ signal: controller.signal, cache: "no-store" }));
        up = res.ok || res.status === 401;
      } catch {
        up = false;
      } finally {
        clearTimeout(timer);
      }
      const waited = Date.now() - started;
      if (!up) wentAway = true;
      if (up && (wentAway || waited > 90000)) {
        window.location.reload();
        return;
      }
      if (waited > 5 * 60 * 1000) {
        notify(`${name} has not come back after five minutes. Check that it has power.`, {
          severity: "error",
          title: "Still restarting",
        });
        return;
      }
      setTimeout(check, 2000);
    };
    setTimeout(check, 3000);
  }, [config, handleCloseModal]);

  /**
   * Shut the device down. It does not come back by itself, so nothing waits
   * for it.
   */
  const handleShutdown = useCallback(async () => {
    setConfirmShutdown(false);
    const name = config?.deviceName || "Living Room Cloud";
    try {
      const res = await fetch(buildApiUrl("/api/shutdown"), getFetchOptions({ method: "POST" }));
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        const reason = String(body.error || `The device answered ${res.status}.`);
        notify(reason.charAt(0).toUpperCase() + reason.slice(1), { severity: "error", title: "Could not shut down" });
        return;
      }
    } catch (error) {
      // The device answers before it goes down, so no answer means it was never asked.
      console.warn("⏻ shutdown request did not get an answer:", error?.message || error);
      notify(`${name} did not answer. Check that it is on and connected.`, {
        severity: "error",
        title: "Could not shut down",
      });
      return;
    }
    handleCloseModal();
    notify(`${name} is shutting down. Give it half a minute before you unplug it.`, {
      title: "Shutting down",
      duration: 60000,
    });
  }, [config, handleCloseModal]);

  /**
   * Logout user and reload page
   */
  const handleLogout = useCallback(() => {
    clearAuthToken();
    handleCloseModal();
    // Reload page to trigger login screen
    window.location.reload();
  }, [handleCloseModal]);

  /**
   * Get action buttons
   * @returns {React.Element} Action buttons
   */
  const getActions = useCallback(() => {
    return (
      <Box sx={{ display: "flex", alignItems: "center", width: "100%", flex: "1 1 auto" }}>
        {docked ? null : (
          <IButton
            Icon={CloseIcon}
            onClick={handleCloseModal}
            tooltip={"Close Settings"}
          />
        )}
        <Box sx={{ flex: 1 }} />
      </Box>
    );
  }, [docked, handleCloseModal]);

  return (
    <>
    <SettingsModal
      open={open}
      docked={docked}
      onClose={handleCloseModal}
      title={
        <Box
          sx={{
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            gap: 1,
            width: "100%",
          }}
        >
          <SettingsIcon color="primary" />
          <span>Settings</span>
        </Box>
      }
      maxWidth={false}
      paperSx={{
        // Better desktop use of space; keep mobile behavior intact
        width: { xs: "90%", sm: "800px" },
        maxWidth: { xs: "90%", sm: "800px" },
        height: { xs: "90%", sm: "88vh" },
        maxHeight: { xs: "90%", sm: "88vh" },
      }}
      contentSx={{
        // Tighter padding so more fits on screen
        p: { xs: 2, sm: 2 },
        pt: { xs: 1.5, sm: 1.25 },
        pb: { xs: 3, sm: 2.5 }, // More bottom padding to prevent cutoff
        overflowY: "auto", // Enable scrolling for the content area
        overflowX: "hidden", // Prevent horizontal scroll
      }}
      actions={docked ? null : getActions()}
    >
      <DeviceSettingsInfoTab
        deviceInfo={deviceInfo}
        config={config}
        saveConfigToDevice={saveConfigToDevice}
        infoLoading={!deviceInfo}
        infoError=""
        mode={config?.wifi?.mode || "client"}
        onRestart={() => setConfirmRestart(true)}
        onShutdown={() => setConfirmShutdown(true)}
        onLogout={handleLogout}
      />
    </SettingsModal>
    <Dialog open={confirmRestart} onClose={() => setConfirmRestart(false)}>
      <DialogTitle>Restart device</DialogTitle>
      <DialogContent>
        <Typography variant="body2">
          Restart {config?.deviceName || "Living Room Cloud"}? The whole device reboots. Playback,
          downloads and conversions stop until it is back, in about a minute.
        </Typography>
      </DialogContent>
      <DialogActions>
        <Button onClick={() => setConfirmRestart(false)}>Cancel</Button>
        <Button color="error" onClick={handleRestart}>
          Restart
        </Button>
      </DialogActions>
    </Dialog>
    <Dialog open={confirmShutdown} onClose={() => setConfirmShutdown(false)}>
      <DialogTitle>Shut down device</DialogTitle>
      <DialogContent>
        <Typography variant="body2">
          Shut down {config?.deviceName || "Living Room Cloud"}? It stops what it is doing, saves, and powers
          off. Playback, downloads and conversions stop, and this dashboard cannot turn it back on: unplug it and
          plug it in again, or press the power button on a Pi 5.
        </Typography>
      </DialogContent>
      <DialogActions>
        <Button onClick={() => setConfirmShutdown(false)}>Cancel</Button>
        <Button color="error" onClick={handleShutdown}>
          Shut down
        </Button>
      </DialogActions>
    </Dialog>
    </>
  );
}
