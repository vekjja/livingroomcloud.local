/**
 * Sign-in settings. The switch and fields edit a draft; Save sends it.
 */

import React, { useEffect, useState } from "react";
import { Box, Button, Collapse, IconButton, InputAdornment, Switch, TextField } from "@mui/material";
import LockRoundedIcon from "@mui/icons-material/LockRounded";
import VisibilityIcon from "@mui/icons-material/Visibility";
import VisibilityOffIcon from "@mui/icons-material/VisibilityOff";
import { SettingsNote, SettingsRow, SettingsSection } from "./settingsUi";

function fromConfig(config) {
  return {
    enabled: Boolean(config?.auth?.enabled),
    username: config?.auth?.username || "",
    password: config?.auth?.password || "",
  };
}

export default function AuthInfoCard({ config, onSave }) {
  const [draft, setDraft] = useState(() => fromConfig(config));
  const [showPassword, setShowPassword] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setDraft(fromConfig(config));
  }, [config]);

  const saved = fromConfig(config);
  const dirty =
    draft.enabled !== saved.enabled ||
    (draft.enabled && (draft.username !== saved.username || draft.password !== saved.password));
  const incomplete = draft.enabled && (!draft.username.trim() || !draft.password);

  const save = async () => {
    setSaving(true);
    try {
      await onSave({
        auth: {
          ...config.auth,
          enabled: draft.enabled,
          username: draft.username.trim(),
          password: draft.password,
        },
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <SettingsSection title="Sign-in" description="Ask for a username and password before anyone can use this dashboard.">
      <SettingsRow
        icon={<LockRoundedIcon />}
        label="Require sign-in"
        detail={saved.enabled ? `On · signed in as ${saved.username || "unknown"}` : "Off · anyone on your network can open it"}
        onClick={() => setDraft((now) => ({ ...now, enabled: !now.enabled }))}
      >
        <Switch
          checked={draft.enabled}
          onClick={(event) => event.stopPropagation()}
          onChange={(event) => setDraft((now) => ({ ...now, enabled: event.target.checked }))}
          inputProps={{ "aria-label": "Require sign-in" }}
        />
      </SettingsRow>
      <Collapse in={draft.enabled} unmountOnExit>
        <Box sx={{ display: "flex", flexDirection: "column", gap: 1.5, px: 2, py: 1.75 }}>
          <TextField
            fullWidth
            size="small"
            label="Username"
            value={draft.username}
            onChange={(event) => setDraft((now) => ({ ...now, username: event.target.value }))}
            placeholder="admin"
            autoComplete="off"
          />
          <TextField
            fullWidth
            size="small"
            label="Password"
            type={showPassword ? "text" : "password"}
            value={draft.password}
            onChange={(event) => setDraft((now) => ({ ...now, password: event.target.value }))}
            autoComplete="new-password"
            InputProps={{
              endAdornment: (
                <InputAdornment position="end">
                  <IconButton
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    onClick={() => setShowPassword((now) => !now)}
                    edge="end"
                    size="small"
                  >
                    {showPassword ? <VisibilityOffIcon /> : <VisibilityIcon />}
                  </IconButton>
                </InputAdornment>
              ),
            }}
          />
        </Box>
      </Collapse>
      <Collapse in={dirty} unmountOnExit>
        <Box sx={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 1, px: 2, py: 1.25 }}>
          {draft.enabled && !saved.enabled ? (
            <Box sx={{ flex: "1 1 auto" }}>
              <SettingsNote>You will sign in with these details next time you open the dashboard.</SettingsNote>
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
