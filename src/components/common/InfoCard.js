/**
 * @file InfoCard.js
 * @brief Reusable card component for device information display
 *
 * Provides a consistent card layout with optional edit functionality,
 * icon, and collapsible content sections.
 */

import React, { useContext } from "react";
import {
  Box,
  Card,
  CardContent,
  IconButton,
  Tooltip,
  Collapse,
  Grid,
} from "@mui/material";
import EditIcon from "@mui/icons-material/Edit";
import SectionTitle from "./SectionTitle";
import { ModuleActionsSlot } from "../modules/moduleActionsContext";

/** Card surface shared by settings sections and dashboard modules. */
export const infoCardSurfaceSx = {
  backgroundColor: "background.paper",
  backgroundImage:
    "linear-gradient(rgba(255, 255, 255, 0.05), rgba(255, 255, 255, 0.05))",
  border: "none",
  borderRadius: "3px",
  boxShadow: 1,
};

/**
 * The strip along the top of a window: its icon and name on the left, and
 * the window buttons on the right. The window is dragged by it.
 */
export const titleBarSx = {
  flex: "0 0 auto",
  display: "flex",
  alignItems: "center",
  gap: 1,
  minWidth: 0,
  minHeight: 40,
  boxSizing: "border-box",
  pl: 1.5,
  pr: 0.75,
  borderBottom: "1px solid rgba(255, 255, 255, 0.07)",
  backgroundColor: "rgba(255, 255, 255, 0.035)",
  userSelect: "none",
};

/** Type, icons, and bars follow --module-scale from the module shell. */
const scaleSx = {
  "&& .MuiTypography-caption": {
    fontSize: "clamp(0.75rem, calc(0.8rem * var(--module-scale, 1)), 0.95rem)",
    lineHeight: 1.35,
  },
  "&& .MuiTypography-h6": {
    fontSize: "clamp(1.05rem, calc(1.35rem * var(--module-scale, 1)), 1.5rem)",
    lineHeight: 1.25,
  },
  "&& .MuiTypography-subtitle2": {
    fontSize: "clamp(0.875rem, calc(0.9rem * var(--module-scale, 1)), 1rem)",
    lineHeight: 1.35,
  },
  "&& .MuiTypography-body2": {
    fontSize: "clamp(0.875rem, calc(0.875rem * var(--module-scale, 1)), 1rem)",
    lineHeight: 1.4,
  },
  "&& .section-title .MuiTypography-root": {
    fontSize: "clamp(0.9375rem, calc(0.9375rem * var(--module-scale, 1)), 1.125rem)",
  },
  "&& .section-title .MuiTypography-subtitle2": {
    fontSize: "clamp(0.875rem, calc(0.9rem * var(--module-scale, 1)), 1rem)",
  },
  "&& .section-title > .MuiSvgIcon-root": {
    fontSize: "clamp(18px, calc(18px * var(--module-scale, 1)), 22px)",
  },
};

/**
 * InfoCard Component
 *
 * @param {Object} props - Component props
 * @param {string} props.title - Card title
 * @param {React.Component} props.icon - Icon component to display
 * @param {boolean} props.editable - Whether the card has edit functionality
 * @param {boolean} props.isEditing - Current edit state
 * @param {Function} props.onEdit - Callback when edit button is clicked
 * @param {React.ReactNode} props.children - Card content
 * @param {React.ReactNode} props.editContent - Content to show in edit mode
 * @param {number|object} props.gridSize - Grid size (xs, sm, md, lg, xl)
 * @param {number} props.minHeight - Minimum card height
 * @returns {JSX.Element} The rendered card
 */
export default function InfoCard({
  title,
  icon: Icon,
  headerActions = null,
  editable = false,
  isEditing = false,
  onEdit,
  children,
  editContent,
  gridSize = { xs: 12 },
  minHeight = 200,
  embedded = false,
  fluid = false,
  scale = false,
  fit = false,
  fitMin = 0,
  hug = false,
  center = false,
  hideTitle = false,
}) {
  // Only the card that fills a dashboard module carries the window buttons.
  const moduleSlot = useContext(ModuleActionsSlot);
  const actionsSlot = embedded ? moduleSlot : null;
  const card = (
      <Card
        sx={{
          height: fluid || !embedded ? "100%" : "auto",
          width: "100%",
          maxWidth: "100%",
          boxSizing: "border-box",
          minWidth: 0,
          minHeight: fluid ? 0 : minHeight,
          flex: fluid ? "1 1 auto" : undefined,
          display: fluid ? "flex" : undefined,
          flexDirection: fluid ? "column" : undefined,
          ...infoCardSurfaceSx,
          // Inside a window the window is the surface.
          ...(embedded
            ? { backgroundColor: "transparent", backgroundImage: "none", boxShadow: "none", borderRadius: 0 }
            : null),
          ...(scale ? scaleSx : null),
        }}
      >
        <CardContent
          sx={
            fluid
              ? {
                  flex: "1 1 auto",
                  display: "flex",
                  flexDirection: "column",
                  minHeight: 0,
                  width: "100%",
                  boxSizing: "border-box",
                  // A window's title bar runs edge to edge, so the padding
                  // is on the body under it.
                  ...(embedded
                    ? { padding: 0, "&:last-child": { paddingBottom: 0 } }
                    : scale || fit
                    ? {
                        padding:
                          "calc(8px * var(--module-scale, 1)) calc(12px * var(--module-scale, 1)) calc(12px * var(--module-scale, 1))",
                        "&:last-child": {
                          paddingBottom: "calc(12px * var(--module-scale, 1))",
                        },
                      }
                    : null),
                }
              : undefined
          }
        >
          {hideTitle ? (
            headerActions ? (
              <Box
                sx={{
                  display: "flex",
                  justifyContent: "flex-end",
                  alignItems: "center",
                  position: "relative",
                  mb: fluid ? 1.5 : 2,
                  minHeight: 36,
                  minWidth: 0,
                  ...(embedded ? { px: 1.5, pt: 1, mb: 0 } : null),
                }}
              >
                {headerActions}
              </Box>
            ) : null
          ) : (
          <Box
            className={embedded ? "window-titlebar" : undefined}
            sx={
              embedded
                ? titleBarSx
                : {
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    mb: fluid ? 1 : 2,
                    gap: 1,
                    minWidth: 0,
                  }
            }
          >
            <SectionTitle icon={Icon} title={title} actionsSlot={actionsSlot} sx={{ width: "auto", flex: 1 }}>
              {headerActions}
            </SectionTitle>
            {editable && !isEditing && (
              <Tooltip title={`Edit ${(title || "").toLowerCase()}`}>
                <IconButton onClick={onEdit} size="small">
                  <EditIcon />
                </IconButton>
              </Tooltip>
            )}
          </Box>
          )}

          {/* View Mode */}
          {fluid ? (
            <Box
              sx={{
                display: "flex",
                flexDirection: "column",
                flex: "1 1 auto",
                minHeight: 0,
                minWidth: 0,
                boxSizing: "border-box",
                ...(embedded
                  ? {
                      padding:
                        scale || fit
                          ? "calc(12px * var(--module-scale, 1))"
                          : "12px",
                    }
                  : null),
              }}
            >
            <Box
              data-module-fit={fit ? "" : undefined}
              data-scale-content={fit ? "" : undefined}
              data-fit-min={fit && fitMin > 0 ? String(fitMin) : undefined}
              data-hug={hug ? "" : undefined}
              sx={{
                display: "flex",
                flexDirection: "column",
                flex: "1 1 auto",
                minHeight: 0,
                minWidth: 0,
                maxWidth: "100%",
                overflow: "hidden",
                justifyContent: center ? "safe center" : "flex-start",
              }}
            >
              {children}
            </Box>
            </Box>
          ) : (
          <Collapse in={!isEditing}>
            <Box
              sx={{
                display: "flex",
                flexDirection: "column",
                gap: 1.5,
                minWidth: 0,
                maxWidth: "100%",
              }}
            >
              {children}
            </Box>
          </Collapse>
          )}

          {/* Edit Mode */}
          {editContent && <Collapse in={isEditing}>{editContent}</Collapse>}
        </CardContent>
      </Card>
  );

  if (embedded) return card;
  return <Grid item {...gridSize}>{card}</Grid>;
}
