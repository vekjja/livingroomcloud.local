import React, { memo, useState } from "react";
import { Box, IconButton, Tooltip } from "@mui/material";
import ContentCopyRoundedIcon from "@mui/icons-material/ContentCopyRounded";
import CheckRoundedIcon from "@mui/icons-material/CheckRounded";
import { LEVEL_COLOR, fieldText, formatLogTime, levelKey } from "../../../utils/logLines";

const MONO = "'Source Code Pro', ui-monospace, SFMono-Regular, Menlo, monospace";
const MUTED = "rgba(255,255,255,0.5)";

// Fields that only repeat what the row already shows, or that every request
// line carries, stay out of the inline pills. The expanded row shows all.
const QUIET_FIELDS = new Set(["request_id", "duration_ms", "bytes", "client"]);

function FieldPill({ name, value, selected, onToggle }) {
  return (
    <Box
      component="button"
      type="button"
      data-no-dnd="true"
      onClick={(event) => {
        event.stopPropagation();
        onToggle(name, value);
      }}
      title={`Filter by ${name}=${value}`}
      sx={{
        all: "unset",
        display: "inline-flex",
        alignItems: "baseline",
        gap: "3px",
        maxWidth: "100%",
        px: "6px",
        py: "1px",
        mr: "4px",
        mt: "2px",
        borderRadius: "6px",
        fontSize: "0.75rem",
        lineHeight: 1.5,
        cursor: "pointer",
        verticalAlign: "baseline",
        bgcolor: selected ? "rgba(71,255,240,0.16)" : "rgba(255,255,255,0.06)",
        color: selected ? "primary.main" : "rgba(255,255,255,0.72)",
        "&:hover": { bgcolor: "rgba(255,255,255,0.12)" },
        "&:focus-visible": { outline: "1px solid", outlineColor: "primary.main" },
      }}
    >
      <Box component="span" sx={{ color: MUTED }}>
        {name}
      </Box>
      <Box component="span" sx={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: 260 }}>
        {value}
      </Box>
    </Box>
  );
}

function CopyButton({ text }) {
  const [copied, setCopied] = useState(false);
  if (typeof navigator === "undefined" || !navigator.clipboard) return null;
  return (
    <Tooltip title={copied ? "Copied" : "Copy line"}>
      <IconButton
        size="small"
        aria-label="Copy line"
        onClick={(event) => {
          event.stopPropagation();
          navigator.clipboard.writeText(text).then(
            () => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            },
            () => {}
          );
        }}
        sx={{ color: copied ? "success.main" : MUTED }}
      >
        {copied ? <CheckRoundedIcon fontSize="inherit" /> : <ContentCopyRoundedIcon fontSize="inherit" />}
      </IconButton>
    </Tooltip>
  );
}

// LogRow is one line. It only re-renders when its own props change, so a
// poll that appends lines leaves the rows already on screen alone, and the
// browser skips painting rows outside the view.
function LogRow({ line, wrap, expanded, flash, filterKeys, onToggleField, onToggleExpand }) {
  const key = levelKey(line.level);
  const color = LEVEL_COLOR[key] || "rgba(255,255,255,0.35)";
  const entries = Object.entries(line.fields || {});
  const inline = entries.filter(([name]) => !QUIET_FIELDS.has(name));
  return (
    <Box
      data-line={line.id}
      onClick={() => onToggleExpand(line.id)}
      sx={{
        position: "relative",
        display: "grid",
        gridTemplateColumns: "auto auto minmax(0, 1fr)",
        columnGap: 1.25,
        alignItems: "baseline",
        pl: 1.5,
        pr: 1,
        py: "5px",
        fontFamily: MONO,
        fontSize: "0.8125rem",
        lineHeight: 1.55,
        textAlign: "left",
        cursor: "pointer",
        borderRadius: 1,
        contentVisibility: "auto",
        containIntrinsicSize: "auto 28px",
        bgcolor: flash ? "rgba(71,255,240,0.14)" : expanded ? "rgba(255,255,255,0.05)" : "transparent",
        transition: "background-color 400ms ease",
        "&:hover": { bgcolor: expanded ? "rgba(255,255,255,0.06)" : "rgba(255,255,255,0.035)" },
        "&::before": {
          content: '""',
          position: "absolute",
          left: 2,
          top: 6,
          bottom: 6,
          width: 3,
          borderRadius: 2,
          bgcolor: color,
          opacity: key === "debug" ? 0.45 : 0.9,
        },
      }}
    >
      <Box component="span" sx={{ color: MUTED, fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }} title={line.time}>
        {formatLogTime(line.time) || "—"}
      </Box>
      <Box
        component="span"
        sx={{
          color,
          fontWeight: 700,
          fontSize: "0.6875rem",
          letterSpacing: 0.5,
          minWidth: "3.2em",
          textTransform: "uppercase",
        }}
      >
        {line.level || "log"}
      </Box>
      <Box
        component="span"
        sx={{
          minWidth: 0,
          color: key === "error" ? "#ffb4b8" : key === "debug" ? "rgba(255,255,255,0.72)" : "rgba(255,255,255,0.92)",
          whiteSpace: wrap || expanded ? "pre-wrap" : "nowrap",
          overflow: wrap || expanded ? "visible" : "hidden",
          textOverflow: "ellipsis",
          wordBreak: "break-word",
        }}
      >
        <Box component="span" sx={{ mr: 1 }}>
          {line.msg}
        </Box>
        {!expanded
          ? inline.map(([name, value]) => {
              const text = fieldText(value);
              return (
                <FieldPill
                  key={name}
                  name={name}
                  value={text}
                  selected={filterKeys.has(`${name}=${text}`)}
                  onToggle={onToggleField}
                />
              );
            })
          : null}
      </Box>
      {expanded ? (
        <Box
          onClick={(event) => event.stopPropagation()}
          sx={{
            gridColumn: "1 / -1",
            mt: 1,
            mb: 0.5,
            p: 1.25,
            borderRadius: 1.5,
            bgcolor: "rgba(0,0,0,0.35)",
            cursor: "default",
          }}
        >
          <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", mb: 0.75 }}>
            <Box component="span" sx={{ color: MUTED, fontSize: "0.75rem" }}>
              {line.time || "No time"}
            </Box>
            <CopyButton text={line.raw} />
          </Box>
          {entries.length ? (
            <Box sx={{ display: "grid", gridTemplateColumns: "max-content minmax(0, 1fr)", columnGap: 2, rowGap: 0.5 }}>
              {entries.map(([name, value]) => {
                const text = fieldText(value);
                return (
                  <React.Fragment key={name}>
                    <Box component="span" sx={{ color: MUTED }}>
                      {name}
                    </Box>
                    <Box
                      component="span"
                      onClick={() => onToggleField(name, text)}
                      title="Filter by this value"
                      sx={{
                        color: filterKeys.has(`${name}=${text}`) ? "primary.main" : "rgba(255,255,255,0.9)",
                        whiteSpace: "pre-wrap",
                        wordBreak: "break-all",
                        cursor: "pointer",
                        "&:hover": { textDecoration: "underline" },
                      }}
                    >
                      {text || "—"}
                    </Box>
                  </React.Fragment>
                );
              })}
            </Box>
          ) : (
            <Box component="span" sx={{ color: MUTED }}>
              No fields
            </Box>
          )}
        </Box>
      ) : null}
    </Box>
  );
}

export default memo(LogRow);
