/**
 * Device Settings Modal Component
 * Manages device configuration including network, auth, OTA, and device info
 * Organized into tabs for better UX and maintainability
 */

import React, { useState, useEffect, useCallback } from "react";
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
  deviceInfoOverride = null,
  docked = false,
}) {
  // Device info state
  const [deviceInfo, setDeviceInfo] = useState(null);
  const [infoLoading, setInfoLoading] = useState(false);
  const [infoError, setInfoError] = useState("");
  const [confirmRestart, setConfirmRestart] = useState(false);

  /**
   * Initialize state from config when it changes
   */
  useEffect(() => {
    if (config) {
      // Config loaded
    }
  }, [config]);

  /**
   * Handle modal close
   */
  const handleCloseModal = useCallback(() => {
    if (onClose) onClose();
  }, [onClose]);

  /**
   * Device info is sourced from the control WebSocket (cmd=get_info) and passed
   * in via deviceInfoOverride.
   */
  const fetchDeviceInfo = async () => {
    setInfoLoading(true);
    try {
      if (deviceInfoOverride) {
        setDeviceInfo(deviceInfoOverride);
        setInfoError("");
      } else {
        setDeviceInfo(null);
        setInfoError("Control WebSocket not connected");
      }
    } finally {
      setInfoLoading(false);
    }
  };

  // Wrap saves so the info tab updates immediately after config changes.
  const saveConfigToDeviceAndRefresh = useCallback(
    async (newConfig) => {
      try {
        const p = saveConfigToDevice?.(newConfig);
        // If saveConfigToDevice returns a promise, wait for it.
        if (p && typeof p.then === "function") {
          await p;
        }
      } finally {
        await fetchDeviceInfo();
      }
    },
    [saveConfigToDevice, deviceInfoOverride]
  );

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

  /**
   * Update JSON config when modal opens
   */
  useEffect(() => {
    if (!open || !deviceInfoOverride) return;
    setDeviceInfo(deviceInfoOverride);
    setInfoError("");
    setInfoLoading(false);
  }, [open, deviceInfoOverride]);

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
        saveConfigToDevice={saveConfigToDeviceAndRefresh}
        infoLoading={infoLoading}
        infoError={infoError}
        mode={config?.wifi?.mode || "client"}
        onRestart={() => setConfirmRestart(true)}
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
    </>
  );
}
