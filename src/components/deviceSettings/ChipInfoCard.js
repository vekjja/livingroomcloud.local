/**
 * @file ChipInfoCard.js
 * @brief Chip information display card
 *
 * Displays the host model, server version, and runtime.
 */

import React from "react";
import { Grid } from "@mui/material";
import MemoryIcon from "@mui/icons-material/Memory";
import InfoCard from "../common/InfoCard";
import InfoRow from "../common/InfoRow";

export default function ChipInfoCard({ deviceInfo }) {
  return (
    <InfoCard title="Host" icon={MemoryIcon}>
      <Grid container spacing={2}>
        <Grid item xs={12} sm={4}>
          <InfoRow label="Host:" value={deviceInfo?.chip || "N/A"} />
        </Grid>
        <Grid item xs={12} sm={4}>
          <InfoRow label="Version:" value={deviceInfo?.fw_version || "N/A"} />
        </Grid>
        <Grid item xs={12} sm={4}>
          <InfoRow label="Runtime:" value={deviceInfo?.sdk_version || "N/A"} />
        </Grid>
      </Grid>
    </InfoCard>
  );
}
