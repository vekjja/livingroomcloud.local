import React, { useLayoutEffect, useRef, useState } from "react";
import { Box, LinearProgress, Typography, useTheme } from "@mui/material";
import { Gauge } from "@mui/x-charts/Gauge";
import Module from "../Module";
import InfoCard from "../../common/InfoCard";
import InfoRow from "../../common/InfoRow";
import { SECTIONS } from "../../common/SectionTitle";
import { bytesToHumanReadable, formatUptime } from "../../../utils/format";
import { moduleScrollbarSx } from "../moduleConfig";

const usageCaptionSx = {
  fontSize: "clamp(0.75rem, calc(0.8rem * var(--module-scale, 1)), 0.9rem)",
  lineHeight: 1.35,
  fontWeight: 600,
  letterSpacing: 0.4,
  textTransform: "uppercase",
};

function UsageBar({ label, percent }) {
  const value = Number.isFinite(percent) ? Math.max(0, Math.min(100, percent)) : 0;
  return (
    <Box>
      <Box sx={{ display: "flex", justifyContent: "space-between", mb: 0.5 }}>
        <Typography variant="caption" color="text.secondary" sx={usageCaptionSx}>
          {label}
        </Typography>
        <Typography variant="caption" color="text.secondary" sx={usageCaptionSx}>
          {value.toFixed(1)}%
        </Typography>
      </Box>
      <LinearProgress
        variant="determinate"
        value={value}
        sx={{
          "&&": {
            height: 8,
            minHeight: 8,
            maxHeight: 8,
          },
          borderRadius: 1,
          backgroundColor: "background.paper",
          "& .MuiLinearProgress-bar": {
            height: 8,
            borderRadius: 1,
            backgroundColor: "primary.main",
          },
        }}
      />
    </Box>
  );
}

function EmptyNote({ children }) {
  return (
    <Typography variant="body2" color="text.secondary" sx={{ py: 1 }}>
      {children}
    </Typography>
  );
}

const panelSx = {
  width: "100%",
  maxWidth: "100%",
  boxSizing: "border-box",
  minWidth: 0,
  flex: "0 0 auto",
  display: "flex",
  flexDirection: "column",
  justifyContent: "flex-start",
  gap: "calc(12px * var(--module-scale, 1))",
  p: "calc(12px * var(--module-scale, 1))",
  backgroundColor: "action.hover",
  borderRadius: 1,
};

function InfoPanel({ label, minBlock = false, children }) {
  return (
    <Box data-min-block={minBlock ? "" : undefined} sx={panelSx}>
      {label ? (
        <Typography color="text.secondary" sx={usageCaptionSx}>
          {label}
        </Typography>
      ) : null}
      {children}
    </Box>
  );
}

function CpuBody({ deviceInfo }) {
  const cores = Number(deviceInfo?.cpu_cores) || 0;
  if (!cores) return <EmptyNote>No CPU information available</EmptyNote>;
  const load = [deviceInfo?.load1, deviceInfo?.load5, deviceInfo?.load15]
    .map((n) => (Number.isFinite(Number(n)) ? Number(n).toFixed(2) : "0.00"))
    .join("  ");
  return (
    <InfoPanel>
      <UsageBar label="Usage" percent={Number(deviceInfo?.cpu_percent) || 0} />
      <InfoRow inline label="Cores:" value={String(cores)} />
      <InfoRow inline label="Load:" value={load} />
    </InfoPanel>
  );
}

function MemoryBody({ deviceInfo }) {
  const free = deviceInfo?.free_heap;
  const total = deviceInfo?.total_heap;
  const used = deviceInfo?.used_heap;
  const ready = free !== undefined && total && used !== undefined;
  if (!ready) return <EmptyNote>No memory information available</EmptyNote>;
  return <Volume total={total} used={used} />;
}

const networkValueSize = "clamp(0.875rem, calc(0.95rem * var(--module-scale, 1)), 1.05rem)";

function NetworkBody({ deviceInfo, config }) {
  return (
    <InfoPanel>
      <InfoRow
        inline
        valueSize={networkValueSize}
        label="Device Name:"
        value={config?.deviceName || "Living Room Cloud"}
      />
      <InfoRow
        inline
        valueSize={networkValueSize}
        label="Hostname:"
        value={deviceInfo?.hostname || "N/A"}
      />
      <InfoRow
        inline
        valueSize={networkValueSize}
        label="mDNS Hostname:"
        value={deviceInfo?.mdns || "N/A"}
      />
      <InfoRow
        inline
        valueSize={networkValueSize}
        label="IP Address:"
        value={deviceInfo?.ip || "N/A"}
      />
      <InfoRow
        inline
        valueSize={networkValueSize}
        label="MAC Address:"
        value={deviceInfo?.mac || "N/A"}
      />
    </InfoPanel>
  );
}

function Volume({
  label,
  total,
  used,
  minBlock = false,
  fields = ["total", "used", "free"],
}) {
  const free = total - used;
  const percent = total > 0 ? (used / total) * 100 : 0;
  const rows = {
    total: ["Total:", total],
    used: ["Used:", used],
    free: ["Free:", free],
  };
  return (
    <InfoPanel label={label} minBlock={minBlock}>
      {fields.map((key) => (
        <InfoRow
          key={key}
          inline
          label={rows[key][0]}
          value={bytesToHumanReadable(rows[key][1])}
        />
      ))}
      <UsageBar label="Usage" percent={percent} />
    </InfoPanel>
  );
}

function loadWords(load1, cores) {
  const share = cores > 0 ? load1 / cores : load1;
  if (share < 0.3) return "quiet";
  if (share < 0.7) return "comfortable";
  if (share < 1.1) return "busy";
  return "overloaded";
}

function shareOf(used, total) {
  if (!total) return 0;
  return Math.max(0, Math.min(100, (used / total) * 100));
}

function FittedGauge({ value }) {
  const theme = useTheme();
  const ref = useRef(null);
  const [width, setWidth] = useState(180);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return undefined;
    const measure = () => {
      const next = Math.max(80, Math.round(node.clientWidth));
      setWidth((prev) => (Math.abs(prev - next) < 2 ? prev : next));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const shown = Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : 0;
  return (
    <Box ref={ref} sx={{ width: "100%", maxWidth: 240, height: 120, flex: "0 0 auto" }}>
      <Gauge
        value={shown}
        valueMin={0}
        valueMax={100}
        startAngle={-110}
        endAngle={110}
        width={width}
        height={120}
        margin={{ top: 4, bottom: 4, left: 4, right: 4 }}
        text={({ value: current }) => `${Math.round(current ?? 0)}%`}
        sx={{
          "& .MuiGauge-valueArc": { fill: theme.palette.primary.main },
          "& .MuiGauge-referenceArc": { fill: "rgba(255,255,255,0.12)" },
          "& .MuiGauge-valueText": { fontSize: 22, fontWeight: 600 },
        }}
      />
    </Box>
  );
}

function Meter({ label, value, detail, note }) {
  return (
    <Box
      sx={{
        minWidth: 0,
        minHeight: 0,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
      }}
    >
      <Typography variant="caption" color="text.secondary" sx={{ ...usageCaptionSx, textAlign: "center" }}>
        {label}
      </Typography>
      <FittedGauge value={value} />
      <Typography variant="body2" sx={{ textAlign: "center" }}>
        {detail}
      </Typography>
      {note ? (
        <Typography
          variant="caption"
          color="text.secondary"
          sx={{ display: "block", textAlign: "center", mt: 0.25 }}
        >
          {note}
        </Typography>
      ) : null}
    </Box>
  );
}

function DiskBar({ used, total }) {
  const percent = shareOf(used, total);
  const free = Math.max(0, (Number(total) || 0) - (Number(used) || 0));
  return (
    <Box sx={{ minWidth: 0, width: "100%" }}>
      <Box sx={{ display: "flex", alignItems: "center", gap: 1, minWidth: 0 }}>
        <LinearProgress
          variant="determinate"
          value={percent}
          sx={{
            flex: "1 1 auto",
            minWidth: 0,
            height: 12,
            borderRadius: 1,
            backgroundColor: "rgba(255,255,255,0.12)",
            "& .MuiLinearProgress-bar": {
              borderRadius: 1,
              backgroundColor: "primary.main",
            },
          }}
        />
        <Typography variant="body2" sx={{ flex: "0 0 auto", minWidth: "3em", textAlign: "right" }}>
          {Math.round(percent)}%
        </Typography>
      </Box>
      <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.25 }}>
        {bytesToHumanReadable(used)} used, {bytesToHumanReadable(free)} free of{" "}
        {bytesToHumanReadable(total)}
      </Typography>
    </Box>
  );
}

function SystemBody({ deviceInfo, config }) {
  if (!deviceInfo) return <EmptyNote>Waiting for this computer</EmptyNote>;
  const cores = Number(deviceInfo.cpu_cores) || 0;
  const cpu = Number(deviceInfo.cpu_percent) || 0;
  const total = Number(deviceInfo.total_heap) || 0;
  const used = Number(deviceInfo.used_heap) || 0;
  const free = Number(deviceInfo.free_heap) || Math.max(0, total - used);
  const disks = Array.isArray(deviceInfo.disks) ? deviceInfo.disks : [];
  const load1 = Number(deviceInfo.load1) || 0;
  const load5 = Number(deviceInfo.load5) || 0;
  const load15 = Number(deviceInfo.load15) || 0;
  const name = config?.deviceName || deviceInfo.hostname || "This computer";
  const host = deviceInfo.mdns || deviceInfo.hostname || "";
  const uptime = formatUptime(deviceInfo.uptime);
  const identity = [
    host && host !== name ? host : "",
    deviceInfo.ip || "",
    uptime && uptime !== "N/A" ? `up ${uptime}` : "",
    deviceInfo.chip || "",
  ].filter(Boolean);

  return (
    <Box
      sx={{
        display: "flex",
        flexDirection: "column",
        flex: "1 1 auto",
        gap: 1.5,
        minWidth: 0,
        minHeight: 0,
        width: "100%",
        height: "auto",
      }}
    >
      <Box sx={{ textAlign: "center", flex: "0 0 auto" }}>
        <Typography variant="body1">{name}</Typography>
        {identity.length > 0 ? (
          <Typography
            variant="body2"
            color="text.secondary"
            sx={{ overflowWrap: "anywhere", lineHeight: 1.45, px: 0.5 }}
          >
            {identity.join(" · ")}
          </Typography>
        ) : null}
      </Box>
      <Box
        sx={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 160px), 1fr))",
          gap: 1,
          flex: "1 1 auto",
          minHeight: 0,
          alignItems: "stretch",
        }}
      >
        <Meter
          label="Processor"
          value={cpu}
          detail={cores ? `${cores} cores, ${loadWords(load1, cores)}` : "Usage right now"}
          note={`Load ${load1.toFixed(2)} now, ${load5.toFixed(2)} over 5 min, ${load15.toFixed(2)} over 15 min`}
        />
        <Meter
          label="Memory"
          value={shareOf(used, total)}
          detail={
            total
              ? `${bytesToHumanReadable(used)} in use of ${bytesToHumanReadable(total)}`
              : "No memory reading"
          }
          note={total ? `${bytesToHumanReadable(free)} free` : ""}
        />
      </Box>
      <Box sx={{ flex: "0 0 auto", minWidth: 0, width: "100%" }}>
        <Typography variant="caption" color="text.secondary" sx={{ ...usageCaptionSx, textAlign: "center" }}>
          Storage
        </Typography>
        {disks.length === 0 ? (
          <EmptyNote>No disks available</EmptyNote>
        ) : (
          <Box sx={{ display: "flex", flexDirection: "column", gap: 1, mt: 0.5 }}>
            {disks.map((disk, index) => (
              <DiskBar
                key={disk.id || disk.mount || disk.name || index}
                used={disk.used}
                total={disk.total}
              />
            ))}
          </Box>
        )}
      </Box>
    </Box>
  );
}

function StorageBody({ deviceInfo }) {
  const disks = Array.isArray(deviceInfo?.disks) ? deviceInfo.disks : [];
  if (disks.length === 0) {
    return <EmptyNote>No disks available</EmptyNote>;
  }
  return (
    <Box
      sx={{
        width: "100%",
        maxWidth: "100%",
        boxSizing: "border-box",
        minWidth: 0,
        flex: "1 1 auto",
        minHeight: 0,
        overflow: "auto",
        ...moduleScrollbarSx,
        display: "flex",
        flexDirection: "column",
        justifyContent: "safe center",
        gap: "calc(12px * var(--module-scale, 1))",
      }}
    >
      {disks.map((disk, index) => (
        <Volume
          key={disk.id || disk.mount || disk.name}
          minBlock={index === 0}
          label={disk.name || disk.mount || "Disk"}
          total={disk.total}
          used={disk.used}
          fields={["used", "free", "total"]}
        />
      ))}
    </Box>
  );
}

export default function SystemInfoModule({
  module,
  config,
  deviceInfo,
  deviceOnline = true,
  onDelete,
  onUpdate,
  panel = false,
}) {
  const info = module?.info;
  const section = SECTIONS[info];
  const title = section?.title || "System Info";
  const customSize = module?.size === "custom" && Number(module.width) > 0;

  let body = <EmptyNote>Unknown system info</EmptyNote>;
  if (!deviceInfo && deviceOnline) {
    body = <EmptyNote>Waiting for device info</EmptyNote>;
  } else if (info === "cpu") {
    body = <CpuBody deviceInfo={deviceInfo} />;
  } else if (info === "memory") {
    body = <MemoryBody deviceInfo={deviceInfo} />;
  } else if (info === "network") {
    body = <NetworkBody deviceInfo={deviceInfo} config={config} />;
  } else if (info === "storage") {
    body = <StorageBody deviceInfo={deviceInfo} />;
  } else if (info === "system") {
    body = <SystemBody deviceInfo={deviceInfo} config={config} />;
  }

  const Frame = panel ? Box : Module;
  const frameProps = panel
    ? { sx: { display: "flex", flexDirection: "column", minHeight: 0, height: "100%", overflow: "auto" } }
    : {
        moduleConfig: module,
        online: deviceOnline,
        onDelete: () => onDelete(module.key),
        deleteTooltip: "Remove",
        deletePlacement: "start",
        onResize: ({ width, height }) => onUpdate?.(module.key, { size: "custom", width, height }),
        onToggleWide: () => onUpdate?.(module.key, { wide: !module.wide }),
        sx: {
          ...(customSize
            ? null
            : {
                width: "calc(100% - 20px)",
                maxWidth: "calc(100% - 20px)",
                minWidth: 0,
              }),
          boxSizing: "border-box",
          "& > .MuiCardContent-root": {
            minHeight: "auto",
            paddingBottom: "8px !important",
          },
        },
      };

  return (
    <Frame {...frameProps}>
      <InfoCard
        embedded
        fluid
        scale
        fit={info === "system"}
        center
        hug={info !== "storage" && info !== "system"}
        minHeight="auto"
        title={title}
        icon={section?.icon}
        hideTitle={panel}
      >
        {body}
      </InfoCard>
    </Frame>
  );
}
