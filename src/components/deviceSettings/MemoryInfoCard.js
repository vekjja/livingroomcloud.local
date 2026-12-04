/**
 * @file MemoryInfoCard.js
 * @brief Memory information card with usage visualization
 *
 * Displays free, total, and used heap with color-coded progress bar
 */

import React from "react";
import { Box, Typography, LinearProgress, Skeleton, Grid } from "@mui/material";
import InfoCard from "../common/InfoCard";
import { SECTIONS } from "../common/SectionTitle";
import InfoRow from "../common/InfoRow";
import { bytesToHumanReadable } from "../../utils/format";

/**
 * MemoryInfoCard Component
 *
 * @param {Object} props - Component props
 * @param {Object} props.deviceInfo - Device information containing memory stats
 * @param {boolean} props.loading - Loading state
 * @returns {JSX.Element} The rendered memory info card
 */
export default function MemoryInfoCard({ deviceInfo, loading = false }) {
  const { memory_free, memory_total, memory_used } = deviceInfo || {};
  const hasMemoryInfo = memory_free !== undefined && memory_total && memory_used;
  const usagePercent = hasMemoryInfo ? (memory_used / memory_total) * 100 : 0;

  // Determine progress bar color based on usage
  const getProgressColor = () => {
    if (usagePercent > 80) return "error.main";
    if (usagePercent > 60) return "warning.main";
    return "success.main";
  };

  if (loading) {
    return (
      <InfoCard {...SECTIONS.memory}>
        <Skeleton variant="text" width="100%" />
        <Skeleton variant="text" width="100%" />
        <Skeleton variant="rectangular" height={8} />
      </InfoCard>
    );
  }

  return (
    <InfoCard {...SECTIONS.memory}>
      {hasMemoryInfo ? (
        <>
          <Grid container spacing={2}>
            <Grid item xs={12} sm={4}>
              <InfoRow
                label="Used:"
                value={bytesToHumanReadable(memory_used)}
              />
            </Grid>
            <Grid item xs={12} sm={4}>
              <InfoRow
                label="Free:"
                value={bytesToHumanReadable(memory_free)}
              />
            </Grid>
            <Grid item xs={12} sm={4}>
              <InfoRow
                label="Total:"
                value={bytesToHumanReadable(memory_total)}
              />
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
                Memory Usage
              </Typography>
              <Typography variant="caption" color="text.secondary">
                {usagePercent.toFixed(1)}%
              </Typography>
            </Box>
            <LinearProgress
              variant="determinate"
              value={usagePercent}
              sx={{
                height: 8,
                borderRadius: 1,
                backgroundColor: "action.hover",
                "& .MuiLinearProgress-bar": {
                  borderRadius: 1,
                  backgroundColor: getProgressColor(),
                },
              }}
            />
          </Box>
        </>
      ) : (
        <Typography variant="body2" color="text.secondary">
          No memory information available
        </Typography>
      )}
    </InfoCard>
  );
}
