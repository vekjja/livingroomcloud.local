/**
 * Addresses this player answers on, each with a copy button.
 */

import React from "react";
import BadgeRoundedIcon from "@mui/icons-material/BadgeRounded";
import DnsRoundedIcon from "@mui/icons-material/DnsRounded";
import LanRoundedIcon from "@mui/icons-material/LanRounded";
import LinkRoundedIcon from "@mui/icons-material/LinkRounded";
import MemoryRoundedIcon from "@mui/icons-material/MemoryRounded";
import DeviceName, { deviceNameOf } from "../common/DeviceName";
import { SettingsRow, SettingsSection, ValueRow } from "./settingsUi";

export default function NetworkInfoCard({ deviceInfo, config }) {
  const mdns = deviceInfo?.mdns || "";
  return (
    <SettingsSection title="Addresses" description="Open the dashboard from another device with any of these.">
      <SettingsRow icon={<BadgeRoundedIcon />} label="Device name">
        <DeviceName name={deviceNameOf(config)} logoSize={20} sx={{ fontSize: "0.875rem", maxWidth: { xs: 190, sm: 340 } }} />
      </SettingsRow>
      <ValueRow icon={<LinkRoundedIcon />} label="Local address" value={mdns ? `http://${mdns}` : ""} />
      <ValueRow icon={<LanRoundedIcon />} label="IP address" value={deviceInfo?.ip} />
      <ValueRow icon={<DnsRoundedIcon />} label="Hostname" value={deviceInfo?.hostname} />
      <ValueRow icon={<MemoryRoundedIcon />} label="MAC address" value={deviceInfo?.mac} />
    </SettingsSection>
  );
}
