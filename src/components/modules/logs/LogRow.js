import React, { memo } from "react";
import { alpha } from "@mui/material/styles";
import { CopyButton } from "../../common/controls";
import { MONO } from "../../../theme/colors";
import { LEVEL_COLOR, fieldText, formatLogTime } from "../../../utils/logLines";

// Fields that only repeat what the row already shows, or that every request
// line carries, stay out of the inline pills. The expanded row shows all.
const QUIET_FIELDS = new Set(["request_id", "duration_ms", "bytes", "client"]);

/**
 * The look of every row, for the list that holds them. There can be two
 * thousand, so the styles are made once here and not by each of them.
 */
export const logRowsSx = {
  fontFamily: MONO,
  fontSize: "0.8125rem",
  lineHeight: 1.55,
  "& .log-row": {
    "--level": "rgba(255,255,255,0.35)",
    position: "relative",
    display: "grid",
    gridTemplateColumns: "auto auto minmax(0, 1fr)",
    columnGap: "10px",
    alignItems: "baseline",
    padding: "5px 8px 5px 12px",
    borderRadius: "3px",
    cursor: "pointer",
    transition: "background-color 400ms ease",
    // The browser skips the rows that are out of view.
    contentVisibility: "auto",
    containIntrinsicSize: "auto 28px",
    "&:hover": { backgroundColor: "rgba(255,255,255,0.035)" },
    "&::before": {
      content: '""',
      position: "absolute",
      left: 2,
      top: 6,
      bottom: 6,
      width: 3,
      borderRadius: "2px",
      backgroundColor: "var(--level)",
      opacity: 0.9,
    },
  },
  ...Object.fromEntries(Object.entries(LEVEL_COLOR).map(([level, color]) => [`& .log-row.${level}`, { "--level": color }])),
  "& .log-row.debug::before": { opacity: 0.45 },
  "& .log-row.open": { backgroundColor: "rgba(255,255,255,0.05)" },
  "& .log-row.flash": { backgroundColor: (theme) => alpha(theme.palette.primary.main, 0.14) },
  "& .log-dim": { color: "rgba(255,255,255,0.5)" },
  "& .log-time": { fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" },
  "& .log-level": {
    minWidth: "3.2em",
    color: "var(--level)",
    fontSize: "0.6875rem",
    fontWeight: 700,
    letterSpacing: "0.5px",
    textTransform: "uppercase",
  },
  "& .log-text": {
    minWidth: 0,
    color: "rgba(255,255,255,0.92)",
    whiteSpace: "nowrap",
    overflow: "hidden",
    textOverflow: "ellipsis",
    wordBreak: "break-word",
  },
  "& .error .log-text": { color: "#ffb4b8" },
  "& .debug .log-text": { color: "rgba(255,255,255,0.72)" },
  "&.wrap .log-text, & .open .log-text": { whiteSpace: "pre-wrap", overflow: "visible" },
  "& .log-pill": {
    all: "unset",
    display: "inline-flex",
    alignItems: "baseline",
    gap: "3px",
    maxWidth: "100%",
    boxSizing: "border-box",
    margin: "2px 4px 0 0",
    padding: "1px 6px",
    borderRadius: "6px",
    fontSize: "0.75rem",
    lineHeight: 1.5,
    cursor: "pointer",
    color: "rgba(255,255,255,0.72)",
    backgroundColor: "rgba(255,255,255,0.06)",
    "& > :last-child": { maxWidth: 260, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
    "&:hover": { backgroundColor: "rgba(255,255,255,0.12)" },
    "&:focus-visible": { outline: "1px solid", outlineColor: (theme) => theme.palette.primary.main },
    "&.on": {
      color: (theme) => theme.palette.primary.main,
      backgroundColor: (theme) => alpha(theme.palette.primary.main, 0.16),
    },
  },
  "& .log-details": {
    gridColumn: "1 / -1",
    margin: "8px 0 4px",
    padding: "10px",
    borderRadius: "4.5px",
    backgroundColor: "rgba(0,0,0,0.35)",
    cursor: "default",
  },
  "& .log-details-head": {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: "6px",
    fontSize: "0.75rem",
  },
  "& .log-fields": { display: "grid", gridTemplateColumns: "max-content minmax(0, 1fr)", columnGap: "16px", rowGap: "4px" },
  "& .log-value": {
    color: "rgba(255,255,255,0.9)",
    whiteSpace: "pre-wrap",
    wordBreak: "break-all",
    cursor: "pointer",
    "&:hover": { textDecoration: "underline" },
    "&.on": { color: (theme) => theme.palette.primary.main },
  },
};

// LogRow is one line. It only renders again when its own props change, so a
// poll that adds lines leaves the ones already on screen alone.
function LogRow({ line, expanded, flash, filterKeys, onToggleField, onToggleExpand }) {
  const fields = Object.entries(line.fields).map(([name, value]) => {
    const text = fieldText(value);
    return { name, text, on: filterKeys.has(`${name}=${text}`) ? "on" : "" };
  });
  return (
    <div
      data-line={line.id}
      className={`log-row ${line.key} ${expanded ? "open" : ""} ${flash ? "flash" : ""}`}
      onClick={() => onToggleExpand(line.id)}
    >
      <span className="log-dim log-time" title={line.time}>
        {formatLogTime(line.time) || "—"}
      </span>
      <span className="log-level">{line.level || "log"}</span>
      <span className="log-text">
        <span style={{ marginRight: 8 }}>{line.msg}</span>
        {expanded
          ? null
          : fields.map(({ name, text, on }) =>
              QUIET_FIELDS.has(name) ? null : (
                <button
                  key={name}
                  type="button"
                  className={`log-pill ${on}`}
                  title={`Filter by ${name}=${text}`}
                  onClick={(event) => {
                    event.stopPropagation();
                    onToggleField(name, text);
                  }}
                >
                  <span className="log-dim">{name}</span>
                  <span>{text}</span>
                </button>
              )
            )}
      </span>
      {expanded ? (
        <div className="log-details" onClick={(event) => event.stopPropagation()}>
          <div className="log-details-head log-dim">
            {line.time || "No time"}
            <CopyButton text={line.raw} label="Copy line" size="inherit" />
          </div>
          {fields.length ? (
            <div className="log-fields">
              {fields.map(({ name, text, on }) => (
                <React.Fragment key={name}>
                  <span className="log-dim">{name}</span>
                  <span className={`log-value ${on}`} title="Filter by this value" onClick={() => onToggleField(name, text)}>
                    {text || "—"}
                  </span>
                </React.Fragment>
              ))}
            </div>
          ) : (
            <span className="log-dim">No fields</span>
          )}
        </div>
      ) : null}
    </div>
  );
}

export default memo(LogRow);
