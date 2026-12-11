// Moving videos and songs to a USB drive: the window that asks which, the
// button for all that is on the device, and the line that says how far it is.

import React, { useState } from "react";
import { Box, Button, IconButton, Tooltip, Typography } from "@mui/material";
import CheckRoundedIcon from "@mui/icons-material/CheckRounded";
import DriveFileMoveRoundedIcon from "@mui/icons-material/DriveFileMoveRounded";
import UsbRoundedIcon from "@mui/icons-material/UsbRounded";
import { MUTED } from "../../theme/colors";
import { bytesToHumanReadable } from "../../utils/format";
import { startMoving, stopMoving, useMoves } from "../../utils/moves";
import { notify } from "../../utils/notify";
import { SettingsRow, SettingsSection } from "../deviceSettings/settingsUi";
import Prompt from "./Prompt";
import { pillSx } from "./controls";

// The device keeps a little free on each drive.
const SPARE = 100 * 1024 * 1024;

/**
 * MoveDialog asks which drive something goes to.
 * @param {Object} props
 * @param {"videos"|"music"} props.kind
 * @param {string} props.name - What moves: "Alien", "12 albums".
 * @param {Object[]} props.files - Its videos or songs on the device: { path, size }.
 * @param {Object} props.storage - From useDrivesToMoveTo.
 * @param {() => void} props.onClose
 */
export function MoveDialog({ kind, name, files, storage, onClose }) {
  const size = files.reduce((sum, file) => sum + (Number(file.size) || 0), 0);
  const fits = (drive) => drive.free > size + SPARE;
  const roomy = storage.drives.filter(fits).sort((a, b) => b.free - a.free);
  // The one that new ones go to, unless it is full.
  const [picked, setPicked] = useState("");
  const drive = storage.drives.find(({ mount }) => mount === picked) || roomy.find(({ mount }) => mount === storage[kind]) || roomy[0];
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const move = async () => {
    setBusy(true);
    setError("");
    try {
      await startMoving(kind, files.map((file) => file.path), drive.mount);
      onClose();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <Prompt
      icon={DriveFileMoveRoundedIcon}
      title={`Move ${name} to a drive?`}
      detail={`Frees up ${bytesToHumanReadable(size)} on the device. It stays in your library, and plays from the drive whenever that is plugged in.`}
      onClose={onClose}
      go="Move"
      going="Starting"
      onGo={move}
      ready={Boolean(drive) && fits(drive)}
      busy={busy}
      error={error}
    >
      {storage.drives.length ? (
        <Box role="radiogroup" aria-label="Drive" sx={{ "& > *": { mb: 0 } }}>
          <SettingsSection>
            {storage.drives.map((entry) => (
              <SettingsRow
                key={entry.mount}
                icon={<UsbRoundedIcon />}
                label={entry.name}
                detail={fits(entry) ? `${bytesToHumanReadable(entry.free)} free` : `Not enough room: ${bytesToHumanReadable(entry.free)} free`}
                selected={entry === drive}
                onClick={fits(entry) && !busy ? () => setPicked(entry.mount) : undefined}
              >
                {entry === drive ? <CheckRoundedIcon aria-label="Chosen" sx={{ fontSize: 20, color: "primary.main" }} /> : null}
              </SettingsRow>
            ))}
          </SettingsSection>
        </Box>
      ) : (
        <Typography sx={{ fontSize: "0.875rem", color: MUTED }}>The drive was unplugged. Plug it in again to go on.</Typography>
      )}
    </Prompt>
  );
}

/** MoveButton is beside the search: it moves all that is on the device. */
export function MoveButton({ label, onClick }) {
  return (
    <Tooltip title={label}>
      <IconButton aria-label={label} onClick={onClick} sx={{ flex: "0 0 auto", width: 42, height: 42, color: "primary.main", bgcolor: "rgba(255, 255, 255, 0.07)", "&:hover": { bgcolor: "rgba(255, 255, 255, 0.14)" } }}>
        <DriveFileMoveRoundedIcon fontSize="small" />
      </IconButton>
    </Tooltip>
  );
}

/** MoveStatus says what is being moved and how far it is. It is nothing while nothing is. */
export function MoveStatus({ enabled }) {
  const status = useMoves(enabled);
  if (!status) return null;
  const { title, drive, count, done, size, moved } = status;
  const share = size > 0 ? Math.min(1, moved / size) : 0;
  return (
    <Box
      role="status"
      aria-label="Moving to a drive"
      sx={{ position: "relative", overflow: "hidden", flex: "0 0 auto", display: "flex", alignItems: "center", gap: 1.25, mb: 1.5, pl: 1.5, pr: 0.75, py: 0.5, minHeight: 40, borderRadius: "10px", bgcolor: "rgba(255, 255, 255, 0.06)" }}
    >
      <DriveFileMoveRoundedIcon sx={{ fontSize: 20, color: "primary.main" }} />
      <Typography noWrap sx={{ flex: "1 1 auto", minWidth: 0, fontSize: "0.8125rem" }}>
        Moving {title} to {drive}
      </Typography>
      <Typography sx={{ flex: "0 0 auto", fontSize: "0.75rem", color: MUTED, fontVariantNumeric: "tabular-nums" }}>
        {count > 1 ? `${Math.min(count, done + 1)} of ${count} · ` : ""}
        {Math.floor(share * 100)}%
      </Typography>
      <Button size="small" onClick={() => stopMoving().catch((err) => notify(err.message, { severity: "error" }))} sx={{ ...pillSx, minWidth: 0, px: 1.25, color: "text.primary" }}>
        Stop
      </Button>
      <Box style={{ transform: `scaleX(${share})` }} sx={{ position: "absolute", left: 0, right: 0, bottom: 0, height: 2, bgcolor: "primary.main", transformOrigin: "left", transition: "transform 900ms linear" }} />
    </Box>
  );
}
