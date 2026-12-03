/**
 * Software versions and the hardware this host runs on.
 */

import React from "react";
import AppsRoundedIcon from "@mui/icons-material/AppsRounded";
import DeveloperBoardRoundedIcon from "@mui/icons-material/DeveloperBoardRounded";
import DnsRoundedIcon from "@mui/icons-material/DnsRounded";
import MemoryRoundedIcon from "@mui/icons-material/MemoryRounded";
import ScheduleRoundedIcon from "@mui/icons-material/ScheduleRounded";
import StorageRoundedIcon from "@mui/icons-material/StorageRounded";
import TerminalRoundedIcon from "@mui/icons-material/TerminalRounded";
import { bytesToHumanReadable } from "../../utils/format";
import { SettingsSection, ValueRow, formatUptime } from "./settingsUi";

export default function ChipInfoCard({ deviceInfo }) {
  const disks = Array.isArray(deviceInfo?.disks) ? deviceInfo.disks : [];
  const cores = Number(deviceInfo?.cpu_cores) || 0;
  const memory = Number(deviceInfo?.total_heap) || 0;
  return (
    <>
      <SettingsSection title="Software">
        <ValueRow icon={<AppsRoundedIcon />} label="Dashboard" value={process.env.REACT_APP_VERSION || deviceInfo?.app_version} copy={false} />
        <ValueRow icon={<DnsRoundedIcon />} label="Server" value={deviceInfo?.fw_version} copy={false} />
        <ValueRow icon={<TerminalRoundedIcon />} label="Runtime" value={deviceInfo?.sdk_version} copy={false} />
      </SettingsSection>
      <SettingsSection title="Hardware">
        <ValueRow icon={<ScheduleRoundedIcon />} label="Uptime" value={formatUptime(deviceInfo?.uptime)} copy={false} />
        <ValueRow
          icon={<DeveloperBoardRoundedIcon />}
          label="Processor"
          value={cores ? `${cores} ${cores === 1 ? "core" : "cores"}` : ""}
          copy={false}
        />
        <ValueRow icon={<MemoryRoundedIcon />} label="Memory" value={memory ? bytesToHumanReadable(memory) : ""} copy={false} />
        {disks.map((disk, index) => (
          <ValueRow
            key={disk.id || disk.mount || index}
            icon={<StorageRoundedIcon />}
            label={disk.name || disk.mount || "Disk"}
            value={`${bytesToHumanReadable(disk.free ?? Math.max(0, (disk.total || 0) - (disk.used || 0)))} free of ${bytesToHumanReadable(disk.total || 0)}`}
            copy={false}
          />
        ))}
      </SettingsSection>
    </>
  );
}
