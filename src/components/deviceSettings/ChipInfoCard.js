/**
 * Software identity for this Living Room Cloud host.
 * App version, server version, and the runtime that is serving the dashboard.
 */

import React from "react";
import { Grid } from "@mui/material";
import CloudOutlinedIcon from "@mui/icons-material/CloudOutlined";
import InfoCard from "../common/InfoCard";
import InfoRow from "../common/InfoRow";

export default function ChipInfoCard({ deviceInfo }) {
  return (
    <InfoCard title="Living Room Cloud" icon={CloudOutlinedIcon}>
      <Grid container spacing={2}>
        <Grid item xs={12} sm={4}>
          <InfoRow label="App:" value={deviceInfo?.app_version || "N/A"} />
        </Grid>
        <Grid item xs={12} sm={4}>
          <InfoRow label="Server:" value={deviceInfo?.fw_version || "N/A"} />
        </Grid>
        <Grid item xs={12} sm={4}>
          <InfoRow label="Runtime:" value={deviceInfo?.sdk_version || "N/A"} />
        </Grid>
      </Grid>
    </InfoCard>
  );
}
