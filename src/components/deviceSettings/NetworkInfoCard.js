/**
 * @file NetworkInfoCard.js
 * @brief Network information display card
 *
 * Displays the device name, hostname, mDNS name, IP address, and MAC address.
 */

import React from "react";
import { Grid } from "@mui/material";
import InfoCard from "../common/InfoCard";
import InfoRow from "../common/InfoRow";
import { SECTIONS } from "../common/SectionTitle";

/**
 * NetworkInfoCard Component
 *
 * @param {Object} props - Component props
 * @param {Object} props.deviceInfo - Device network information
 * @param {Object} props.config - Device configuration
 * @returns {JSX.Element} The rendered network info card
 */
export default function NetworkInfoCard({ deviceInfo, config }) {
  return (
    <InfoCard {...SECTIONS.network} gridSize={{ xs: 12 }}>
      <Grid container spacing={2}>
        <Grid item xs={12} sm={4}>
          <InfoRow
            label="Device Name:"
            value={config?.deviceName || "Living Room Cloud"}
          />
        </Grid>
        <Grid item xs={12} sm={4}>
          <InfoRow label="Hostname:" value={deviceInfo?.hostname || "N/A"} />
        </Grid>
        <Grid item xs={12} sm={4}>
          <InfoRow label="mDNS Hostname:" value={deviceInfo?.mdns || "N/A"} />
        </Grid>

        <Grid item xs={12} sm={4}>
          <InfoRow label="IP Address:" value={deviceInfo?.ip || "N/A"} />
        </Grid>
        <Grid item xs={12} sm={4}>
          <InfoRow label="MAC Address:" value={deviceInfo?.mac || "N/A"} />
        </Grid>
      </Grid>
    </InfoCard>
  );
}
