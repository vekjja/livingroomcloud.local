/**
 * Password settings. The switch and fields edit a draft; Save sends it.
 *
 * There are two passwords. The admin password lets a person do everything.
 * The viewer password, which is optional, lets a person watch and listen:
 * they cannot change settings, files, or the library, or download.
 */

import React, { useEffect, useState } from "react";
import { Box, Button, Collapse, IconButton, InputAdornment, Switch, TextField } from "@mui/material";
import LockRoundedIcon from "@mui/icons-material/LockRounded";
import VisibilityIcon from "@mui/icons-material/Visibility";
import VisibilityOffIcon from "@mui/icons-material/VisibilityOff";
import { SettingsNote, SettingsRow, SettingsSection } from "./settingsUi";

// The server never sends a password, only whether one is set. The fields
// start empty, and leaving one empty keeps the password in use.
function fromConfig(config) {
  return {
    enabled: Boolean(config?.auth?.enabled),
    password: "",
    viewerPassword: "",
    removeViewer: false,
  };
}

function PasswordField({ label, helperText, value, onChange, shown, onToggle }) {
  return (
    <TextField
      fullWidth
      size="small"
      label={label}
      helperText={helperText}
      type={shown ? "text" : "password"}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      autoComplete="new-password"
      InputProps={{
        endAdornment: (
          <InputAdornment position="end">
            <IconButton aria-label={shown ? "Hide password" : "Show password"} onClick={onToggle} edge="end" size="small">
              {shown ? <VisibilityOffIcon /> : <VisibilityIcon />}
            </IconButton>
          </InputAdornment>
        ),
      }}
    />
  );
}

export default function AuthInfoCard({ config, onSave }) {
  const [draft, setDraft] = useState(() => fromConfig(config));
  const [shown, setShown] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setDraft(fromConfig(config));
  }, [config]);

  const saved = fromConfig(config);
  const hasAdmin = Boolean(config?.auth?.passwordSet);
  const hasViewer = Boolean(config?.auth?.viewerPasswordSet);
  const change = (next) => setDraft((now) => ({ ...now, ...next }));
  const dirty =
    draft.enabled !== saved.enabled ||
    (draft.enabled && (draft.password !== "" || draft.viewerPassword !== "" || draft.removeViewer));
  // Requiring a password needs an admin password: a new one, or the one set.
  const noAdmin = draft.enabled && !draft.password && !hasAdmin;
  const same = draft.viewerPassword !== "" && draft.viewerPassword === draft.password;
  const incomplete = noAdmin || same;

  const save = async () => {
    setSaving(true);
    try {
      const auth = { enabled: draft.enabled };
      if (draft.password) auth.password = draft.password;
      if (draft.viewerPassword) auth.viewerPassword = draft.viewerPassword;
      else if (draft.removeViewer) auth.removeViewerPassword = true;
      await onSave({ auth });
    } finally {
      setSaving(false);
    }
  };

  const summary = saved.enabled
    ? hasViewer
      ? "On · admins and viewers each have their own"
      : "On · one password for admins"
    : "Off · anyone on your Wi-Fi can walk right in";

  return (
    <SettingsSection title="Password" description="Ask for a password at the door before anyone gets in.">
      <SettingsRow
        icon={<LockRoundedIcon />}
        label="Require password"
        detail={summary}
        onClick={() => change({ enabled: !draft.enabled })}
      >
        <Switch
          checked={draft.enabled}
          onClick={(event) => event.stopPropagation()}
          onChange={(event) => change({ enabled: event.target.checked })}
          inputProps={{ "aria-label": "Require password" }}
        />
      </SettingsRow>
      <Collapse in={draft.enabled} unmountOnExit>
        <Box sx={{ display: "flex", flexDirection: "column", gap: 1.5, px: 2, py: 1.75 }}>
          <PasswordField
            label={hasAdmin ? "New admin password" : "Admin password"}
            helperText={hasAdmin ? "Leave it empty to keep the one you have. Admins can do everything." : "Admins can do everything."}
            value={draft.password}
            onChange={(password) => change({ password })}
            shown={shown}
            onToggle={() => setShown((now) => !now)}
          />
          <PasswordField
            label={hasViewer && !draft.removeViewer ? "New viewer password" : "Viewer password (optional)"}
            helperText={
              same
                ? "Pick two different passwords, so we know who's who."
                : "Viewers can watch and listen, but can't change settings, files, or the library."
            }
            value={draft.viewerPassword}
            onChange={(viewerPassword) => change({ viewerPassword, removeViewer: false })}
            shown={shown}
            onToggle={() => setShown((now) => !now)}
          />
          {hasViewer && !draft.viewerPassword ? (
            <Box>
              <Button
                size="small"
                onClick={() => change({ removeViewer: !draft.removeViewer })}
                sx={{ textTransform: "none", color: draft.removeViewer ? "text.secondary" : "error.main", px: 0 }}
              >
                {draft.removeViewer ? "Keep the viewer password" : "Remove the viewer password"}
              </Button>
            </Box>
          ) : null}
        </Box>
      </Collapse>
      <Collapse in={dirty} unmountOnExit>
        <Box sx={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 1, px: 2, py: 1.25 }}>
          {draft.enabled && !saved.enabled ? (
            <Box sx={{ flex: "1 1 auto" }}>
              <SettingsNote>Next time you open the dashboard, it'll ask for the password.</SettingsNote>
            </Box>
          ) : null}
          <Button size="small" onClick={() => setDraft(saved)} disabled={saving} sx={{ textTransform: "none" }}>
            Cancel
          </Button>
          <Button
            size="small"
            variant="contained"
            onClick={save}
            disabled={saving || incomplete}
            sx={{ textTransform: "none", borderRadius: 5, color: "#000", fontWeight: 700, px: 2.5, boxShadow: "none" }}
          >
            {saving ? "Saving" : "Save"}
          </Button>
        </Box>
      </Collapse>
    </SettingsSection>
  );
}
