/**
 * The settings screen: who this player is, then Network, Storage,
 * Appearance, Security, and About tabs.
 */

import React from "react";
import { Alert, Box, Button, Skeleton, Tab, Tabs, Typography } from "@mui/material";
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
import { MUTED, formatUptime } from "./settingsUi";
import { useSessionState } from "../modules/moduleSession";
import { bannerTitle } from "../../utils/format";
import { useIsAdmin } from "../../utils/access";

const TABS = [
  { value: "network", label: "Network", icon: <WifiRoundedIcon /> },
  { value: "storage", label: "Storage", icon: <StorageRoundedIcon /> },
  { value: "appearance", label: "Appearance", icon: <PaletteOutlinedIcon /> },
  { value: "security", label: "Security", icon: <LockOutlinedIcon /> },
  { value: "about", label: "About", icon: <InfoOutlinedIcon /> },
];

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
        textAlign: "left",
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
            sx={{ textTransform: "none", borderRadius: 5, borderColor: "rgba(255,255,255,0.25)", color: "text.primary" }}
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
            sx={{ textTransform: "none", borderRadius: 5, borderColor: "rgba(255,255,255,0.25)", color: "text.primary" }}
          >
            Shut down
          </Button>
        ) : null}
        {config?.auth?.enabled && onLogout ? (
          <Button
            size="small"
            variant="outlined"
            startIcon={<LogoutRoundedIcon />}
            onClick={onLogout}
            sx={{ textTransform: "none", borderRadius: 5, borderColor: "rgba(255,255,255,0.25)", color: "text.primary" }}
          >
            Sign out
          </Button>
        ) : null}
      </Box>
    </Box>
  );
}

export default function DeviceSettingsInfoTab({
  deviceInfo,
  config,
  saveConfigToDevice,
  infoLoading,
  infoError,
  onRestart,
  onShutdown,
  onLogout,
}) {
  const [tab, setTab] = useSessionState("deviceSettings", "tab", "network");
  // A viewer may watch and listen. Of the settings, only the colors, which
  // are kept in this browser, are theirs to change.
  const isAdmin = useIsAdmin();
  const tabs = isAdmin ? TABS : TABS.filter((entry) => entry.value === "appearance");

  if (infoLoading) {
    return (
      <Box sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
        <Skeleton variant="rounded" height={92} sx={{ borderRadius: 2.5 }} />
        <Skeleton variant="rounded" height={44} />
        <Skeleton variant="rounded" height={220} sx={{ borderRadius: 2 }} />
      </Box>
    );
  }

  if (infoError) {
    return (
      <Alert severity="error" sx={{ mb: 2 }}>
        {infoError}
      </Alert>
    );
  }

  if (!deviceInfo || !config) {
    return (
      <Box sx={{ display: "flex", justifyContent: "center", p: 3 }}>
        <Typography sx={{ color: MUTED }}>{!deviceInfo ? "No device information available" : "Loading settings…"}</Typography>
      </Box>
    );
  }

  const current = tabs.some((entry) => entry.value === tab) ? tab : tabs[0].value;

  return (
    <Box sx={{ pb: 2, width: "100%" }}>
      <Identity
        deviceInfo={deviceInfo}
        config={config}
        onRestart={isAdmin ? onRestart : undefined}
        onShutdown={isAdmin ? onShutdown : undefined}
        onLogout={onLogout}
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
            textTransform: "none",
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
    </Box>
  );
}
