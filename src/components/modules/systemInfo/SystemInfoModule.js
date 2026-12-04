import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Box, LinearProgress, Typography, useTheme } from "@mui/material";
import CloudCircleIcon from "@mui/icons-material/CloudCircle";
import Module from "../Module";
import InfoCard from "../../common/InfoCard";
import InfoRow from "../../common/InfoRow";
import { SECTIONS } from "../../common/SectionTitle";
import { bannerTitle, bytesToHumanReadable } from "../../../utils/format";
import { moduleScrollbarSx, resizedModule } from "../moduleConfig";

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
  const free = deviceInfo?.memory_free;
  const total = deviceInfo?.memory_total;
  const used = deviceInfo?.memory_used;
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

function shareOf(used, total) {
  if (!total) return 0;
  return Math.max(0, Math.min(100, (used / total) * 100));
}

const MUTED = "rgba(255, 255, 255, 0.62)";

function rateLabel(bytesPerSecond) {
  const n = Number(bytesPerSecond);
  if (!Number.isFinite(n) || n <= 0) return "0 B/s";
  return `${bytesToHumanReadable(n)}/s`;
}

function uptimeLabel(seconds) {
  const n = Math.floor(Number(seconds) || 0);
  if (n <= 0) return "";
  const days = Math.floor(n / 86400);
  const hours = Math.floor((n % 86400) / 3600);
  const minutes = Math.floor((n % 3600) / 60);
  if (days) return `${days} d ${hours} h`;
  if (hours) return `${hours} h ${minutes} min`;
  return `${Math.max(1, minutes)} min`;
}

// Usage color: the theme's primary until it gets full.
function usageColor(theme, percent) {
  if (percent >= 90) return theme.palette.error.main;
  if (percent >= 80) return "#ffb020";
  return theme.palette.primary.main;
}

const tileSx = {
  borderRadius: 2,
  bgcolor: "rgba(255,255,255,0.035)",
  border: "1px solid rgba(255,255,255,0.06)",
  p: 1.5,
  minWidth: 0,
  textAlign: "left",
};

function TileLabel({ icon: Icon, children, right }) {
  return (
    <Box sx={{ display: "flex", alignItems: "center", gap: 0.75, minWidth: 0 }}>
      {Icon ? <Icon sx={{ fontSize: 16, color: "primary.main" }} /> : null}
      <Typography
        sx={{ fontSize: "0.6875rem", fontWeight: 700, letterSpacing: 0.8, textTransform: "uppercase", color: MUTED, flex: "1 1 auto" }}
        noWrap
      >
        {children}
      </Typography>
      {right}
    </Box>
  );
}

// Ring draws a donut for a 0..100 value with the number in the middle.
function Ring({ value, size = 76 }) {
  const theme = useTheme();
  const shown = Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : 0;
  const stroke = Math.max(6, Math.round(size * 0.11));
  const radius = (size - stroke) / 2;
  const length = 2 * Math.PI * radius;
  const color = usageColor(theme, shown);
  return (
    <Box sx={{ position: "relative", width: size, height: size, flex: "0 0 auto" }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} style={{ display: "block", transform: "rotate(-90deg)" }}>
        <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="rgba(255,255,255,0.1)" strokeWidth={stroke} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={`${(shown / 100) * length} ${length}`}
          style={{ transition: "stroke-dasharray 600ms ease, stroke 300ms ease" }}
        />
      </svg>
      <Box sx={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center" }}>
        <Typography sx={{ fontSize: size * 0.24, fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>
          {Math.round(shown)}
          <Box component="span" sx={{ fontSize: "0.6em", color: MUTED, ml: "1px" }}>
            %
          </Box>
        </Typography>
      </Box>
    </Box>
  );
}

function UsageTile({ icon, label, value, primary, secondary }) {
  return (
    <Box sx={{ ...tileSx, display: "flex", alignItems: "center", gap: 1.5 }}>
      <Ring value={value} />
      <Box sx={{ minWidth: 0, flex: "1 1 auto" }}>
        <TileLabel icon={icon}>{label}</TileLabel>
        <Typography sx={{ fontSize: "0.9375rem", fontWeight: 600, mt: 0.5, fontVariantNumeric: "tabular-nums" }} noWrap>
          {primary}
        </Typography>
        {secondary ? (
          <Typography sx={{ fontSize: "0.75rem", color: MUTED, fontVariantNumeric: "tabular-nums" }} noWrap>
            {secondary}
          </Typography>
        ) : null}
      </Box>
    </Box>
  );
}

const HISTORY = 90;

// smoothPath turns points into a gentle curve through each of them.
function smoothPath(points) {
  if (points.length < 2) return "";
  let d = `M${points[0][0].toFixed(1)},${points[0][1].toFixed(1)}`;
  for (let i = 1; i < points.length; i += 1) {
    const [x0, y0] = points[i - 1];
    const [x1, y1] = points[i];
    const mid = (x0 + x1) / 2;
    d += ` C${mid.toFixed(1)},${y0.toFixed(1)} ${mid.toFixed(1)},${y1.toFixed(1)} ${x1.toFixed(1)},${y1.toFixed(1)}`;
  }
  return d;
}

function NetworkTile({ deviceInfo, grow }) {
  const theme = useTheme();
  const boxRef = useRef(null);
  const [size, setSize] = useState({ w: 320, h: 110 });
  const [samples, setSamples] = useState([]);

  useLayoutEffect(() => {
    const node = boxRef.current;
    if (!node) return undefined;
    const measure = () => {
      const w = Math.max(120, Math.round(node.clientWidth));
      const h = Math.max(60, Math.round(node.clientHeight));
      setSize((prev) => (Math.abs(prev.w - w) < 2 && Math.abs(prev.h - h) < 2 ? prev : { w, h }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!deviceInfo) return;
    const down = Math.max(0, Number(deviceInfo.net_down) || 0);
    const up = Math.max(0, Number(deviceInfo.net_up) || 0);
    setSamples((prev) => [...prev, { down, up }].slice(-HISTORY));
  }, [deviceInfo]);

  const latest = samples[samples.length - 1] || { down: 0, up: 0 };
  const peakDown = samples.reduce((max, point) => Math.max(max, point.down), 0);
  const peakUp = samples.reduce((max, point) => Math.max(max, point.up), 0);
  const peak = Math.max(peakDown, peakUp, 1024);
  const { w, h } = size;
  const pad = 3;
  const step = w / Math.max(1, HISTORY - 1);
  const offset = (HISTORY - samples.length) * step;
  const toPoints = (key) =>
    samples.map((point, index) => [offset + index * step, h - pad - (point[key] / peak) * (h - pad * 2)]);
  const downPoints = toPoints("down");
  const upPoints = toPoints("up");
  const downLine = smoothPath(downPoints);
  const upLine = smoothPath(upPoints);
  const downArea = downLine ? `${downLine} L${downPoints[downPoints.length - 1][0].toFixed(1)},${h} L${downPoints[0][0].toFixed(1)},${h} Z` : "";
  const downColor = theme.palette.primary.main;
  const upColor = theme.palette.activity?.main || theme.palette.secondary.main;
  const gradientId = "net-down-fill";

  const legend = (color, label, value, max) => (
    <Box sx={{ minWidth: 0 }}>
      <Box sx={{ display: "flex", alignItems: "center", gap: 0.75 }}>
        <Box sx={{ width: 8, height: 8, borderRadius: "50%", bgcolor: color }} />
        <Typography sx={{ fontSize: "0.6875rem", color: MUTED, textTransform: "uppercase", letterSpacing: 0.6, fontWeight: 700 }}>
          {label}
        </Typography>
      </Box>
      <Typography sx={{ fontSize: "1.0625rem", fontWeight: 700, fontVariantNumeric: "tabular-nums", lineHeight: 1.3 }} noWrap>
        {rateLabel(value)}
      </Typography>
      <Typography sx={{ fontSize: "0.6875rem", color: MUTED, fontVariantNumeric: "tabular-nums" }} noWrap>
        peak {rateLabel(max)}
      </Typography>
    </Box>
  );

  return (
    // The tile takes the spare height but never shrinks below its own
    // contents. A narrow card stacks the two readings, and a tile squeezed
    // smaller than that pushed the chart out over the storage bar.
    <Box sx={{ ...tileSx, display: "flex", flexDirection: "column", gap: 1, flex: grow ? "1 0 auto" : "0 0 auto", overflow: "hidden" }}>
      <TileLabel icon={SECTIONS.network.icon}>Network</TileLabel>
      <Box sx={{ display: "flex", columnGap: 3, rowGap: 0.75, flexWrap: "wrap", flex: "0 0 auto" }}>
        {legend(downColor, "Download", latest.down, peakDown)}
        {legend(upColor, "Upload", latest.up, peakUp)}
      </Box>
      <Box ref={boxRef} sx={{ position: "relative", flex: grow ? "1 0 72px" : "0 0 auto", height: grow ? "auto" : 96, minHeight: 60, mx: -0.5 }}>
        <svg width={w} height={h} style={{ position: "absolute", inset: 0, display: "block", overflow: "visible" }} aria-hidden="true">
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={downColor} stopOpacity="0.35" />
              <stop offset="100%" stopColor={downColor} stopOpacity="0" />
            </linearGradient>
          </defs>
          {[0.25, 0.5, 0.75].map((line) => (
            <line key={line} x1="0" x2={w} y1={h * line} y2={h * line} stroke="rgba(255,255,255,0.06)" strokeDasharray="3 5" />
          ))}
          {downArea ? <path d={downArea} fill={`url(#${gradientId})`} /> : null}
          {downLine ? <path d={downLine} fill="none" stroke={downColor} strokeWidth="2" strokeLinejoin="round" /> : null}
          {upLine ? <path d={upLine} fill="none" stroke={upColor} strokeWidth="1.5" strokeOpacity="0.9" strokeLinejoin="round" /> : null}
        </svg>
      </Box>
    </Box>
  );
}

function StorageTile({ disks }) {
  const theme = useTheme();
  return (
    <Box sx={{ ...tileSx, display: "flex", flexDirection: "column", gap: 1.25, flex: "0 0 auto" }}>
      <TileLabel icon={SECTIONS.storage.icon}>Storage</TileLabel>
      {disks.length === 0 ? (
        <Typography sx={{ fontSize: "0.8125rem", color: MUTED }}>No disks available</Typography>
      ) : (
        disks.map((disk, index) => {
          const total = Number(disk.total) || 0;
          const used = Number(disk.used) || 0;
          const percent = shareOf(used, total);
          const free = Math.max(0, total - used);
          const color = usageColor(theme, percent);
          return (
            <Box key={disk.id || disk.mount || disk.name || index} sx={{ minWidth: 0 }}>
              <Box sx={{ display: "flex", alignItems: "baseline", flexWrap: "wrap", columnGap: 1, mb: 0.5 }}>
                <Typography sx={{ fontSize: "0.875rem", fontWeight: 600, flex: "1 0 auto", minWidth: 0, maxWidth: "100%" }} noWrap>
                  {disk.name || disk.mount || "Disk"}
                </Typography>
                <Typography sx={{ fontSize: "0.75rem", color: MUTED, fontVariantNumeric: "tabular-nums" }} noWrap>
                  {bytesToHumanReadable(free)} free of {bytesToHumanReadable(total)}
                </Typography>
              </Box>
              <Box sx={{ height: 8, borderRadius: 4, bgcolor: "rgba(255,255,255,0.08)", overflow: "hidden" }}>
                <Box sx={{ width: `${percent}%`, height: "100%", borderRadius: 4, bgcolor: color, transition: "width 600ms ease" }} />
              </Box>
            </Box>
          );
        })
      )}
    </Box>
  );
}

function SystemBody({ deviceInfo, config, bound = false, grow = false }) {
  if (!deviceInfo) return <EmptyNote>Waiting for this computer</EmptyNote>;
  const cpu = Number(deviceInfo.cpu_percent) || 0;
  const cores = Number(deviceInfo.cpu_cores) || 0;
  const total = Number(deviceInfo.memory_total) || 0;
  const used = Number(deviceInfo.memory_used) || 0;
  const disks = Array.isArray(deviceInfo.disks) ? deviceInfo.disks : [];
  const name = bannerTitle(config?.deviceName || deviceInfo.hostname || "Living Room Cloud");
  const uptime = uptimeLabel(deviceInfo.uptime);
  const busyCores = cores ? ((cpu / 100) * cores).toFixed(1) : "";
  const load = Number.isFinite(Number(deviceInfo.load1)) && deviceInfo.load1 != null ? Number(deviceInfo.load1).toFixed(2) : "";
  const stretch = bound || grow;

  return (
    <Box
      sx={{
        display: "flex",
        flexDirection: "column",
        gap: 1.25,
        width: "100%",
        minWidth: 0,
        flex: stretch ? "1 1 auto" : "0 0 auto",
        height: stretch ? "100%" : "auto",
        minHeight: 0,
        overflow: stretch ? "auto" : "visible",
      }}
    >
      <Box sx={{ display: "flex", alignItems: "center", gap: 1, minWidth: 0, flexWrap: "wrap", textAlign: "left", flex: "0 0 auto" }}>
        <Typography sx={{ fontSize: "1rem", fontWeight: 700, minWidth: 0 }} noWrap>
          {name}
        </Typography>
        <CloudCircleIcon sx={{ fontSize: 22, color: "primary.main", ml: -0.25 }} />
        <Typography sx={{ fontSize: "0.75rem", color: MUTED, ml: "auto" }} noWrap>
          {[uptime ? `Up ${uptime}` : "", deviceInfo.ip || ""].filter(Boolean).join(" · ")}
        </Typography>
      </Box>
      <Box sx={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 210px), 1fr))", gap: 1.25, flex: "0 0 auto" }}>
        <UsageTile
          icon={SECTIONS.cpu.icon}
          label="CPU"
          value={cpu}
          primary={cores ? `${busyCores} of ${cores} cores` : "Processor"}
          secondary={load ? `Load ${load}` : ""}
        />
        <UsageTile
          icon={SECTIONS.memory.icon}
          label="Memory"
          value={shareOf(used, total)}
          primary={total ? `${bytesToHumanReadable(used)} used` : "Memory"}
          secondary={total ? `of ${bytesToHumanReadable(total)}` : ""}
        />
      </Box>
      <NetworkTile deviceInfo={deviceInfo} grow={stretch} />
      <StorageTile disks={disks} />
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
  const customHeight = module?.size === "custom" && Number(module.height) > 0;
  const grow = panel || customHeight || Boolean(module?.maximized);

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
    body = <SystemBody deviceInfo={deviceInfo} config={config} fill={!panel} bound={panel} grow={grow} />;
  }

  const Frame = panel ? Box : Module;
  const frameProps = panel
    ? {
        sx: {
          display: "flex",
          flexDirection: "column",
          flex: "1 1 auto",
          alignSelf: "stretch",
          minHeight: 0,
          height: "100%",
          overflow: "hidden",
          "& > .MuiCard-root": {
            flex: "1 1 auto",
            display: "flex",
            flexDirection: "column",
            minHeight: 0,
            height: "100%",
            overflow: "hidden",
          },
          "& .MuiCardContent-root > .MuiBox-root": {
            overflow: "hidden",
            minHeight: 0,
            flex: "1 1 auto",
          },
        },
      }
    : {
        moduleConfig: module,
        online: deviceOnline,
        onDelete: () => onDelete(module.key),
        deletePlacement: "start",
        onResize: (size) => onUpdate?.(module.key, resizedModule(size)),
        onToggleWide: () => onUpdate?.(module.key, { maximized: !module.maximized }),
        sx: {
          ...(customSize
            ? null
            : {
                width: "calc(100% - 20px)",
                maxWidth: "calc(100% - 20px)",
                minWidth: 0,
              }),
          ...(module?.size === "custom" && Number(module.height) > 0
            ? null
            : { height: "auto", minHeight: 0, maxHeight: "none" }),
          boxSizing: "border-box",
          "& > .MuiCardContent-root": {
            minHeight: "auto",
          },
        },
      };

  return (
    <Frame {...frameProps}>
      <InfoCard
        embedded
        fluid
        scale={!panel}
        fit={info === "system" && !panel && !grow}
        center={info !== "system"}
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
