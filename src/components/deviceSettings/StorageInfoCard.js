/**
 * @file StorageInfoCard.js
 * @brief Storage information card for system disk and the media library
 * 
 * Displays storage usage with color-coded progress bars
 */

import React from "react";
import {
  Box,
  Typography,
  Card,
  CardContent,
  Grid,
  LinearProgress,
  Skeleton,
} from "@mui/material";
import InfoRow from "../common/InfoRow";
import { infoCardSurfaceSx } from "../common/InfoCard";
import SectionTitle, { SECTIONS } from "../common/SectionTitle";
import { bytesToHumanReadable } from "../../utils/format";

/**
 * StorageInfoCard Component
 *
 * @param {Object} props - Component props
 * @param {Object} props.deviceInfo - Device information containing storage stats
 * @param {boolean} props.loading - Loading state
 * @returns {JSX.Element} The rendered storage info card
 */
export default function StorageInfoCard({ deviceInfo, loading = false }) {
  // Determine progress bar color based on usage
  const getProgressColor = (percent) => {
    if (percent > 80) return "error.main";
    if (percent > 60) return "warning.main";
    return "success.main";
  };

  const disks = Array.isArray(deviceInfo?.disks) ? deviceInfo.disks : [];

  if (loading) {
    return (
      <Grid item xs={12}>
        <Card sx={infoCardSurfaceSx}>
          <CardContent sx={{ pb: 3 }}>
            <SectionTitle {...SECTIONS.storage} sx={{ mb: 1 }} />
            <Skeleton variant="text" width="100%" />
            <Skeleton variant="text" width="100%" />
            <Skeleton variant="rectangular" height={8} />
          </CardContent>
        </Card>
      </Grid>
    );
  }

  return (
    <Grid item xs={12}>
      <Card sx={infoCardSurfaceSx}>
        <CardContent sx={{ pb: 3 }}>
          <SectionTitle {...SECTIONS.storage} sx={{ mb: 2 }} />

          <Grid container spacing={2} sx={{ mt: 0.5 }}>
            {disks.map((disk) => {
              const total = Number(disk.total) || 0;
              const used = Number(disk.used) || 0;
              const percent = total > 0 ? (used / total) * 100 : 0;
              return (
              <Grid item xs={12} key={disk.id || disk.mount || disk.name}>
                <Box
                  sx={{
                    display: "flex",
                    flexDirection: "column",
                    gap: 1,
                    p: 2,
                    backgroundColor: "action.hover",
                    borderRadius: 1,
                  }}
                >
                  <SectionTitle
                    icon={SECTIONS.storage.icon}
                    title={disk.name || disk.mount || "Disk"}
                    variant="subtitle2"
                    iconColor="inherit"
                    iconSize="small"
                    sx={{ mb: 0.5 }}
                  />
                  <Grid container spacing={2}>
                    <Grid item xs={12}>
                      <InfoRow label="Used:" value={bytesToHumanReadable(used)} />
                    </Grid>
                    <Grid item xs={12}>
                      <InfoRow
                        label="Free:"
                        value={bytesToHumanReadable(Math.max(0, total - used))}
                      />
                    </Grid>
                    <Grid item xs={12}>
                      <InfoRow label="Total:" value={bytesToHumanReadable(total)} />
                    </Grid>
                  </Grid>
                  <Box sx={{ mt: 1 }}>
                    <Box
                      sx={{
                        display: "flex",
                        justifyContent: "space-between",
                        mb: 0.5,
                      }}
                    >
                      <Typography variant="caption" color="text.secondary">
                        Usage
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {percent.toFixed(1)}%
                      </Typography>
                    </Box>
                    <LinearProgress
                      variant="determinate"
                      value={percent}
                      sx={{
                        height: 8,
                        borderRadius: 1,
                        backgroundColor: "action.selected",
                        "& .MuiLinearProgress-bar": {
                          borderRadius: 1,
                          backgroundColor: getProgressColor(percent),
                        },
                      }}
                    />
                  </Box>
                </Box>
              </Grid>
              );
            })}

            {disks.length === 0 && (
              <Grid item xs={12}>
                <Typography variant="body2" color="text.secondary">
                  No disks available
                </Typography>
              </Grid>
            )}
          </Grid>
        </CardContent>
      </Card>
    </Grid>
  );
}

