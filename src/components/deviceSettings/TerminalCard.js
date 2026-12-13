/**
 * The terminal's switch and its password.
 *
 * A device has no terminal until an admin turns it on here, at home. Off is
 * for an admin anywhere, and takes the Terminal app out of the dashboard.
 *
 * With a password, the terminal asks for it before it opens, and opens through
 * livingroom.cloud too. It is only set, changed and removed at home: whoever
 * gets into an account out there must not be able to choose one and walk in.
 * While remote access is on that takes the one there is now. With it off,
 * a forgotten one can be replaced.
 */

import React, { useState } from "react";
import { Box, Button, Switch } from "@mui/material";
import TerminalRoundedIcon from "@mui/icons-material/TerminalRounded";
import { pillSx } from "../common/controls";
import Prompt from "../common/Prompt";
import { notify } from "../../utils/notify";
import { usePoll } from "../../utils/live";
import { setTerminalEnabled, setTerminalPassword, terminalStatus } from "../../utils/terminal";
import { PasswordField, SettingsNote, SettingsRow, SettingsSection } from "./settingsUi";

const SHORTEST = 8;

const quietSx = { ...pillSx, borderColor: "rgba(255,255,255,0.25)", color: "text.primary" };

// What the card says about it: where the dashboard is, and whether there is
// a password.
function wordsFor({ locked, remote }) {
  if (remote) return locked ? "On · change or remove it when you're home" : "Off · set one at home, and the terminal opens from out here too";
  return locked ? "On · asked for here and through livingroom.cloud" : "Off · admins get straight in, and only at home";
}

// What the card says about the switch.
function switchWords({ enabled, remote }, elsewhere) {
  if (enabled) return "On · admins get a shell on this device";
  if (remote) return "Off · it can be switched on when you're home";
  if (elsewhere) return "Off · switch it on at the device's own address";
  return "Off · no shell for anyone, the safe way to leave it";
}

/** PasswordPrompt sets, changes or removes it. `kept` is whether that takes the one there is now. */
function PasswordPrompt({ locked, kept, remove, onClose, onDone }) {
  const [current, setCurrent] = useState("");
  const [password, setPassword] = useState("");
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const short = password !== "" && password.length < SHORTEST;

  const save = async () => {
    setBusy(true);
    setError("");
    try {
      await setTerminalPassword({ current, password: remove ? "" : password });
      notify(remove ? "The terminal's password is gone. It stays at home now." : "The terminal has a password now.", { severity: "success" });
      onDone();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  const field = { shown, onToggle: () => setShown(!shown), disabled: busy };
  return (
    <Prompt
      icon={TerminalRoundedIcon}
      title={remove ? "Remove the terminal password?" : locked ? "Change the terminal password" : "Set a terminal password"}
      detail={
        remove
          ? "The terminal won't ask any more, and it won't open through livingroom.cloud."
          : locked
          ? "Any terminal that's open will ask for the new one."
          : "The terminal will ask for it every time, and it'll open through livingroom.cloud too. It can do anything on this device, so make it a good one."
      }
      onClose={onClose}
      go={remove ? "Remove" : "Save"}
      going={remove ? "Removing" : "Saving"}
      danger={remove}
      busy={busy}
      ready={(!kept || current !== "") && (remove || password.length >= SHORTEST)}
      onGo={save}
      error={error}
    >
      <Box sx={{ display: "flex", flexDirection: "column", gap: 1.5 }}>
        {kept ? (
          <PasswordField
            label="Current terminal password"
            helperText="Forgot it? Turn off remote access, and you won't need it."
            value={current}
            onChange={setCurrent}
            autoComplete="current-password"
            autoFocus
            {...field}
          />
        ) : null}
        {remove ? null : (
          <PasswordField
            label={locked ? "New terminal password" : "Terminal password"}
            helperText={short ? `${SHORTEST - password.length} more to go.` : `At least ${SHORTEST} characters, and not one you use elsewhere.`}
            value={password}
            onChange={setPassword}
            autoFocus={!kept}
            {...field}
          />
        )}
      </Box>
    </Prompt>
  );
}

export default function TerminalCard() {
  const [status, setStatus] = useState(null);
  // What is being done: "set" or "remove".
  const [doing, setDoing] = useState("");
  const [turning, setTurning] = useState(false);

  // Remote access is turned on and off right below, which changes what this
  // takes.
  const look = usePoll(terminalStatus, { every: 5000, onData: setStatus });

  // A device that does not know about it yet says nothing about it.
  if (!status || status.locked === undefined) return null;
  const { enabled, locked, remote, reason, kept } = status;
  const elsewhere = reason === "address";
  // A device from before the switch has a terminal, and says nothing of one.
  const hasSwitch = enabled !== undefined;
  // Off is for an admin anywhere. On is for one at home.
  const mayTurn = enabled || (!remote && !elsewhere);

  const turn = async (on) => {
    if (turning || !mayTurn) return;
    setTurning(true);
    try {
      await setTerminalEnabled(on);
      setStatus({ ...status, enabled: on });
      notify(on ? "The terminal is on. You'll find it with the other apps." : "The terminal is off, and any open shell has been closed.", { severity: "success" });
      look()?.catch?.(() => {});
    } catch (err) {
      notify(err.message, { severity: "error" });
    } finally {
      setTurning(false);
    }
  };

  return (
    <SettingsSection title="Terminal" description="A shell on this device, for admins. It stays off unless you switch it on.">
      {hasSwitch ? (
        <SettingsRow icon={<TerminalRoundedIcon />} label="Terminal" detail={switchWords(status, elsewhere)} onClick={mayTurn ? () => turn(!enabled) : undefined}>
          <Switch
            checked={Boolean(enabled)}
            disabled={turning || !mayTurn}
            onClick={(event) => event.stopPropagation()}
            onChange={(event) => turn(event.target.checked)}
            inputProps={{ "aria-label": "Terminal" }}
          />
        </SettingsRow>
      ) : null}
      {/* The password is for a terminal that is on, or one that has it already. */}
      {hasSwitch && !enabled && !locked ? null : (
        <SettingsRow icon={<TerminalRoundedIcon />} label="Terminal password" detail={wordsFor(status)}>
          {remote || elsewhere ? null : (
            <>
              {locked ? (
                <Button size="small" onClick={() => setDoing("remove")} sx={{ ...pillSx, color: "error.main", fontWeight: 700 }}>
                  Remove
                </Button>
              ) : null}
              <Button size="small" variant="outlined" onClick={() => setDoing("set")} sx={quietSx}>
                {locked ? "Change" : "Set"}
              </Button>
            </>
          )}
        </SettingsRow>
      )}
      {elsewhere ? <SettingsNote>Open the dashboard at the device's own address, such as its .local name, to change this.</SettingsNote> : null}
      {doing ? (
        <PasswordPrompt
          locked={locked}
          kept={kept}
          remove={doing === "remove"}
          onClose={() => setDoing("")}
          onDone={() => {
            setDoing("");
            look()?.catch?.(() => {});
          }}
        />
      ) : null}
    </SettingsSection>
  );
}
