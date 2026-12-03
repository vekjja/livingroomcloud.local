import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Box, LinearProgress, Typography, useTheme } from "@mui/material";
import CloudCircleIcon from "@mui/icons-material/CloudCircle";
import { Gauge } from "@mui/x-charts/Gauge";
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

function shareOf(used, total) {
  if (!total) return 0;
  return Math.max(0, Math.min(100, (used / total) * 100));
}

const GAUGE_ASPECT = 0.7;

function FittedGauge({ value, limit = 240, bound = false }) {
  const theme = useTheme();
  const ref = useRef(null);
  const [width, setWidth] = useState(180);
  const [height, setHeight] = useState(90);
  const [cap, setCap] = useState(null);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return undefined;
    const measure = () => {
      const boxW = Math.round(node.clientWidth);
      const boxH = Math.round(node.clientHeight);
      let nextW = Math.max(72, Math.min(limit, boxW || limit));
      let nextH = Math.max(bound ? 40 : 56, Math.round(nextW * 0.5));
      // A 220° arc is about 0.7 as tall as it is wide. Bound gauges use that
      // shape and cap their box to it so label, arc and reading stay together.
      const nextCap = Math.round(nextW * GAUGE_ASPECT);
      if (bound && boxH > 40) {
        nextH = Math.max(40, Math.min(nextCap, boxH));
        nextW = Math.max(72, Math.min(nextW, Math.round(nextH / GAUGE_ASPECT)));
      }
      setWidth((prev) => (Math.abs(prev - nextW) < 2 ? prev : nextW));
      setHeight((prev) => (Math.abs(prev - nextH) < 2 ? prev : nextH));
      setCap((prev) => (prev != null && Math.abs(prev - nextCap) < 2 ? prev : nextCap));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [bound, limit]);
  const shown = Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : 0;
  return (
    <Box ref={ref} sx={{ width: "100%", height: bound ? "100%" : height, minHeight: 0, maxHeight: bound && cap ? cap : "none", flex: bound ? "1 1 auto" : "0 0 auto", display: "flex", justifyContent: "center", alignItems: "center" }}>
      <Gauge
        value={shown}
        valueMin={0}
        valueMax={100}
        startAngle={-110}
        endAngle={110}
        width={width}
        height={height}
        margin={{ top: 4, bottom: 4, left: 4, right: 4 }}
        text={({ value: current }) => `${Math.round(current ?? 0)}%`}
        sx={{
          "& .MuiGauge-valueArc": { fill: theme.palette.primary.main },
          "& .MuiGauge-referenceArc": { fill: "rgba(255,255,255,0.12)" },
          "& .MuiGauge-valueText": {
            fontSize: Math.max(12, Math.round(width * 0.1)),
            fontWeight: 600,
          },
        }}
      />
    </Box>
  );
}

const meterIconSx = {
  fontSize: "clamp(16px, calc(18px * var(--module-scale, 1)), 22px)",
  flex: "0 0 auto",
};

function SectionLabel({ icon: Icon, children }) {
  return (
    <Box sx={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 0.5, minWidth: 0 }}>
      {Icon ? <Icon color="primary" sx={meterIconSx} /> : null}
      <Typography variant="caption" color="text.secondary" sx={{ ...usageCaptionSx, textAlign: "center" }}>
        {children}
      </Typography>
    </Box>
  );
}

function cpuDetail(percent, cores) {
  const n = Number(cores);
  if (!Number.isFinite(n) || n <= 0) return "";
  const busy = ((Number(percent) || 0) / 100) * n;
  return `${busy.toFixed(1)} / ${n} cores`;
}

function memoryDetail(used, total) {
  if (!total) return "";
  return `${bytesToHumanReadable(used)} / ${bytesToHumanReadable(total)}`;
}

function Meter({ label, icon, value, detail, limit, bound = false }) {
  return (
    <Box
      sx={{
        minWidth: 0,
        minHeight: 0,
        height: bound ? "100%" : "auto",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: bound ? "center" : "flex-start",
      }}
    >
      <SectionLabel icon={icon}>{label}</SectionLabel>
      <FittedGauge value={value} limit={limit} bound={bound} />
      <Typography
        variant="caption"
        color="text.secondary"
        sx={{ ...usageCaptionSx, textTransform: "none", letterSpacing: 0, fontWeight: 500, textAlign: "center", minHeight: "1.35em" }}
      >
        {detail || "\u00a0"}
      </Typography>
    </Box>
  );
}

function rateLabel(bytesPerSecond) {
  const n = Number(bytesPerSecond);
  if (!Number.isFinite(n) || n <= 0) return "0 B/s";
  return `${bytesToHumanReadable(n)}/s`;
}

const TRAFFIC_SLOT = 5;
const TRAFFIC_MAX_HEIGHT = 96;

function barHeight(value, peak, height) {
  if (!(value > 0) || !(peak > 0)) return 0;
  return Math.max(2, Math.round((value / peak) * height));
}

function TrafficChart({ deviceInfo, bound = false, capped = true }) {
  const theme = useTheme();
  const ref = useRef(null);
  const sampleId = useRef(0);
  const barsRef = useRef(null);
  const [width, setWidth] = useState(240);
  const [height, setHeight] = useState(72);
  const [samples, setSamples] = useState([]);
  useLayoutEffect(() => {
    const node = ref.current;
    const bars = barsRef.current;
    if (!node || !bars) return undefined;
    const measure = () => {
      const nextW = Math.max(96, Math.round(node.clientWidth));
      const nextH = Math.max(64, Math.round(bars.clientHeight));
      setWidth((prev) => (Math.abs(prev - nextW) < 2 ? prev : nextW));
      setHeight((prev) => (Math.abs(prev - nextH) < 2 ? prev : nextH));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    observer.observe(bars);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!deviceInfo) return undefined;
    const down = Math.max(0, Number(deviceInfo.net_down) || 0);
    const up = Math.max(0, Number(deviceInfo.net_up) || 0);
    const id = sampleId.current;
    sampleId.current += 1;
    setSamples((prev) => [...prev, { id, down, up }].slice(-240));
    return undefined;
  }, [deviceInfo]);
  const slots = Math.max(1, Math.floor(width / TRAFFIC_SLOT));
  const visible = samples.slice(-slots);
  const latest = visible[visible.length - 1] || { down: 0, up: 0 };
  const maxDown = visible.reduce((peak, point) => Math.max(peak, point.down), 0);
  const maxUp = visible.reduce((peak, point) => Math.max(peak, point.up), 0);
  const peak = Math.max(maxDown, maxUp);
  const reading = (color, label, value, max) => (
    <Box sx={{ display: "flex", alignItems: "center", gap: 0.75, minWidth: 0, flex: "0 1 auto" }}>
      <Box sx={{ width: 8, height: 8, borderRadius: 0.5, bgcolor: color, flex: "0 0 auto" }} />
      <Typography noWrap variant="caption" color="text.secondary" sx={{ ...usageCaptionSx, textTransform: "none" }}>
        {label}
      </Typography>
      <Typography noWrap variant="caption" color="text.secondary" sx={{ ...usageCaptionSx, textTransform: "none" }}>
        {rateLabel(value)} · max {rateLabel(max)}
      </Typography>
    </Box>
  );
  return (
    <Box
      ref={ref}
      sx={{
        width: "100%",
        minWidth: 0,
        flex: bound ? "1 1 auto" : "0 0 auto",
        minHeight: bound && capped ? 0 : "auto",
        display: "flex",
        flexDirection: "column",
      }}
    >
      <Box
        ref={barsRef}
        sx={{
          display: "flex",
          alignItems: "flex-end",
          justifyContent: "flex-end",
          gap: "1px",
          width: "100%",
          flex: bound ? "1 1 auto" : "0 0 auto",
          height: bound ? "auto" : TRAFFIC_MAX_HEIGHT,
          maxHeight: capped ? TRAFFIC_MAX_HEIGHT : "none",
          minHeight: bound ? 36 : 64,
          mt: 0.75,
          overflow: "hidden",
        }}
      >
        {visible.map((point) => {
          const quiet = !(point.down > 0) && !(point.up > 0);
          return (
            <Box
              key={point.id}
              sx={{ display: "flex", alignItems: "flex-end", gap: "1px", height: "100%", flex: "0 0 auto" }}
            >
              {quiet ? (
                <Box sx={{ width: 3, height: 2, bgcolor: "rgba(255,255,255,0.22)" }} />
              ) : (
                <>
                  <Box
                    sx={{
                      width: 2,
                      height: barHeight(point.down, peak, height),
                      bgcolor: theme.palette.primary.main,
                    }}
                  />
                  <Box
                    sx={{
                      width: 2,
                      height: barHeight(point.up, peak, height),
                      bgcolor: theme.palette.activity.main,
                    }}
                  />
                </>
              )}
            </Box>
          );
        })}
      </Box>
      <Box sx={{ display: "flex", flexWrap: "wrap", columnGap: 2, rowGap: 0.25, mt: 0.5, flex: "0 0 auto" }}>
        {reading(theme.palette.primary.main, "Down", latest.down, maxDown)}
        {reading(theme.palette.activity.main, "Up", latest.up, maxUp)}
      </Box>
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
        <Typography variant="body2" sx={{ flex: "0 0 auto", minWidth: "3em", textAlign: "right", fontSize: usageCaptionSx.fontSize }}>
          {Math.round(percent)}%
        </Typography>
      </Box>
      <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.25, fontSize: usageCaptionSx.fontSize, overflowWrap: "anywhere" }}>
        {bytesToHumanReadable(used)} used, {bytesToHumanReadable(free)} free of{" "}
        {bytesToHumanReadable(total)}
      </Typography>
    </Box>
  );
}

// bound: the toolbar panel, capped so the dialog stays compact.
// grow: a dashboard card with a set height; every section stretches to fill it.
function SystemBody({ deviceInfo, config, fill = true, bound = false, grow = false }) {
  if (!deviceInfo) return <EmptyNote>Waiting for this computer</EmptyNote>;
  const cpu = Number(deviceInfo.cpu_percent) || 0;
  const total = Number(deviceInfo.total_heap) || 0;
  const used = Number(deviceInfo.used_heap) || 0;
  const disks = Array.isArray(deviceInfo.disks) ? deviceInfo.disks : [];
  const name = bannerTitle(
    config?.deviceName || deviceInfo.hostname || "Living Room Cloud"
  );
  const stretch = bound || grow;
  const gaugeLimit = grow ? 340 : bound ? 200 : fill ? 240 : 168;

  return (
    <Box
      sx={{
        display: "flex",
        flexDirection: "column",
        flex: stretch || fill ? "1 1 auto" : "0 0 auto",
        gap: bound ? 1 : 1.5,
        minWidth: 0,
        width: "100%",
        height: fill || stretch ? "100%" : "auto",
        minHeight: stretch ? 0 : fill ? "min-content" : 0,
        overflow: stretch ? "hidden" : "visible",
      }}
    >
      <Box
        sx={{
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          gap: "6px",
          minWidth: 0,
          flex: "0 0 auto",
        }}
      >
        <Typography variant="body1" noWrap sx={{ minWidth: 0 }}>
          {name}
        </Typography>
        <CloudCircleIcon sx={{ fontSize: "1.15em", flexShrink: 0 }} />
      </Box>
      <Box
        sx={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 7.5rem), 1fr))",
          gap: 1,
          flex: grow ? "3 1 0" : bound ? "1 1 auto" : "0 0 auto",
          minHeight: stretch ? 0 : "auto",
          maxHeight: bound && !grow ? 150 : "none",
          minWidth: 0,
          gridAutoRows: stretch ? "minmax(0, 1fr)" : "auto",
          alignItems: stretch ? "stretch" : "start",
        }}
      >
        <Meter label="CPU" icon={SECTIONS.cpu.icon} value={cpu} detail={cpuDetail(cpu, deviceInfo.cpu_cores)} limit={gaugeLimit} bound={stretch} />
        <Meter label="Memory" icon={SECTIONS.memory.icon} value={shareOf(used, total)} detail={memoryDetail(used, total)} limit={gaugeLimit} bound={stretch} />
      </Box>
      <Box sx={{ flex: grow ? "2 1 0" : bound ? "1 1 auto" : "0 0 auto", minHeight: bound ? 0 : "auto", maxHeight: bound && !grow ? 150 : "none", minWidth: 0, width: "100%", display: "flex", flexDirection: "column" }}>
        <SectionLabel icon={SECTIONS.network.icon}>Network</SectionLabel>
        <TrafficChart deviceInfo={deviceInfo} bound={stretch} capped={!grow} />
      </Box>
      <Box sx={{ flex: "0 0 auto", minWidth: 0, width: "100%" }}>
        <SectionLabel icon={SECTIONS.storage.icon}>Storage</SectionLabel>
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
